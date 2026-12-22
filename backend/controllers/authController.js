const bcrypt = require("bcryptjs");
const crypto = require("crypto");
const { sql, poolPromise } = require("../config/db");
const { hashToken, loadAccessInfo } = require("../middleware/auth");

const SESSION_DAYS = 7;
const BCRYPT_ROUNDS = 12;

// Dùng để so sánh mật khẩu giả khi tài khoản không tồn tại,
// tránh lộ việc tài khoản có tồn tại hay không qua thời gian phản hồi.
const DUMMY_HASH = bcrypt.hashSync("dummy-password-not-used", BCRYPT_ROUNDS);

// ======================================================
// CHẶN DÒ MẬT KHẨU: 8 lần sai trong 15 phút thì khóa tạm
// ======================================================

const MAX_FAILS = 8;
const WINDOW_MS = 15 * 60 * 1000;
const failures = new Map();

function isBlocked(key) {
  const entry = failures.get(key);

  if (!entry) return false;

  if (Date.now() - entry.first > WINDOW_MS) {
    failures.delete(key);
    return false;
  }

  return entry.count >= MAX_FAILS;
}

function registerFailure(key) {
  const entry = failures.get(key);

  if (!entry || Date.now() - entry.first > WINDOW_MS) {
    failures.set(key, { count: 1, first: Date.now() });
  } else {
    entry.count++;
  }
}

// ======================================================
// TIỆN ÍCH
// ======================================================

async function createSession(pool, accountId, req) {
  const token = crypto.randomBytes(32).toString("hex");

  await pool.request()
    .input("accountId", sql.BigInt, accountId)
    .input("hash", sql.VarBinary(64), hashToken(token))
    .input("days", sql.Int, SESSION_DAYS)
    .input(
      "device",
      sql.NVarChar(300),
      String(req.headers["user-agent"] || "").slice(0, 300)
    )
    .input("ip", sql.VarChar(45), String(req.ip || "").slice(0, 45))
    .query(`
      INSERT INTO dbo.PhienDangNhap
        (MaTaiKhoan, TokenHash, NgayHetHan, ThongTinThietBi, DiaChiIP)
      VALUES
        (@accountId, @hash, DATEADD(DAY, @days, SYSDATETIME()), @device, @ip);
    `);

  return {
    token,
    expiresAt: new Date(
      Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString(),
  };
}

// Ghi nhật ký hoạt động, lỗi ghi log không làm hỏng yêu cầu chính
async function logActivity(accountId, action, req, note) {
  try {
    const pool = await poolPromise;

    await pool.request()
      .input("accountId", sql.BigInt, accountId ?? null)
      .input("action", sql.VarChar(100), action)
      .input("objectId", sql.NVarChar(100), accountId ? String(accountId) : null)
      .input("note", sql.NVarChar(1000), note || null)
      .input("ip", sql.VarChar(45), String(req.ip || "").slice(0, 45))
      .query(`
        INSERT INTO dbo.NhatKyHoatDong
          (MaTaiKhoan, HanhDong, DoiTuong, MaDoiTuong, NoiDung, DiaChiIP)
        VALUES
          (@accountId, @action, 'TaiKhoan', @objectId, @note, @ip);
      `);
  } catch (error) {
    console.error("logActivity:", error.message);
  }
}

function validateRegistration({ email, username, fullName, password }) {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return "Email không hợp lệ.";
  }

  if (!/^[A-Za-z0-9_.]{3,30}$/.test(username)) {
    return "Tên đăng nhập gồm 3-30 ký tự: chữ, số, dấu chấm hoặc gạch dưới.";
  }

  if (fullName.length < 1 || fullName.length > 120) {
    return "Vui lòng nhập họ tên (tối đa 120 ký tự).";
  }

  if (password.length < 8) {
    return "Mật khẩu phải có ít nhất 8 ký tự.";
  }

  if (Buffer.byteLength(password, "utf8") > 72) {
    return "Mật khẩu quá dài (tối đa 72 byte).";
  }

  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return "Mật khẩu phải có cả chữ và số.";
  }

  return null;
}

// ======================================================
// POST /api/auth/register
// ======================================================
exports.register = async (req, res) => {
  try {
    const body = req.body || {};

    const email = String(body.email || "").trim().toLowerCase();
    const username = String(body.username || "").trim();
    const fullName = String(body.fullName || "").trim();
    const password = String(body.password || "");

    const problem = validateRegistration({
      email,
      username,
      fullName,
      password,
    });

    if (problem) {
      return res.status(400).json({ success: false, message: problem });
    }

    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    const pool = await poolPromise;
    const transaction = new sql.Transaction(pool);

    await transaction.begin();

    let accountId;

    try {
      const account = await new sql.Request(transaction)
        .input("email", sql.NVarChar(254), email)
        .input("username", sql.NVarChar(60), username)
        .input("hash", sql.NVarChar(255), hash)
        .query(`
          INSERT INTO dbo.TaiKhoan (Email, TenDangNhap, MatKhauHash)
          OUTPUT INSERTED.MaTaiKhoan
          VALUES (@email, @username, @hash);
        `);

      accountId = account.recordset[0].MaTaiKhoan;

      await new sql.Request(transaction)
        .input("id", sql.BigInt, accountId)
        .input("name", sql.NVarChar(120), fullName)
        .query(`
          INSERT INTO dbo.HoSoCaNhan (MaTaiKhoan, HoTen)
          VALUES (@id, @name);
        `);

      await new sql.Request(transaction)
        .input("id", sql.BigInt, accountId)
        .query(`
          INSERT INTO dbo.TaiKhoan_VaiTro (MaTaiKhoan, MaVaiTro)
          SELECT @id, MaVaiTro
          FROM dbo.VaiTro
          WHERE TenVaiTro = N'NGUOI_DUNG';
        `);

      await transaction.commit();
    } catch (error) {
      try {
        await transaction.rollback();
      } catch (_) {
        // Giao dịch có thể đã được rollback.
      }

      // 2627 / 2601: vi phạm ràng buộc UNIQUE
      if (error.number === 2627 || error.number === 2601) {
        const text = String(error.message);

        return res.status(409).json({
          success: false,
          message: text.includes("UQ_TaiKhoan_Email")
            ? "Email này đã được sử dụng."
            : "Tên đăng nhập này đã được sử dụng.",
        });
      }

      throw error;
    }

    const session = await createSession(pool, accountId, req);
    const access = await loadAccessInfo(pool, accountId);

    logActivity(accountId, "DANG_KY", req, "Đăng ký tài khoản mới");

    return res.status(201).json({
      success: true,
      message: "Đăng ký thành công!",
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        id: String(accountId),
        email,
        username,
        fullName,
        roles: access.roles,
        permissions: access.permissions,
      },
    });
  } catch (error) {
    console.error("register:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể đăng ký tài khoản.",
    });
  }
};

// ======================================================
// POST /api/auth/login
// Body: { identifier: email hoặc tên đăng nhập, password }
// ======================================================
exports.login = async (req, res) => {
  try {
    const body = req.body || {};

    const identifier = String(body.identifier || "").trim();
    const password = String(body.password || "");

    if (!identifier || !password || identifier.length > 254) {
      return res.status(400).json({
        success: false,
        message: "Vui lòng nhập tài khoản và mật khẩu.",
      });
    }

    const limitKey = `${req.ip}|${identifier.toLowerCase()}`;

    if (isBlocked(limitKey)) {
      return res.status(429).json({
        success: false,
        message: "Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau 15 phút.",
      });
    }

    const pool = await poolPromise;

    const result = await pool.request()
      .input("identifier", sql.NVarChar(254), identifier)
      .query(`
        SELECT TOP 1
          tk.MaTaiKhoan,
          tk.Email,
          tk.TenDangNhap,
          tk.MatKhauHash,
          tk.TrangThai,
          hs.HoTen
        FROM dbo.TaiKhoan tk
        LEFT JOIN dbo.HoSoCaNhan hs ON hs.MaTaiKhoan = tk.MaTaiKhoan
        WHERE tk.DaXoa = 0
          AND (tk.Email = @identifier OR tk.TenDangNhap = @identifier);
      `);

    const account = result.recordset[0];

    const passwordOk = await bcrypt.compare(
      password,
      account ? account.MatKhauHash : DUMMY_HASH
    );

    if (!account || !passwordOk) {
      registerFailure(limitKey);

      logActivity(
        account ? account.MaTaiKhoan : null,
        "DANG_NHAP_THAT_BAI",
        req,
        "Sai tài khoản hoặc mật khẩu"
      );

      return res.status(401).json({
        success: false,
        message: "Tài khoản hoặc mật khẩu không đúng.",
      });
    }

    if (account.TrangThai === "BI_KHOA") {
      return res.status(403).json({
        success: false,
        message: "Tài khoản của bạn đã bị khóa.",
      });
    }

    if (account.TrangThai !== "HOAT_DONG") {
      return res.status(403).json({
        success: false,
        message: "Tài khoản chưa được kích hoạt.",
      });
    }

    failures.delete(limitKey);

    await pool.request()
      .input("id", sql.BigInt, account.MaTaiKhoan)
      .query(`
        UPDATE dbo.TaiKhoan
        SET LanDangNhapCuoi = SYSDATETIME()
        WHERE MaTaiKhoan = @id;
      `);

    const session = await createSession(pool, account.MaTaiKhoan, req);
    const access = await loadAccessInfo(pool, account.MaTaiKhoan);

    logActivity(account.MaTaiKhoan, "DANG_NHAP", req, "Đăng nhập thành công");

    return res.json({
      success: true,
      message: "Đăng nhập thành công!",
      token: session.token,
      expiresAt: session.expiresAt,
      user: {
        id: String(account.MaTaiKhoan),
        email: account.Email,
        username: account.TenDangNhap,
        fullName: account.HoTen || account.TenDangNhap,
        roles: access.roles,
        permissions: access.permissions,
      },
    });
  } catch (error) {
    console.error("login:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể đăng nhập.",
    });
  }
};

// ======================================================
// POST /api/auth/logout  (cần đăng nhập)
// ======================================================
exports.logout = async (req, res) => {
  try {
    const pool = await poolPromise;

    await pool.request()
      .input("sessionId", sql.BigInt, req.sessionId)
      .query(`
        UPDATE dbo.PhienDangNhap
        SET NgayThuHoi = SYSDATETIME()
        WHERE MaPhien = @sessionId
          AND NgayThuHoi IS NULL;
      `);

    logActivity(req.user.id, "DANG_XUAT", req, "Đăng xuất");

    return res.json({ success: true, message: "Đã đăng xuất." });
  } catch (error) {
    console.error("logout:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể đăng xuất.",
    });
  }
};

// ======================================================
// GET /api/auth/me  (cần đăng nhập)
// ======================================================
exports.me = (req, res) => {
  return res.json({ success: true, data: req.user });
};