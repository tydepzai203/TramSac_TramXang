const { sql, poolPromise } = require("../config/db");

const TYPE_MAP = {
  charging: "TRAM_SAC",
  fuel: "TRAM_NHIEN_LIEU",
  hybrid: "TRAM_HON_HOP",
};

const MAX_PENDING_PER_USER = 10;

// Trạm người dùng được phép thấy: đã duyệt, hoặc trạm OSM chưa duyệt (giống bản đồ)
const VISIBLE = `
  t.DaXoa = 0 AND (
    t.TrangThai = 'HOAT_DONG'
    OR (t.TrangThai = 'CHO_DUYET' AND t.NguonTao = 'NGUON_BEN_NGOAI')
  )
`;

// Tính lại điểm trung bình và số lượt đánh giá của một trạm (@id)
const RECOMPUTE_RATING = `
  UPDATE t
  SET t.DiemTrungBinh = ISNULL(x.Tb, 0),
      t.TongLuotDanhGia = ISNULL(x.So, 0)
  FROM dbo.Tram t
  OUTER APPLY (
    SELECT AVG(CAST(d.DiemSo AS DECIMAL(5,2))) AS Tb, COUNT(*) AS So
    FROM dbo.DanhGia d
    WHERE d.MaTram = t.MaTram AND d.TrangThai = 'HIEN_THI'
  ) x
  WHERE t.MaTram = @id;
`;

const isId = (value) => /^\d{1,18}$/.test(String(value));

const clean = (value, max) =>
  String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

function normalizeTime(value) {
  const text = String(value ?? "").trim();

  if (!text) return { ok: true, value: null };

  const match = text.match(/^(\d{1,2}):(\d{2})$/);

  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) {
    return { ok: false };
  }

  return { ok: true, value: `${match[1].padStart(2, "0")}:${match[2]}` };
}

const fail = (res, message, status = 400) =>
  res.status(status).json({ success: false, message });

const serverError = (res, tag, error, message) => {
  console.error(`${tag}:`, error);
  return fail(res, message, 500);
};

// ======================================================
// POST /api/community/stations : người dùng đề xuất trạm mới
// ======================================================
exports.suggestStation = async (req, res) => {
  try {
    const body = req.body || {};

    const ten = clean(body.ten, 200);
    const diaChi = clean(body.diaChi, 500);

    if (!ten) return fail(res, "Vui lòng nhập tên trạm.");
    if (!diaChi) return fail(res, "Vui lòng nhập địa chỉ.");

    if (!TYPE_MAP[body.loaiTram]) {
      return fail(res, "Vui lòng chọn loại trạm.");
    }

    const lat = Number(body.lat);
    const lng = Number(body.lng);

    if (
      !Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < 6 || lat > 24 || lng < 102 || lng > 118
    ) {
      return fail(res, "Vị trí phải nằm trong lãnh thổ Việt Nam. Hãy chọn một điểm trên bản đồ.");
    }

    const phone = clean(body.soDienThoai, 20);

    if (phone && !/^[0-9+\s().-]{6,20}$/.test(phone)) {
      return fail(res, "Số điện thoại không hợp lệ.");
    }

    const open24 = body.moCua24Gio === true || body.moCua24Gio === "true";
    const openTime = normalizeTime(open24 ? "" : body.gioMoCua);
    const closeTime = normalizeTime(open24 ? "" : body.gioDongCua);

    if (!openTime.ok || !closeTime.ok) {
      return fail(res, "Giờ phải có dạng HH:mm, ví dụ 06:30.");
    }

    const pool = await poolPromise;
    const accountId = String(req.user.id);

    // Giới hạn số đề xuất đang chờ duyệt của mỗi tài khoản
    const pending = await pool.request()
      .input("prefix", sql.NVarChar(150), `${accountId}:%`)
      .query(`
        SELECT COUNT(*) AS n
        FROM dbo.Tram t
        INNER JOIN dbo.Tram_NguonDuLieu s ON s.MaTram = t.MaTram
        INNER JOIN dbo.NguonDuLieu n
          ON n.MaNguon = s.MaNguon AND n.MaNguonCode = 'USER'
        WHERE s.MaDoiTuongNgoai LIKE @prefix
          AND t.TrangThai = 'CHO_DUYET' AND t.DaXoa = 0;
      `);

    if (pending.recordset[0].n >= MAX_PENDING_PER_USER) {
      return fail(
        res,
        `Bạn đang có ${MAX_PENDING_PER_USER} đề xuất chờ duyệt. Hãy đợi quản trị viên xử lý bớt rồi gửi thêm.`,
        429
      );
    }

    // Chặn trùng: đã có trạm trong bán kính khoảng 30 mét
    const duplicate = await pool.request()
      .input("lat", sql.Decimal(10, 7), lat)
      .input("lng", sql.Decimal(10, 7), lng)
      .query(`
        SELECT TOP 1 MaTram, Ten
        FROM dbo.Tram
        WHERE DaXoa = 0
          AND TrangThai IN ('HOAT_DONG', 'CHO_DUYET')
          AND ViDo BETWEEN @lat - 0.0003 AND @lat + 0.0003
          AND KinhDo BETWEEN @lng - 0.0003 AND @lng + 0.0003;
      `);

    if (duplicate.recordset.length > 0) {
      return fail(
        res,
        `Gần vị trí này đã có trạm "${duplicate.recordset[0].Ten}". Hãy kiểm tra lại trên bản đồ.`,
        409
      );
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin();

    let newId;

    try {
      const request = new sql.Request(transaction);

      request.input("loai", sql.NVarChar(80), TYPE_MAP[body.loaiTram]);
      request.input("ten", sql.NVarChar(200), ten);
      request.input("diaChi", sql.NVarChar(500), diaChi);
      request.input("tinh", sql.NVarChar(100), clean(body.tinhThanh, 100) || null);
      request.input("huyen", sql.NVarChar(100), clean(body.quanHuyen, 100) || null);
      request.input("xa", sql.NVarChar(100), clean(body.phuongXa, 100) || null);
      request.input("lat", sql.Decimal(10, 7), lat);
      request.input("lng", sql.Decimal(10, 7), lng);
      request.input("gioMo", sql.VarChar(8), openTime.value);
      request.input("gioDong", sql.VarChar(8), closeTime.value);
      request.input("h24", sql.Bit, open24);
      request.input("phone", sql.VarChar(20), phone || null);
      request.input(
        "moTa",
        sql.NVarChar(sql.MAX),
        String(body.moTa ?? "").trim().slice(0, 2000) || null
      );

      const inserted = await request.query(`
        INSERT INTO dbo.Tram
          (MaLoaiTram, Ten, DiaChi, TinhThanh, QuanHuyen, PhuongXa,
           ViDo, KinhDo, GioMoCua, GioDongCua, MoCua24Gio, SoDienThoai,
           MoTa, TrangThai, NguonTao)
        OUTPUT INSERTED.MaTram AS id
        VALUES
          ((SELECT MaLoaiTram FROM dbo.LoaiTram WHERE TenLoai = @loai),
           @ten, @diaChi, @tinh, @huyen, @xa,
           @lat, @lng, @gioMo, @gioDong, @h24, @phone,
           @moTa, 'CHO_DUYET', 'NGUOI_DUNG');
      `);

      newId = String(inserted.recordset[0].id);

      request.input("newId", sql.BigInt, newId);
      request.input("ext", sql.NVarChar(150), `${accountId}:${newId}`);

      // Ghi lại ai là người đề xuất
      await request.query(`
        INSERT INTO dbo.Tram_NguonDuLieu
          (MaTram, MaNguon, LoaiDoiTuongNgoai, MaDoiTuongNgoai, LaNguonChinh)
        SELECT @newId, MaNguon, 'tai_khoan', @ext, 1
        FROM dbo.NguonDuLieu
        WHERE MaNguonCode = 'USER';
      `);

      await transaction.commit();
    } catch (error) {
      await transaction.rollback().catch(() => {});
      throw error;
    }

    return res.status(201).json({
      success: true,
      message: "Đã gửi đề xuất. Quản trị viên sẽ kiểm tra trước khi hiển thị trên bản đồ.",
      data: { id: newId },
    });
  } catch (error) {
    return serverError(res, "suggestStation", error, "Không thể gửi đề xuất.");
  }
};

// ======================================================
// GET /api/community/stations/:id : thông tin trạm cho trang chi tiết
// ======================================================
exports.getStation = async (req, res) => {
  try {
    if (!isId(req.params.id)) return fail(res, "Mã trạm không hợp lệ.");

    const pool = await poolPromise;

    const result = await pool.request()
      .input("id", sql.BigInt, req.params.id)
      .query(`
        SELECT
          t.MaTram, t.Ten, t.DiaChi, t.TinhThanh, t.QuanHuyen, t.PhuongXa,
          t.ViDo, t.KinhDo,
          CONVERT(VARCHAR(5), t.GioMoCua, 108) AS GioMoCua,
          CONVERT(VARCHAR(5), t.GioDongCua, 108) AS GioDongCua,
          t.MoCua24Gio, t.SoDienThoai, t.MoTa, t.TrangThai, t.NguonTao,
          lt.TenLoai,
          img.DuongDan AS AnhDaiDien,
          src.UrlBanGhiNgoai AS OsmUrl
        FROM dbo.Tram t
        INNER JOIN dbo.LoaiTram lt ON lt.MaLoaiTram = t.MaLoaiTram
        OUTER APPLY (
          SELECT TOP 1 a.DuongDan
          FROM dbo.AnhTram a
          WHERE a.MaTram = t.MaTram
          ORDER BY a.LaAnhDaiDien DESC, a.MaAnh DESC
        ) img
        OUTER APPLY (
          SELECT TOP 1 s.UrlBanGhiNgoai
          FROM dbo.Tram_NguonDuLieu s
          WHERE s.MaTram = t.MaTram AND s.UrlBanGhiNgoai IS NOT NULL
          ORDER BY s.LaNguonChinh DESC, s.MaTramNguon
        ) src
        WHERE t.MaTram = @id AND ${VISIBLE};
      `);

    if (result.recordset.length === 0) {
      return fail(res, "Không tìm thấy trạm.", 404);
    }

    return res.json({ success: true, data: result.recordset[0] });
  } catch (error) {
    return serverError(res, "getStation", error, "Không thể lấy thông tin trạm.");
  }
};

// ======================================================
// GET /api/community/stations/:id/reviews?page=1
// ======================================================
exports.getReviews = async (req, res) => {
  try {
    if (!isId(req.params.id)) return fail(res, "Mã trạm không hợp lệ.");

    const page = Math.max(parseInt(req.query.page) || 1, 1);
    const limit = 10;

    const pool = await poolPromise;

    const result = await pool.request()
      .input("id", sql.BigInt, req.params.id)
      .input("offset", sql.Int, (page - 1) * limit)
      .input("limit", sql.Int, limit)
      .query(`
        SELECT DiemSo, COUNT(*) AS SoLuong
        FROM dbo.DanhGia
        WHERE MaTram = @id AND TrangThai = 'HIEN_THI'
        GROUP BY DiemSo;

        SELECT
          d.MaDanhGia, d.DiemSo, d.BinhLuan, d.NgayTao, d.NgayCapNhat,
          COALESCE(p.HoTen, a.TenDangNhap) AS TenNguoi
        FROM dbo.DanhGia d
        INNER JOIN dbo.TaiKhoan a ON a.MaTaiKhoan = d.MaTaiKhoan
        LEFT JOIN dbo.HoSoCaNhan p ON p.MaTaiKhoan = d.MaTaiKhoan
        WHERE d.MaTram = @id AND d.TrangThai = 'HIEN_THI'
        ORDER BY d.NgayTao DESC
        OFFSET @offset ROWS
        FETCH NEXT @limit ROWS ONLY;
      `);

    const distribution = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    let count = 0;
    let sum = 0;

    for (const row of result.recordsets[0]) {
      distribution[row.DiemSo] = row.SoLuong;
      count += row.SoLuong;
      sum += row.DiemSo * row.SoLuong;
    }

    return res.json({
      success: true,
      summary: {
        count,
        average: count ? Math.round((sum / count) * 10) / 10 : 0,
        distribution,
      },
      pagination: {
        page,
        limit,
        totalPages: Math.max(Math.ceil(count / limit), 1),
      },
      data: result.recordsets[1],
    });
  } catch (error) {
    return serverError(res, "getReviews", error, "Không thể lấy đánh giá.");
  }
};

// ======================================================
// GET /api/community/stations/:id/me : đánh giá và yêu thích của tôi
// ======================================================
exports.getMine = async (req, res) => {
  try {
    if (!isId(req.params.id)) return fail(res, "Mã trạm không hợp lệ.");

    const pool = await poolPromise;

    const result = await pool.request()
      .input("id", sql.BigInt, req.params.id)
      .input("acc", sql.BigInt, req.user.id)
      .query(`
        SELECT DiemSo, BinhLuan, TrangThai
        FROM dbo.DanhGia
        WHERE MaTaiKhoan = @acc AND MaTram = @id;

        SELECT COUNT(*) AS n
        FROM dbo.YeuThich
        WHERE MaTaiKhoan = @acc AND MaTram = @id;
      `);

    const review = result.recordsets[0][0];

    return res.json({
      success: true,
      data: {
        review: review
          ? {
              score: review.DiemSo,
              comment: review.BinhLuan || "",
              hidden: review.TrangThai === "DA_AN",
            }
          : null,
        favorite: result.recordsets[1][0].n > 0,
      },
    });
  } catch (error) {
    return serverError(res, "getMine", error, "Không thể lấy dữ liệu của bạn.");
  }
};

// ======================================================
// PUT /api/community/stations/:id/review  body: { score, comment }
// ======================================================
exports.saveReview = async (req, res) => {
  try {
    if (!isId(req.params.id)) return fail(res, "Mã trạm không hợp lệ.");

    const score = Number(req.body?.score);

    if (!Number.isInteger(score) || score < 1 || score > 5) {
      return fail(res, "Điểm đánh giá phải từ 1 đến 5 sao.");
    }

    const comment = String(req.body?.comment ?? "").trim().slice(0, 2000);

    const pool = await poolPromise;

    const station = await pool.request()
      .input("id", sql.BigInt, req.params.id)
      .query(`SELECT 1 AS ok FROM dbo.Tram t WHERE t.MaTram = @id AND ${VISIBLE};`);

    if (station.recordset.length === 0) {
      return fail(res, "Không tìm thấy trạm.", 404);
    }

    await pool.request()
      .input("id", sql.BigInt, req.params.id)
      .input("acc", sql.BigInt, req.user.id)
      .input("score", sql.TinyInt, score)
      .input("comment", sql.NVarChar(2000), comment || null)
      .query(`
        SET XACT_ABORT ON;
        BEGIN TRAN;

        UPDATE dbo.DanhGia
        SET DiemSo = @score, BinhLuan = @comment, NgayCapNhat = SYSDATETIME()
        WHERE MaTaiKhoan = @acc AND MaTram = @id;

        IF @@ROWCOUNT = 0
          INSERT INTO dbo.DanhGia (MaTaiKhoan, MaTram, DiemSo, BinhLuan)
          VALUES (@acc, @id, @score, @comment);

        ${RECOMPUTE_RATING}

        COMMIT;
      `);

    return res.json({ success: true, message: "Đã lưu đánh giá của bạn." });
  } catch (error) {
    return serverError(res, "saveReview", error, "Không thể lưu đánh giá.");
  }
};

// ======================================================
// DELETE /api/community/stations/:id/review
// ======================================================
exports.deleteReview = async (req, res) => {
  try {
    if (!isId(req.params.id)) return fail(res, "Mã trạm không hợp lệ.");

    const pool = await poolPromise;

    await pool.request()
      .input("id", sql.BigInt, req.params.id)
      .input("acc", sql.BigInt, req.user.id)
      .query(`
        SET XACT_ABORT ON;
        BEGIN TRAN;

        DELETE FROM dbo.DanhGia WHERE MaTaiKhoan = @acc AND MaTram = @id;

        ${RECOMPUTE_RATING}

        COMMIT;
      `);

    return res.json({ success: true, message: "Đã xóa đánh giá." });
  } catch (error) {
    return serverError(res, "deleteReview", error, "Không thể xóa đánh giá.");
  }
};

// ======================================================
// PUT / DELETE /api/community/stations/:id/favorite
// ======================================================
exports.addFavorite = async (req, res) => {
  try {
    if (!isId(req.params.id)) return fail(res, "Mã trạm không hợp lệ.");

    const pool = await poolPromise;

    const station = await pool.request()
      .input("id", sql.BigInt, req.params.id)
      .query(`SELECT 1 AS ok FROM dbo.Tram t WHERE t.MaTram = @id AND ${VISIBLE};`);

    if (station.recordset.length === 0) {
      return fail(res, "Không tìm thấy trạm.", 404);
    }

    await pool.request()
      .input("id", sql.BigInt, req.params.id)
      .input("acc", sql.BigInt, req.user.id)
      .query(`
        IF NOT EXISTS (
          SELECT 1 FROM dbo.YeuThich WHERE MaTaiKhoan = @acc AND MaTram = @id
        )
          INSERT INTO dbo.YeuThich (MaTaiKhoan, MaTram) VALUES (@acc, @id);
      `);

    return res.json({ success: true, message: "Đã thêm vào yêu thích." });
  } catch (error) {
    return serverError(res, "addFavorite", error, "Không thể thêm vào yêu thích.");
  }
};

exports.removeFavorite = async (req, res) => {
  try {
    if (!isId(req.params.id)) return fail(res, "Mã trạm không hợp lệ.");

    const pool = await poolPromise;

    await pool.request()
      .input("id", sql.BigInt, req.params.id)
      .input("acc", sql.BigInt, req.user.id)
      .query(`
        DELETE FROM dbo.YeuThich WHERE MaTaiKhoan = @acc AND MaTram = @id;
      `);

    return res.json({ success: true, message: "Đã bỏ khỏi yêu thích." });
  } catch (error) {
    return serverError(res, "removeFavorite", error, "Không thể bỏ yêu thích.");
  }
};

// ======================================================
// GET /api/community/favorites
// ======================================================
exports.listFavorites = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request()
      .input("acc", sql.BigInt, req.user.id)
      .query(`
        SELECT
          t.MaTram, t.Ten, t.DiaChi, t.TinhThanh, t.TrangThai,
          t.DiemTrungBinh, t.TongLuotDanhGia, lt.TenLoai, y.NgayThem
        FROM dbo.YeuThich y
        INNER JOIN dbo.Tram t ON t.MaTram = y.MaTram
        INNER JOIN dbo.LoaiTram lt ON lt.MaLoaiTram = t.MaLoaiTram
        WHERE y.MaTaiKhoan = @acc AND t.DaXoa = 0
        ORDER BY y.NgayThem DESC;
      `);

    return res.json({ success: true, data: result.recordset });
  } catch (error) {
    return serverError(res, "listFavorites", error, "Không thể lấy danh sách yêu thích.");
  }
};