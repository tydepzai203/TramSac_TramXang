
const { sql, poolPromise } = require("../config/db");

// Ánh xạ loại trạm từ frontend sang tên loại trong database
const stationTypes = {
  charging: "TRAM_SAC",
  fuel: "TRAM_NHIEN_LIEU",
  hybrid: "TRAM_HON_HOP",
};

// Điều kiện chung:
// - Trạm đã hoạt động được hiển thị.
// - Trạm OSM đang chờ duyệt vẫn được hiển thị với nhãn Chưa xác minh.
// - Không hiển thị trạm đã xóa hoặc loại trạm ngừng hoạt động.
const activeCondition = `
    t.DaXoa = 0
    AND lt.DangHoatDong = 1
    AND (
        t.TrangThai = 'HOAT_DONG'
        OR (
            t.TrangThai = 'CHO_DUYET'
            AND EXISTS (
                SELECT 1
                FROM dbo.Tram_NguonDuLieu tnd
                INNER JOIN dbo.NguonDuLieu nd
                    ON nd.MaNguon = tnd.MaNguon
                WHERE tnd.MaTram = t.MaTram
                  AND nd.MaNguonCode = 'OSM'
                  AND nd.DangHoatDong = 1
            )
        )
    )
`;

// Truy vấn thông tin chung của trạm
const stationSelect = `
  SELECT
    t.MaTram,
    t.Ten,
    t.DiaChi,
    t.TinhThanh,
    t.QuanHuyen,
    t.PhuongXa,
    t.ViDo,
    t.KinhDo,
    t.GioMoCua,
    t.GioDongCua,
    t.MoCua24Gio,
    t.SoDienThoai,
    t.MoTa,
    t.DiemTrungBinh,
    t.TongLuotDanhGia,
    t.TrangThai,
    t.NguonTao,

    CASE
        WHEN t.TrangThai = 'CHO_DUYET'
            THEN CAST(1 AS BIT)
        ELSE CAST(0 AS BIT)
    END AS ChuaXacMinh,

    lt.MaLoaiTram,
    lt.TenLoai,
    lt.HoTroSac,
    lt.HoTroNhienLieu,

    anh.DuongDan AS AnhDaiDien

  FROM dbo.Tram t

  INNER JOIN dbo.LoaiTram lt
    ON t.MaLoaiTram = lt.MaLoaiTram

  OUTER APPLY (
    SELECT TOP 1 a.DuongDan
    FROM dbo.AnhTram a
    WHERE a.MaTram = t.MaTram
    ORDER BY a.LaAnhDaiDien DESC, a.MaAnh DESC
  ) anh
`;

// Chuẩn hóa loại trạm
function getStationType(value) {
  if (!value) return null;

  const type = stationTypes[value.toLowerCase()];

  return type || null;
}

// GET /api/tramsac
// Lấy danh sách trạm, hỗ trợ phân trang và lọc
exports.getAllStations = async (req, res) => {
  try {
    const pool = await poolPromise;

    const keyword = (req.query.keyword || "").trim();
    const type = req.query.type;

    const page = Math.max(parseInt(req.query.page) || 1, 1);

    const limit = Math.min(
      Math.max(parseInt(req.query.limit) || 10, 1),
      100
    );

    const request = pool.request();

    let where = `WHERE ${activeCondition}`;

    if (keyword) {
      where += `
        AND (
          t.Ten LIKE @keyword
          OR t.DiaChi LIKE @keyword
          OR t.TinhThanh LIKE @keyword
          OR t.QuanHuyen LIKE @keyword
        )
      `;

      request.input(
        "keyword",
        sql.NVarChar(250),
        `%${keyword}%`
      );
    }

    if (type) {
      const category = getStationType(type);

      if (!category) {
        return res.status(400).json({
          success: false,
          message:
            "Loại trạm không hợp lệ. Dùng charging, fuel hoặc hybrid.",
        });
      }

      where += " AND lt.TenLoai = @category";

      request.input(
        "category",
        sql.NVarChar(80),
        category
      );
    }

    request.input(
      "offset",
      sql.Int,
      (page - 1) * limit
    );

    request.input(
      "limit",
      sql.Int,
      limit
    );

    // Đếm tổng số trạm
    const countResult = await request.query(`
      SELECT COUNT_BIG(*) AS total
      FROM dbo.Tram t
      INNER JOIN dbo.LoaiTram lt
        ON t.MaLoaiTram = lt.MaLoaiTram
      ${where};
    `);

    // Lấy danh sách trạm
    const dataResult = await request.query(`
      ${stationSelect}
      ${where}
      ORDER BY t.MaTram DESC
      OFFSET @offset ROWS
      FETCH NEXT @limit ROWS ONLY;
    `);

    const total = Number(countResult.recordset[0].total);

    return res.json({
      success: true,
      message: "Lấy danh sách trạm thành công!",
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
      data: dataResult.recordset,
    });
  } catch (error) {
    console.error("getAllStations:", error);

    return res.status(500).json({
      success: false,
      message: "Lỗi khi lấy danh sách trạm.",
    });
  }
};

// GET /api/tramsac/search
// Tìm kiếm theo tên, địa chỉ, tỉnh thành, quận huyện
exports.searchStations = async (req, res) => {
  return exports.getAllStations(req, res);
};

// GET /api/tramsac/nearby
// Tìm trạm gần tọa độ hiện tại
exports.getNearbyStations = async (req, res) => {
  try {
    const latitude = Number(req.query.latitude);
    const longitude = Number(req.query.longitude);
    const radiusKm = Number(req.query.radiusKm || 10);
    const type = req.query.type;

    // Kiểm tra tọa độ
    if (
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      return res.status(400).json({
        success: false,
        message: "Vĩ độ hoặc kinh độ không hợp lệ.",
      });
    }

    // Kiểm tra bán kính tìm kiếm
    if (
      !Number.isFinite(radiusKm) ||
      radiusKm <= 0 ||
      radiusKm > 100
    ) {
      return res.status(400).json({
        success: false,
        message: "Bán kính phải lớn hơn 0 và không quá 100 km.",
      });
    }

    const pool = await poolPromise;
    const request = pool.request();

    request.input(
      "latitude",
      sql.Decimal(10, 7),
      latitude
    );

    request.input(
      "longitude",
      sql.Decimal(10, 7),
      longitude
    );

    request.input(
      "radiusKm",
      sql.Decimal(8, 2),
      radiusKm
    );

    let where = `WHERE ${activeCondition}`;

    if (type) {
      const category = getStationType(type);

      if (!category) {
        return res.status(400).json({
          success: false,
          message: "Loại trạm không hợp lệ.",
        });
      }

      where += " AND lt.TenLoai = @category";

      request.input(
        "category",
        sql.NVarChar(80),
        category
      );
    }

    const result = await request.query(`
      SELECT
        t.MaTram,
        t.Ten,
        t.DiaChi,
        t.TinhThanh,
        t.QuanHuyen,
        t.PhuongXa,
        t.ViDo,
        t.KinhDo,
        t.GioMoCua,
        t.GioDongCua,
        t.MoCua24Gio,
        t.SoDienThoai,
        t.MoTa,
        t.DiemTrungBinh,
        t.TongLuotDanhGia,
        t.TrangThai,
        t.NguonTao,

        CASE
            WHEN t.TrangThai = 'CHO_DUYET'
                THEN CAST(1 AS BIT)
            ELSE CAST(0 AS BIT)
        END AS ChuaXacMinh,

        lt.TenLoai,
        lt.HoTroSac,
        lt.HoTroNhienLieu,

        anh.DuongDan AS AnhDaiDien,

        kc.KhoangCachKm

      FROM dbo.Tram t

      INNER JOIN dbo.LoaiTram lt
        ON t.MaLoaiTram = lt.MaLoaiTram

      OUTER APPLY (
        SELECT TOP 1 a.DuongDan
        FROM dbo.AnhTram a
        WHERE a.MaTram = t.MaTram
        ORDER BY a.LaAnhDaiDien DESC, a.MaAnh DESC
      ) anh

      CROSS APPLY (
        SELECT
          geography::Point(
            CAST(t.ViDo AS FLOAT),
            CAST(t.KinhDo AS FLOAT),
            4326
          ).STDistance(
            geography::Point(
              CAST(@latitude AS FLOAT),
              CAST(@longitude AS FLOAT),
              4326
            )
          ) / 1000.0 AS KhoangCachKm
      ) kc

      ${where}
        AND kc.KhoangCachKm <= @radiusKm

      ORDER BY kc.KhoangCachKm ASC;
    `);

    return res.json({
      success: true,
      message: "Tìm trạm gần vị trí thành công!",
      location: {
        latitude,
        longitude,
        radiusKm,
      },
      total: result.recordset.length,
      data: result.recordset,
    });
  } catch (error) {
    console.error("getNearbyStations:", error);

    return res.status(500).json({
      success: false,
      message: "Lỗi khi tìm trạm gần vị trí.",
    });
  }
};

// GET /api/tramsac/categories
// Lấy danh mục loại trạm
exports.getStationCategories = async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT
        MaLoaiTram,
        TenLoai,
        MoTa,
        HoTroSac,
        HoTroNhienLieu
      FROM dbo.LoaiTram
      WHERE DangHoatDong = 1
      ORDER BY MaLoaiTram;
    `);

    return res.json({
      success: true,
      total: result.recordset.length,
      data: result.recordset,
    });
  } catch (error) {
    console.error("getStationCategories:", error);

    return res.status(500).json({
      success: false,
      message: "Lỗi khi lấy danh mục loại trạm.",
    });
  }
};

// GET /api/tramsac/:id
// Xem chi tiết một trạm
exports.getStationById = async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isSafeInteger(id) || id <= 0) {
      return res.status(400).json({
        success: false,
        message: "Mã trạm không hợp lệ.",
      });
    }

    const pool = await poolPromise;

    const result = await pool.request()
      .input("id", sql.BigInt, id)
      .query(`
        ${stationSelect}
        WHERE t.MaTram = @id
          AND ${activeCondition};
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message: "Không tìm thấy trạm.",
      });
    }

    const station = result.recordset[0];

    // Lấy danh sách hình ảnh
    const images = await pool.request()
      .input("id", sql.BigInt, id)
      .query(`
        SELECT
          MaAnh,
          DuongDan,
          ChuThich,
          LaAnhDaiDien
        FROM dbo.AnhTram
        WHERE MaTram = @id
        ORDER BY LaAnhDaiDien DESC, MaAnh DESC;
      `);

    // Lấy danh sách dịch vụ tiện ích
    const services = await pool.request()
      .input("id", sql.BigInt, id)
      .query(`
        SELECT
          dv.MaDichVu,
          dv.Ten,
          dv.MoTa,
          dv.DuongDanBieuTuong,
          tdv.GhiChu
        FROM dbo.Tram_DichVu tdv
        INNER JOIN dbo.DichVuTienIch dv
          ON tdv.MaDichVu = dv.MaDichVu
        WHERE tdv.MaTram = @id
          AND dv.DangHoatDong = 1;
      `);

    return res.json({
      success: true,
      data: {
        ...station,
        hinhAnh: images.recordset,
        dichVuTienIch: services.recordset,
      },
    });
  } catch (error) {
    console.error("getStationById:", error);

    return res.status(500).json({
      success: false,
      message: "Lỗi khi lấy thông tin trạm.",
    });
  }
};
