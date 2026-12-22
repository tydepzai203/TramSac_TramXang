const crypto = require("crypto");
const { sql, poolPromise } = require("../config/db");

// Chỉ lưu hash của token trong database
const hashToken = (token) =>
  crypto.createHash("sha256").update(String(token)).digest();

const getBearerToken = (req) => {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+([A-Za-z0-9_-]{20,200})$/);

  return match ? match[1] : null;
};

// Lấy danh sách vai trò và quyền của một tài khoản
async function loadAccessInfo(pool, accountId) {
  const result = await pool.request()
    .input("id", sql.BigInt, accountId)
    .query(`
      SELECT vt.TenVaiTro
      FROM dbo.TaiKhoan_VaiTro tv
      INNER JOIN dbo.VaiTro vt ON vt.MaVaiTro = tv.MaVaiTro
      WHERE tv.MaTaiKhoan = @id;

      SELECT DISTINCT q.MaQuyenCode
      FROM dbo.TaiKhoan_VaiTro tv
      INNER JOIN dbo.VaiTro_Quyen vq ON vq.MaVaiTro = tv.MaVaiTro
      INNER JOIN dbo.Quyen q ON q.MaQuyen = vq.MaQuyen
      WHERE tv.MaTaiKhoan = @id;
    `);

  return {
    roles: result.recordsets[0].map((row) => row.TenVaiTro),
    permissions: result.recordsets[1].map((row) => row.MaQuyenCode),
  };
}

// Xác thực token trong header Authorization: Bearer <token>
async function authenticate(req) {
  const token = getBearerToken(req);

  if (!token) return null;

  const pool = await poolPromise;

  const result = await pool.request()
    .input("hash", sql.VarBinary(64), hashToken(token))
    .query(`
      SELECT
        p.MaPhien,
        tk.MaTaiKhoan,
        tk.Email,
        tk.TenDangNhap,
        hs.HoTen
      FROM dbo.PhienDangNhap p
      INNER JOIN dbo.TaiKhoan tk ON tk.MaTaiKhoan = p.MaTaiKhoan
      LEFT JOIN dbo.HoSoCaNhan hs ON hs.MaTaiKhoan = tk.MaTaiKhoan
      WHERE p.TokenHash = @hash
        AND p.NgayThuHoi IS NULL
        AND p.NgayHetHan > SYSDATETIME()
        AND tk.DaXoa = 0
        AND tk.TrangThai = 'HOAT_DONG';
    `);

  const row = result.recordset[0];

  if (!row) return null;

  const access = await loadAccessInfo(pool, row.MaTaiKhoan);

  return {
    sessionId: row.MaPhien,
    user: {
      id: String(row.MaTaiKhoan),
      email: row.Email,
      username: row.TenDangNhap,
      fullName: row.HoTen || row.TenDangNhap,
      roles: access.roles,
      permissions: access.permissions,
    },
  };
}

// Bắt buộc đăng nhập
async function requireAuth(req, res, next) {
  try {
    const auth = await authenticate(req);

    if (!auth) {
      return res.status(401).json({
        success: false,
        message: "Bạn chưa đăng nhập hoặc phiên đăng nhập đã hết hạn.",
      });
    }

    req.user = auth.user;
    req.sessionId = auth.sessionId;

    return next();
  } catch (error) {
    console.error("requireAuth:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể xác thực đăng nhập.",
    });
  }
}

// Dùng: router.get("/x", ...requireRole("QUAN_TRI_VIEN"), handler)
function requireRole(...roles) {
  return [
    requireAuth,
    (req, res, next) => {
      if (!roles.some((role) => req.user.roles.includes(role))) {
        return res.status(403).json({
          success: false,
          message: "Bạn không có quyền thực hiện thao tác này.",
        });
      }

      return next();
    },
  ];
}

// Dùng: router.post("/x", ...requirePermission("TRAM_SUA"), handler)
function requirePermission(...permissions) {
  return [
    requireAuth,
    (req, res, next) => {
      if (!permissions.every((p) => req.user.permissions.includes(p))) {
        return res.status(403).json({
          success: false,
          message: "Bạn không có quyền thực hiện thao tác này.",
        });
      }

      return next();
    },
  ];
}

module.exports = {
  hashToken,
  loadAccessInfo,
  requireAuth,
  requireRole,
  requirePermission,
};