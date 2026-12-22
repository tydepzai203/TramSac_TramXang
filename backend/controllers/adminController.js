const { sql, poolPromise } = require("../config/db");
const tramSacController = require("./tramSacController");

const TYPE_MAP = {
  charging: "TRAM_SAC",
  fuel: "TRAM_NHIEN_LIEU",
  hybrid: "TRAM_HON_HOP",
};

const STATUSES = ["CHO_DUYET", "HOAT_DONG", "BI_TU_CHOI"];
const SOURCES = ["NGUON_BEN_NGOAI", "NGUOI_DUNG", "DOANH_NGHIEP", "QUAN_TRI"];

// Địa chỉ mặc định do script OSM ghi khi trạm không có địa chỉ
const AUTO_ADDRESS = "Chưa có địa chỉ chi tiết từ OpenStreetMap";

// Hành động duyệt: chuyển từ trạng thái nào sang trạng thái nào
const REVIEW_ACTIONS = {
  approve: { from: "CHO_DUYET", to: "HOAT_DONG" },
  reject: { from: "CHO_DUYET", to: "BI_TU_CHOI" },
  restore: { from: "BI_TU_CHOI", to: "CHO_DUYET" },
};

const REVIEW_LABELS = {
  approve: "DUYET_TRAM",
  reject: "TU_CHOI_TRAM",
  restore: "KHOI_PHUC_TRAM",
};

const STATION_COLUMNS = `
  t.MaTram, t.Ten, t.DiaChi, t.TinhThanh, t.QuanHuyen, t.PhuongXa,
  t.ViDo, t.KinhDo,
  CONVERT(VARCHAR(5), t.GioMoCua, 108) AS GioMoCua,
  CONVERT(VARCHAR(5), t.GioDongCua, 108) AS GioDongCua,
  t.MoCua24Gio, t.SoDienThoai, t.MoTa,
  t.TrangThai, t.NguonTao, t.NgayTao, t.NgayCapNhat,
  lt.TenLoai,
  src.UrlBanGhiNgoai AS OsmUrl
`;

const STATION_FROM = `
  FROM dbo.Tram t
  INNER JOIN dbo.LoaiTram lt
    ON lt.MaLoaiTram = t.MaLoaiTram
  OUTER APPLY (
    SELECT TOP 1 s.UrlBanGhiNgoai
    FROM dbo.Tram_NguonDuLieu s
    WHERE s.MaTram = t.MaTram
    ORDER BY s.LaNguonChinh DESC, s.MaTramNguon
  ) src
`;

// Sau khi sửa dữ liệu trạm thì xóa cache bản đồ để trang chủ thấy ngay
const clearMapCache = () => {
  try {
    tramSacController.clearMapCache?.();
  } catch (_) {
    // Bỏ qua
  }
};

async function logAdmin(req, action, note) {
  try {
    const pool = await poolPromise;

    await pool.request()
      .input("accountId", sql.BigInt, req.user.id)
      .input("action", sql.VarChar(100), action)
      .input("note", sql.NVarChar(1000), note)
      .input("ip", sql.VarChar(45), String(req.ip || "").slice(0, 45))
      .query(`
        INSERT INTO dbo.NhatKyHoatDong
          (MaTaiKhoan, HanhDong, DoiTuong, NoiDung, DiaChiIP)
        VALUES
          (@accountId, @action, 'Tram', @note, @ip);
      `);
  } catch (error) {
    console.error("logAdmin:", error.message);
  }
}

const escapeLike = (text) => text.replace(/[%_[]/g, "[$&]");

const toMap = (rows, keyName) =>
  Object.fromEntries(
    rows.map((row) => [row[keyName], Number(row.SoLuong)])
  );

// Dựng điều kiện lọc dùng chung cho danh sách và duyệt hàng loạt
function applyFilter(request, query = {}) {
  const conditions = ["t.DaXoa = 0"];

  const status = STATUSES.includes(query.status)
    ? query.status
    : "CHO_DUYET";

  conditions.push("t.TrangThai = @status");
  request.input("status", sql.VarChar(20), status);

  if (SOURCES.includes(query.source)) {
    conditions.push("t.NguonTao = @source");
    request.input("source", sql.VarChar(20), query.source);
  }

  if (TYPE_MAP[query.type]) {
    conditions.push("lt.TenLoai = @type");
    request.input("type", sql.NVarChar(80), TYPE_MAP[query.type]);
  }

  const keyword = String(query.keyword || "").trim().slice(0, 100);

  if (keyword) {
    conditions.push(`(
      t.Ten LIKE @keyword
      OR t.DiaChi LIKE @keyword
      OR t.TinhThanh LIKE @keyword
      OR t.QuanHuyen LIKE @keyword
    )`);

    request.input(
      "keyword",
      sql.NVarChar(250),
      `%${escapeLike(keyword)}%`
    );
  }

  const province = String(query.province || "").trim().slice(0, 100);

  if (province === "__none__") {
    conditions.push("(t.TinhThanh IS NULL OR t.TinhThanh = N'')");
  } else if (province) {
    conditions.push("t.TinhThanh = @province");
    request.input("province", sql.NVarChar(100), province);
  }

  // Tên do script tự đặt có dạng "... OSM #123456"
  if (query.named === "1") {
    conditions.push("t.Ten NOT LIKE N'% OSM #%'");
  } else if (query.named === "0") {
    conditions.push("t.Ten LIKE N'% OSM #%'");
  }

  if (query.hasAddress === "1") {
    conditions.push("t.DiaChi <> @autoAddress");
    request.input("autoAddress", sql.NVarChar(500), AUTO_ADDRESS);
  } else if (query.hasAddress === "0") {
    conditions.push("t.DiaChi = @autoAddress");
    request.input("autoAddress", sql.NVarChar(500), AUTO_ADDRESS);
  }

  return { where: `WHERE ${conditions.join(" AND ")}`, status };
}

// ======================================================
// GET /api/admin/stats
// ======================================================
exports.getStats = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT TrangThai, COUNT_BIG(*) AS SoLuong
      FROM dbo.Tram WHERE DaXoa = 0 GROUP BY TrangThai;

      SELECT lt.TenLoai, COUNT_BIG(*) AS SoLuong
      FROM dbo.Tram t
      INNER JOIN dbo.LoaiTram lt ON lt.MaLoaiTram = t.MaLoaiTram
      WHERE t.DaXoa = 0
      GROUP BY lt.TenLoai;

      SELECT NguonTao, COUNT_BIG(*) AS SoLuong
      FROM dbo.Tram WHERE DaXoa = 0 GROUP BY NguonTao;

      SELECT COUNT_BIG(*) AS Tong FROM dbo.TaiKhoan WHERE DaXoa = 0;

      SELECT TOP 1
        MaDotDongBo, TrangThai, KhuVuc, BatDauLuc, KetThucLuc,
        SoBanGhiDoc, SoBanGhiThem, SoBanGhiCapNhat, SoBanGhiLoi
      FROM dbo.DotDongBoDuLieu
      ORDER BY MaDotDongBo DESC;
    `);

    const byStatus = toMap(result.recordsets[0], "TrangThai");

    return res.json({
      success: true,
      data: {
        stations: {
          total: Object.values(byStatus).reduce((a, b) => a + b, 0),
          byStatus,
          byType: toMap(result.recordsets[1], "TenLoai"),
          bySource: toMap(result.recordsets[2], "NguonTao"),
        },
        accounts: { total: Number(result.recordsets[3][0].Tong) },
        lastSync: result.recordsets[4][0] || null,
      },
    });
  } catch (error) {
    console.error("getStats:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể lấy thống kê.",
    });
  }
};

// ======================================================
// GET /api/admin/provinces?status=CHO_DUYET
// Danh sách tỉnh thành kèm số trạm, để lọc
// ======================================================
exports.listProvinces = async (req, res) => {
  try {
    const status = STATUSES.includes(req.query.status)
      ? req.query.status
      : "CHO_DUYET";

    const pool = await poolPromise;

    const result = await pool.request()
      .input("status", sql.VarChar(20), status)
      .query(`
        SELECT TOP 100
          NULLIF(TinhThanh, N'') AS TinhThanh,
          COUNT_BIG(*) AS SoLuong
        FROM dbo.Tram
        WHERE DaXoa = 0 AND TrangThai = @status
        GROUP BY NULLIF(TinhThanh, N'')
        ORDER BY COUNT_BIG(*) DESC;
      `);

    return res.json({
      success: true,
      data: result.recordset.map((row) => ({
        name: row.TinhThanh,
        count: Number(row.SoLuong),
      })),
    });
  } catch (error) {
    console.error("listProvinces:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể lấy danh sách tỉnh thành.",
    });
  }
};

// ======================================================
// GET /api/admin/stations
// Tham số: status, source, type, province, keyword, named, hasAddress, page, limit
// ======================================================
exports.listStations = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);

    const limit = Math.min(
      Math.max(parseInt(req.query.limit) || 20, 1),
      100
    );

    const pool = await poolPromise;
    const request = pool.request();

    const { where } = applyFilter(request, req.query);

    request.input("offset", sql.Int, (page - 1) * limit);
    request.input("limit", sql.Int, limit);

    const countResult = await request.query(`
      SELECT COUNT_BIG(*) AS total
      FROM dbo.Tram t
      INNER JOIN dbo.LoaiTram lt ON lt.MaLoaiTram = t.MaLoaiTram
      ${where};
    `);

    const dataResult = await request.query(`
      SELECT ${STATION_COLUMNS}
      ${STATION_FROM}
      ${where}
      ORDER BY t.MaTram DESC
      OFFSET @offset ROWS
      FETCH NEXT @limit ROWS ONLY;
    `);

    const total = Number(countResult.recordset[0].total);

    return res.json({
      success: true,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(Math.ceil(total / limit), 1),
      },
      data: dataResult.recordset,
    });
  } catch (error) {
    console.error("listStations:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể lấy danh sách trạm.",
    });
  }
};

// ======================================================
// POST /api/admin/stations/review
// Body: { action: "approve" | "reject" | "restore", ids: [...] }
//   hoặc { action, filter: { ...bộ lọc đang dùng } } để làm cho tất cả kết quả lọc
// ======================================================
exports.reviewStations = async (req, res) => {
  try {
    const body = req.body || {};
    const action = REVIEW_ACTIONS[body.action];

    if (!action) {
      return res.status(400).json({
        success: false,
        message: "Hành động không hợp lệ. Dùng approve, reject hoặc restore.",
      });
    }

    const pool = await poolPromise;
    const request = pool.request();

    request.input("from", sql.VarChar(20), action.from);
    request.input("to", sql.VarChar(20), action.to);

    let queryText;
    let scope;

    if (Array.isArray(body.ids)) {
      const ids = [...new Set(body.ids.map(String))].filter((value) =>
        /^\d{1,18}$/.test(value)
      );

      if (ids.length === 0 || ids.length > 1000) {
        return res.status(400).json({
          success: false,
          message: "Cần chọn từ 1 đến 1000 trạm.",
        });
      }

      request.input("ids", sql.NVarChar(sql.MAX), JSON.stringify(ids));

      queryText = `
        UPDATE dbo.Tram
        SET TrangThai = @to, NgayCapNhat = SYSDATETIME()
        WHERE DaXoa = 0
          AND TrangThai = @from
          AND MaTram IN (
            SELECT CAST([value] AS BIGINT) FROM OPENJSON(@ids)
          );
      `;

      scope = `${ids.length} trạm được chọn`;
    } else if (body.filter && typeof body.filter === "object") {
      const { where } = applyFilter(request, {
        ...body.filter,
        status: action.from,
      });

      queryText = `
        UPDATE t
        SET t.TrangThai = @to, t.NgayCapNhat = SYSDATETIME()
        FROM dbo.Tram t
        INNER JOIN dbo.LoaiTram lt ON lt.MaLoaiTram = t.MaLoaiTram
        ${where};
      `;

      scope = `tất cả kết quả lọc ${JSON.stringify(body.filter)}`;
    } else {
      return res.status(400).json({
        success: false,
        message: "Thiếu danh sách trạm (ids) hoặc bộ lọc (filter).",
      });
    }

    const result = await request.query(queryText);
    const affected = result.rowsAffected[0] || 0;

    clearMapCache();

    logAdmin(
      req,
      REVIEW_LABELS[body.action],
      `${body.action}: ${affected} trạm (${scope})`.slice(0, 1000)
    );

    return res.json({
      success: true,
      message: `Đã xử lý ${affected} trạm.`,
      affected,
    });
  } catch (error) {
    console.error("reviewStations:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể xử lý duyệt trạm.",
    });
  }
};

// ======================================================
// PATCH /api/admin/stations/:id
// Sửa nhanh thông tin một trạm (chỉ cập nhật các trường được gửi lên)
// ======================================================
function normalizeTime(value) {
  const text = String(value ?? "").trim();

  if (!text) return { ok: true, value: null };

  const match = text.match(/^(\d{1,2}):(\d{2})$/);

  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    return { ok: false };
  }

  return { ok: true, value: `${match[1].padStart(2, "0")}:${match[2]}` };
}

exports.updateStation = async (req, res) => {
  try {
    const id = String(req.params.id);

    if (!/^\d{1,18}$/.test(id)) {
      return res.status(400).json({
        success: false,
        message: "Mã trạm không hợp lệ.",
      });
    }

    const body = req.body || {};
    const sets = [];

    const pool = await poolPromise;
    const request = pool.request().input("id", sql.BigInt, id);

    const fail = (message) =>
      res.status(400).json({ success: false, message });

    const textFields = [
      { key: "Ten", max: 200, required: true, label: "Tên trạm" },
      { key: "DiaChi", max: 500, required: true, label: "Địa chỉ" },
      { key: "TinhThanh", max: 100, label: "Tỉnh thành" },
      { key: "QuanHuyen", max: 100, label: "Quận huyện" },
      { key: "PhuongXa", max: 100, label: "Phường xã" },
    ];

    for (const field of textFields) {
      if (body[field.key] === undefined) continue;

      const value = String(body[field.key] ?? "")
        .replace(/\s+/g, " ")
        .trim();

      if (field.required && !value) {
        return fail(`${field.label} không được để trống.`);
      }

      if (value.length > field.max) {
        return fail(`${field.label} tối đa ${field.max} ký tự.`);
      }

      request.input(field.key, sql.NVarChar(field.max), value || null);
      sets.push(`${field.key} = @${field.key}`);
    }

    if (body.SoDienThoai !== undefined) {
      const phone = String(body.SoDienThoai ?? "").trim();

      if (phone && !/^[0-9+\s().-]{6,20}$/.test(phone)) {
        return fail("Số điện thoại không hợp lệ.");
      }

      request.input("SoDienThoai", sql.VarChar(20), phone || null);
      sets.push("SoDienThoai = @SoDienThoai");
    }

    for (const key of ["GioMoCua", "GioDongCua"]) {
      if (body[key] === undefined) continue;

      const time = normalizeTime(body[key]);

      if (!time.ok) return fail("Giờ phải có dạng HH:mm, ví dụ 06:30.");

      request.input(key, sql.VarChar(8), time.value);
      sets.push(`${key} = @${key}`);
    }

    if (body.MoCua24Gio !== undefined) {
      request.input(
        "MoCua24Gio",
        sql.Bit,
        body.MoCua24Gio === true || body.MoCua24Gio === "true"
      );
      sets.push("MoCua24Gio = @MoCua24Gio");
    }

    if (body.loaiTram !== undefined) {
      if (!TYPE_MAP[body.loaiTram]) {
        return fail("Loại trạm không hợp lệ.");
      }

      request.input("loai", sql.NVarChar(80), TYPE_MAP[body.loaiTram]);
      sets.push(`
        MaLoaiTram = (
          SELECT MaLoaiTram FROM dbo.LoaiTram WHERE TenLoai = @loai
        )
      `);
    }

    if (sets.length === 0) {
      return fail("Không có thông tin nào để cập nhật.");
    }

    const update = await request.query(`
      UPDATE dbo.Tram
      SET ${sets.join(", ")}, NgayCapNhat = SYSDATETIME()
      WHERE MaTram = @id AND DaXoa = 0;
    `);

    if (!update.rowsAffected[0]) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy trạm.",
      });
    }

    const updated = await pool.request()
      .input("id", sql.BigInt, id)
      .query(`
        SELECT ${STATION_COLUMNS}
        ${STATION_FROM}
        WHERE t.MaTram = @id;
      `);

    clearMapCache();

    logAdmin(req, "SUA_TRAM", `Sửa trạm ${id}: ${Object.keys(body).join(", ")}`);

    return res.json({
      success: true,
      message: "Đã lưu thay đổi.",
      data: updated.recordset[0],
    });
  } catch (error) {
    console.error("updateStation:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể cập nhật trạm.",
    });
  }
};

// ======================================================
// ĐỒNG BỘ OSM
// ======================================================

const SYNC_STALE_MINUTES = 240; // quá 4 giờ mà vẫn DANG_CHAY thì coi như đã chết

// GET /api/admin/syncs : 20 đợt đồng bộ gần nhất
exports.listSyncs = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request()
      .input("stale", sql.Int, SYNC_STALE_MINUTES)
      .query(`
        SELECT TOP 20
          MaDotDongBo, TrangThai, KhuVuc, BatDauLuc, KetThucLuc,
          SoBanGhiDoc, SoBanGhiThem, SoBanGhiCapNhat, SoBanGhiLoi,
          CASE
            WHEN TrangThai = 'DANG_CHAY'
             AND DATEDIFF(MINUTE, BatDauLuc, SYSDATETIME()) < @stale
            THEN 1 ELSE 0
          END AS DangChay
        FROM dbo.DotDongBoDuLieu
        ORDER BY MaDotDongBo DESC;
      `);

    return res.json({
      success: true,
      running: result.recordset.some((row) => row.DangChay === 1),
      data: result.recordset,
    });
  } catch (error) {
    console.error("listSyncs:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể lấy lịch sử đồng bộ.",
    });
  }
};

// POST /api/admin/syncs  body: { region: "caolanh" | "vietnam" }
exports.startSync = async (req, res) => {
  try {
    const region = req.body?.region === "caolanh" ? "caolanh" : "vietnam";
    const token = process.env.OSM_SYNC_TOKEN;

    if (!token) {
      return res.status(500).json({
        success: false,
        message: "Thiếu OSM_SYNC_TOKEN trong file .env của backend.",
      });
    }

    const pool = await poolPromise;

    const running = await pool.request()
      .input("stale", sql.Int, SYNC_STALE_MINUTES)
      .query(`
        SELECT COUNT(*) AS n
        FROM dbo.DotDongBoDuLieu
        WHERE TrangThai = 'DANG_CHAY'
          AND DATEDIFF(MINUTE, BatDauLuc, SYSDATETIME()) < @stale;
      `);

    if (running.recordset[0].n > 0) {
      return res.status(409).json({
        success: false,
        message: "Đang có một đợt đồng bộ chạy, hãy đợi nó xong.",
      });
    }

    // Gọi lại route sync có sẵn trên chính server này
    const port = process.env.PORT || 5000;

    const upstream = await fetch(
      `http://127.0.0.1:${port}/api/tramsac/sync/osm/vietnam?region=${region}`,
      { method: "POST", headers: { "x-sync-token": token } }
    );

    const data = await upstream.json().catch(() => ({}));

    if (!upstream.ok) {
      return res.status(upstream.status).json({
        success: false,
        message: data.message || "Không thể bắt đầu đồng bộ.",
      });
    }

    logAdmin(req, "DONG_BO_OSM", `Bắt đầu đồng bộ OSM, khu vực: ${region}`);

    return res.json({
      success: true,
      message:
        region === "caolanh"
          ? "Đã bắt đầu đồng bộ khu vực Cao Lãnh."
          : "Đã bắt đầu đồng bộ cả nước (mất vài giờ).",
      data,
    });
  } catch (error) {
    console.error("startSync:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể bắt đầu đồng bộ.",
    });
  }
};
// ======================================================
// QUẢN LÝ TÀI KHOẢN
// ======================================================

const ACTIVE_STATUS = "HOAT_DONG";
const LOCKED_STATUS = "BI_KHOA";
const ACCOUNT_STATUSES = [ACTIVE_STATUS, LOCKED_STATUS];
const ADMIN_ROLE = "QUAN_TRI_VIEN";

async function logAccount(req, action, note) {
  try {
    const pool = await poolPromise;

    await pool.request()
      .input("accountId", sql.BigInt, req.user.id)
      .input("action", sql.VarChar(100), action)
      .input("note", sql.NVarChar(1000), note)
      .input("ip", sql.VarChar(45), String(req.ip || "").slice(0, 45))
      .query(`
        INSERT INTO dbo.NhatKyHoatDong
          (MaTaiKhoan, HanhDong, DoiTuong, NoiDung, DiaChiIP)
        VALUES
          (@accountId, @action, 'TaiKhoan', @note, @ip);
      `);
  } catch (error) {
    console.error("logAccount:", error.message);
  }
}

// Số quản trị viên đang hoạt động, không tính tài khoản excludeId
async function countOtherActiveAdmins(pool, excludeId) {
  const result = await pool.request()
    .input("admin", sql.NVarChar(50), ADMIN_ROLE)
    .input("active", sql.VarChar(20), ACTIVE_STATUS)
    .input("id", sql.BigInt, excludeId)
    .query(`
      SELECT COUNT(*) AS n
      FROM dbo.TaiKhoan a
      INNER JOIN dbo.TaiKhoan_VaiTro tv ON tv.MaTaiKhoan = a.MaTaiKhoan
      INNER JOIN dbo.VaiTro v ON v.MaVaiTro = tv.MaVaiTro
      WHERE v.TenVaiTro = @admin
        AND a.DaXoa = 0
        AND a.TrangThai = @active
        AND a.MaTaiKhoan <> @id;
    `);

  return result.recordset[0].n;
}

const isValidId = (value) => /^\d{1,18}$/.test(String(value));

// GET /api/admin/roles
exports.listRoles = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT MaVaiTro, TenVaiTro, MoTa
      FROM dbo.VaiTro
      ORDER BY MaVaiTro;
    `);

    return res.json({ success: true, data: result.recordset });
  } catch (error) {
    console.error("listRoles:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể lấy danh sách vai trò.",
    });
  }
};

// GET /api/admin/accounts?keyword=&status=&role=&page=&limit=
exports.listAccounts = async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = Math.min(Math.max(parseInt(req.query.limit) || 20, 1), 100);

    const pool = await poolPromise;
    const request = pool.request();
    const conditions = ["a.DaXoa = 0"];

    if (ACCOUNT_STATUSES.includes(req.query.status)) {
      conditions.push("a.TrangThai = @status");
      request.input("status", sql.VarChar(20), req.query.status);
    }

    const role = String(req.query.role || "").trim().slice(0, 50);

    if (role) {
      conditions.push(`EXISTS (
        SELECT 1
        FROM dbo.TaiKhoan_VaiTro tv
        INNER JOIN dbo.VaiTro v ON v.MaVaiTro = tv.MaVaiTro
        WHERE tv.MaTaiKhoan = a.MaTaiKhoan AND v.TenVaiTro = @role
      )`);
      request.input("role", sql.NVarChar(50), role);
    }

    const keyword = String(req.query.keyword || "").trim().slice(0, 100);

    if (keyword) {
      conditions.push(`(
        a.Email LIKE @keyword
        OR a.TenDangNhap LIKE @keyword
        OR p.HoTen LIKE @keyword
      )`);
      request.input("keyword", sql.NVarChar(250), `%${escapeLike(keyword)}%`);
    }

    request.input("offset", sql.Int, (page - 1) * limit);
    request.input("limit", sql.Int, limit);

    const where = `WHERE ${conditions.join(" AND ")}`;

    const from = `
      FROM dbo.TaiKhoan a
      LEFT JOIN dbo.HoSoCaNhan p ON p.MaTaiKhoan = a.MaTaiKhoan
    `;

    const countResult = await request.query(`
      SELECT COUNT(*) AS total ${from} ${where};
    `);

    const dataResult = await request.query(`
      SELECT
        a.MaTaiKhoan, a.Email, a.TenDangNhap, a.TrangThai,
        a.NgayTao, a.LanDangNhapCuoi,
        p.HoTen, p.SoDienThoai,
        STUFF((
          SELECT ',' + v.TenVaiTro
          FROM dbo.TaiKhoan_VaiTro tv
          INNER JOIN dbo.VaiTro v ON v.MaVaiTro = tv.MaVaiTro
          WHERE tv.MaTaiKhoan = a.MaTaiKhoan
          FOR XML PATH('')
        ), 1, 1, '') AS VaiTro
      ${from}
      ${where}
      ORDER BY a.MaTaiKhoan DESC
      OFFSET @offset ROWS
      FETCH NEXT @limit ROWS ONLY;
    `);

    const total = countResult.recordset[0].total;

    return res.json({
      success: true,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(Math.ceil(total / limit), 1),
      },
      data: dataResult.recordset.map((row) => ({
        ...row,
        VaiTro: row.VaiTro ? row.VaiTro.split(",") : [],
      })),
    });
  } catch (error) {
    console.error("listAccounts:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể lấy danh sách tài khoản.",
    });
  }
};

// PATCH /api/admin/accounts/:id/status  body: { status: "HOAT_DONG" | "BI_KHOA" }
exports.setAccountStatus = async (req, res) => {
  try {
    const id = String(req.params.id);
    const status = req.body?.status;

    if (!isValidId(id) || !ACCOUNT_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Dữ liệu không hợp lệ.",
      });
    }

    if (id === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        message: "Bạn không thể tự khóa chính mình.",
      });
    }

    const pool = await poolPromise;

    // Không cho khóa quản trị viên cuối cùng
    if (status === LOCKED_STATUS) {
      const isAdmin = await pool.request()
        .input("id", sql.BigInt, id)
        .input("admin", sql.NVarChar(50), ADMIN_ROLE)
        .query(`
          SELECT COUNT(*) AS n
          FROM dbo.TaiKhoan_VaiTro tv
          INNER JOIN dbo.VaiTro v ON v.MaVaiTro = tv.MaVaiTro
          WHERE tv.MaTaiKhoan = @id AND v.TenVaiTro = @admin;
        `);

      if (isAdmin.recordset[0].n > 0 && (await countOtherActiveAdmins(pool, id)) === 0) {
        return res.status(400).json({
          success: false,
          message: "Không thể khóa quản trị viên cuối cùng.",
        });
      }
    }

    const update = await pool.request()
      .input("id", sql.BigInt, id)
      .input("status", sql.VarChar(20), status)
      .query(`
        UPDATE dbo.TaiKhoan
        SET TrangThai = @status
        WHERE MaTaiKhoan = @id AND DaXoa = 0;
      `);

    if (!update.rowsAffected[0]) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy tài khoản.",
      });
    }

    // Khóa thì đăng xuất luôn mọi phiên đang mở (bỏ qua nếu tên cột khác)
    if (status === LOCKED_STATUS) {
      try {
        await pool.request()
          .input("id", sql.BigInt, id)
          .query(`DELETE FROM dbo.PhienDangNhap WHERE MaTaiKhoan = @id;`);
      } catch (error) {
        console.error("Không xóa được phiên đăng nhập:", error.message);
      }
    }

    logAccount(
      req,
      status === LOCKED_STATUS ? "KHOA_TAI_KHOAN" : "MO_KHOA_TAI_KHOAN",
      `Tài khoản ${id} -> ${status}`
    );

    return res.json({
      success: true,
      message: status === LOCKED_STATUS ? "Đã khóa tài khoản." : "Đã mở khóa tài khoản.",
    });
  } catch (error) {
    console.error("setAccountStatus:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể cập nhật trạng thái tài khoản.",
    });
  }
};

// PUT /api/admin/accounts/:id/roles  body: { roles: ["NGUOI_DUNG", ...] }
exports.setAccountRoles = async (req, res) => {
  try {
    const id = String(req.params.id);
    const roles = [...new Set((req.body?.roles || []).map(String))];

    if (!isValidId(id) || roles.length === 0 || roles.length > 10) {
      return res.status(400).json({
        success: false,
        message: "Cần chọn ít nhất một vai trò.",
      });
    }

    if (id === String(req.user.id)) {
      return res.status(400).json({
        success: false,
        message: "Bạn không thể tự đổi vai trò của chính mình.",
      });
    }

    const pool = await poolPromise;

    // Không cho gỡ quyền quản trị viên cuối cùng
    if (!roles.includes(ADMIN_ROLE) && (await countOtherActiveAdmins(pool, id)) === 0) {
      const wasAdmin = await pool.request()
        .input("id", sql.BigInt, id)
        .input("admin", sql.NVarChar(50), ADMIN_ROLE)
        .query(`
          SELECT COUNT(*) AS n
          FROM dbo.TaiKhoan_VaiTro tv
          INNER JOIN dbo.VaiTro v ON v.MaVaiTro = tv.MaVaiTro
          WHERE tv.MaTaiKhoan = @id AND v.TenVaiTro = @admin;
        `);

      if (wasAdmin.recordset[0].n > 0) {
        return res.status(400).json({
          success: false,
          message: "Không thể gỡ quyền quản trị viên cuối cùng.",
        });
      }
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    try {
      const request = new sql.Request(transaction);

      request.input("id", sql.BigInt, id);
      request.input("roles", sql.NVarChar(sql.MAX), JSON.stringify(roles));

      const exists = await request.query(`
        SELECT COUNT(*) AS n FROM dbo.TaiKhoan WHERE MaTaiKhoan = @id AND DaXoa = 0;
      `);

      if (exists.recordset[0].n === 0) {
        await transaction.rollback();

        return res.status(404).json({
          success: false,
          message: "Không tìm thấy tài khoản.",
        });
      }

      await request.query(`
        DELETE FROM dbo.TaiKhoan_VaiTro WHERE MaTaiKhoan = @id;
      `);

      const insert = await request.query(`
        INSERT INTO dbo.TaiKhoan_VaiTro (MaTaiKhoan, MaVaiTro)
        SELECT @id, v.MaVaiTro
        FROM dbo.VaiTro v
        WHERE v.TenVaiTro IN (SELECT [value] FROM OPENJSON(@roles));
      `);

      if (insert.rowsAffected[0] !== roles.length) {
        await transaction.rollback();

        return res.status(400).json({
          success: false,
          message: "Có vai trò không tồn tại.",
        });
      }

      await transaction.commit();
    } catch (error) {
      await transaction.rollback().catch(() => {});
      throw error;
    }

    logAccount(req, "DOI_VAI_TRO", `Tài khoản ${id} -> ${roles.join(", ")}`);

    return res.json({ success: true, message: "Đã cập nhật vai trò." });
  } catch (error) {
    console.error("setAccountRoles:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể cập nhật vai trò.",
    });
  }
};