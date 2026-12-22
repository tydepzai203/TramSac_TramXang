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

// Các cột thông tin chung của trạm.
// Giờ mở cửa (kiểu TIME) đổi sang chuỗi HH:mm để không bị lệch múi giờ khi gửi JSON.
const stationFields = `
    t.MaTram,
    t.Ten,
    t.DiaChi,
    t.TinhThanh,
    t.QuanHuyen,
    t.PhuongXa,
    t.ViDo,
    t.KinhDo,
    CONVERT(VARCHAR(5), t.GioMoCua, 108) AS GioMoCua,
    CONVERT(VARCHAR(5), t.GioDongCua, 108) AS GioDongCua,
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
`;

const stationFrom = `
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

const stationSelect = `SELECT ${stationFields} ${stationFrom}`;

// Chuẩn hóa loại trạm
function getStationType(value) {
  if (!value) return null;

  const type = stationTypes[value.toLowerCase()];

  return type || null;
}

// Lọc theo khả năng của trạm: trạm hỗn hợp xuất hiện ở cả hai tab
function getCapabilityCondition(value) {
  if (value === "charging") return "lt.HoTroSac = 1";
  if (value === "fuel") return "lt.HoTroNhienLieu = 1";
  return null;
}

// ======================================================
// CHI TIẾT MỘT TRẠM (trụ sạc, cổng, cột bơm, giá, dịch vụ, ảnh)
// ======================================================

async function loadStationDetail(pool, id) {
  const query = (text) =>
    pool.request().input("id", sql.BigInt, String(id)).query(text);

  const [anh, trusac, cotbom, giaHienHanh, dichvu] = await Promise.all([
    query(`
      SELECT MaAnh, DuongDan, ChuThich, LaAnhDaiDien
      FROM dbo.AnhTram
      WHERE MaTram = @id
      ORDER BY LaAnhDaiDien DESC, MaAnh
    `),

    query(`
      SELECT
        ts.MaTru, ts.MaSo, ts.CongSuatKW, ts.TrangThai AS TrangThaiTru,
        cs.MaCong, cs.CongSuatToiDaKW, cs.TrangThai AS TrangThaiCong,
        lc.TenLoai AS TenLoaiCong, lc.TieuChuan, lc.LoaiDong
      FROM dbo.TruSac ts
      LEFT JOIN dbo.CongSac cs ON cs.MaTru = ts.MaTru
      LEFT JOIN dbo.LoaiCongSac lc ON lc.MaLoaiCongSac = cs.MaLoaiCongSac
      WHERE ts.MaTram = @id
      ORDER BY ts.MaSo, cs.MaCong
    `),

    query(`
      SELECT
        cb.MaCotBom, cb.MaSo, cb.TrangThai,
        nl.MaLoaiNhienLieu, nl.TenLoai AS TenNhienLieu, nl.DonVi
      FROM dbo.CotBom cb
      JOIN dbo.LoaiNhienLieu nl ON nl.MaLoaiNhienLieu = cb.MaLoaiNhienLieu
      WHERE cb.MaTram = @id
      ORDER BY cb.MaSo
    `),

    query(`
      SELECT
        mg.MaGia, mg.DonGia, mg.DonVi, mg.HieuLucTu, mg.NgayCapNhat,
        mg.MaLoaiCongSac,   lc.TenLoai AS TenLoaiCong,
        mg.MaLoaiNhienLieu, nl.TenLoai AS TenNhienLieu
      FROM dbo.MucGia mg
      LEFT JOIN dbo.LoaiCongSac lc   ON lc.MaLoaiCongSac   = mg.MaLoaiCongSac
      LEFT JOIN dbo.LoaiNhienLieu nl ON nl.MaLoaiNhienLieu = mg.MaLoaiNhienLieu
      WHERE mg.MaTram = @id
        AND mg.HieuLucTu <= CAST(SYSDATETIME() AS DATE)
        AND (mg.HieuLucDen IS NULL OR mg.HieuLucDen >= CAST(SYSDATETIME() AS DATE))
      ORDER BY mg.MaGia
    `),

    query(`
      SELECT dv.MaDichVu, dv.Ten, dv.MoTa, dv.DuongDanBieuTuong, td.GhiChu
      FROM dbo.Tram_DichVu td
      JOIN dbo.DichVuTienIch dv ON dv.MaDichVu = td.MaDichVu
      WHERE td.MaTram = @id AND dv.DangHoatDong = 1
      ORDER BY dv.Ten
    `),
  ]);

  // Gom các dòng (trụ x cổng) thành: trụ -> danh sách cổng
  const truMap = new Map();

  for (const row of trusac.recordset) {
    if (!truMap.has(row.MaTru)) {
      truMap.set(row.MaTru, {
        MaTru: row.MaTru,
        MaSo: row.MaSo,
        CongSuatKW: row.CongSuatKW,
        TrangThai: row.TrangThaiTru,
        Cong: [],
      });
    }

    if (row.MaCong != null) {
      truMap.get(row.MaTru).Cong.push({
        MaCong: row.MaCong,
        TenLoaiCong: row.TenLoaiCong,
        TieuChuan: row.TieuChuan,
        LoaiDong: row.LoaiDong,
        CongSuatToiDaKW: row.CongSuatToiDaKW,
        TrangThaiCong: row.TrangThaiCong,
      });
    }
  }

  return {
    Anh: anh.recordset,
    TruSac: [...truMap.values()],
    CotBom: cotbom.recordset,
    MucGia: giaHienHanh.recordset,
    DichVu: dichvu.recordset,
  };
}

// ======================================================
// GET /api/tramsac
// Lấy danh sách trạm, hỗ trợ phân trang và lọc
// ======================================================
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

      request.input("keyword", sql.NVarChar(250), `%${keyword}%`);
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

      request.input("category", sql.NVarChar(80), category);
    }

    request.input("offset", sql.Int, (page - 1) * limit);
    request.input("limit", sql.Int, limit);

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
exports.searchStations = async (req, res) => {
  return exports.getAllStations(req, res);
};

// ======================================================
// GET /api/tramsac/map
// Toàn bộ trạm ở dạng NHẸ (chỉ đủ để vẽ marker và gom cụm trên bản đồ).
// Trả về mảng khóa ngắn để giảm dung lượng khi có hàng chục nghìn trạm:
//   id, lat, lng, t (S = sạc, N = nhiên liệu, H = hỗn hợp), u (1 = chưa xác minh), n (tên)
// Kết quả được cache 60 giây. Thêm ?refresh=1 để bỏ qua cache.
// ======================================================
const MAP_CACHE_MS = 60 * 1000;
const MAP_MAX_POINTS = 50000;

let mapPointsCache = null;

exports.getMapPoints = async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === "1";

    if (
      !forceRefresh &&
      mapPointsCache &&
      Date.now() - mapPointsCache.at < MAP_CACHE_MS
    ) {
      return res.json(mapPointsCache.body);
    }

    const pool = await poolPromise;

    const result = await pool.request()
      .input("cap", sql.Int, MAP_MAX_POINTS + 1)
      .query(`
        SELECT TOP (@cap)
          t.MaTram AS id,
          t.ViDo   AS lat,
          t.KinhDo AS lng,
          CASE lt.TenLoai
            WHEN 'TRAM_SAC' THEN 'S'
            WHEN 'TRAM_HON_HOP' THEN 'H'
            ELSE 'N'
          END AS t,
          CASE WHEN t.TrangThai = 'CHO_DUYET' THEN 1 ELSE 0 END AS u,
          t.Ten AS n
        FROM dbo.Tram t
        INNER JOIN dbo.LoaiTram lt
          ON t.MaLoaiTram = lt.MaLoaiTram
        WHERE ${activeCondition};
      `);

    const truncated = result.recordset.length > MAP_MAX_POINTS;
    const data = truncated
      ? result.recordset.slice(0, MAP_MAX_POINTS)
      : result.recordset;

    const body = {
      success: true,
      total: data.length,
      truncated,
      data,
    };

    mapPointsCache = { at: Date.now(), body };

    return res.json(body);
  } catch (error) {
    console.error("getMapPoints:", error);

    return res.status(500).json({
      success: false,
      message: "Lỗi khi lấy dữ liệu bản đồ.",
    });
  }
};

// ======================================================
// GET /api/tramsac/in-bounds
// Trạm trong khung nhìn của bản đồ (danh sách bên cạnh bản đồ).
// Tham số: south, west, north, east, [centerLat, centerLng], [type], [limit]
// Sắp xếp theo khoảng cách đến tâm bản đồ, chỉ trả về tối đa `limit` trạm.
// ======================================================
exports.getStationsInBounds = async (req, res) => {
  try {
    const south = Number(req.query.south);
    const west = Number(req.query.west);
    const north = Number(req.query.north);
    const east = Number(req.query.east);

    if (
      ![south, west, north, east].every(Number.isFinite) ||
      south < -90 ||
      north > 90 ||
      south >= north ||
      west < -180 ||
      east > 180 ||
      west >= east
    ) {
      return res.status(400).json({
        success: false,
        message: "Khung bản đồ không hợp lệ.",
      });
    }

    const centerLat = Number.isFinite(Number(req.query.centerLat))
      ? Number(req.query.centerLat)
      : (south + north) / 2;

    const centerLng = Number.isFinite(Number(req.query.centerLng))
      ? Number(req.query.centerLng)
      : (west + east) / 2;

    const limit = Math.min(
      Math.max(parseInt(req.query.limit) || 50, 1),
      200
    );

    let where = `WHERE ${activeCondition}
      AND t.ViDo BETWEEN @south AND @north
      AND t.KinhDo BETWEEN @west AND @east`;

    if (req.query.type) {
      const capability = getCapabilityCondition(req.query.type);

      if (!capability) {
        return res.status(400).json({
          success: false,
          message: "Loại trạm không hợp lệ. Dùng charging hoặc fuel.",
        });
      }

      where += ` AND ${capability}`;
    }

    const pool = await poolPromise;

    // Chọn trước `limit` trạm gần tâm nhất (chỉ lấy mã), sau đó mới ghép thông tin
    // và ảnh cho đúng các trạm đó. Tham số bbox dùng DECIMAL để dùng được index.
    const result = await pool.request()
      .input("south", sql.Decimal(10, 7), south)
      .input("north", sql.Decimal(10, 7), north)
      .input("west", sql.Decimal(10, 7), west)
      .input("east", sql.Decimal(10, 7), east)
      .input("centerLat", sql.Float, centerLat)
      .input("centerLng", sql.Float, centerLng)
      .input("limit", sql.Int, limit)
      .query(`
        WITH nearest AS (
          SELECT TOP (@limit)
            t.MaTram,
            COUNT(*) OVER() AS TongSo,
            ((t.ViDo - @centerLat) * (t.ViDo - @centerLat)
           + (t.KinhDo - @centerLng) * (t.KinhDo - @centerLng)) AS KhoangCachBinh
          FROM dbo.Tram t
          INNER JOIN dbo.LoaiTram lt
            ON t.MaLoaiTram = lt.MaLoaiTram
          ${where}
          ORDER BY KhoangCachBinh ASC
        )
        SELECT
          ${stationFields},
          n.TongSo
        FROM nearest n
        INNER JOIN dbo.Tram t
          ON t.MaTram = n.MaTram
        INNER JOIN dbo.LoaiTram lt
          ON lt.MaLoaiTram = t.MaLoaiTram
        OUTER APPLY (
          SELECT TOP 1 a.DuongDan
          FROM dbo.AnhTram a
          WHERE a.MaTram = t.MaTram
          ORDER BY a.LaAnhDaiDien DESC, a.MaAnh DESC
        ) anh
        ORDER BY n.KhoangCachBinh ASC;
      `);

    const total = result.recordset.length
      ? Number(result.recordset[0].TongSo)
      : 0;

    const data = result.recordset.map(({ TongSo, ...station }) => station);

    return res.json({
      success: true,
      total,
      limit,
      truncated: total > data.length,
      data,
    });
  } catch (error) {
    console.error("getStationsInBounds:", error);

    return res.status(500).json({
      success: false,
      message: "Lỗi khi lấy trạm trong khung bản đồ.",
    });
  }
};

// ======================================================
// GET /api/tramsac/nearby
// Tìm trạm gần tọa độ hiện tại.
// Lọc sơ bằng khung tọa độ (dùng index IX_Tram_ToaDo) rồi mới tính khoảng cách chính xác.
// Mặc định trả về tối đa 500 trạm gần nhất, có `total` là tổng số trạm trong bán kính.
// ======================================================
exports.getNearbyStations = async (req, res) => {
  try {
    const latitude = Number(req.query.latitude);
    const longitude = Number(req.query.longitude);
    const radiusKm = Number(req.query.radiusKm || 10);
    const type = req.query.type;

    const limit = Math.min(
      Math.max(parseInt(req.query.limit) || 500, 1),
      1000
    );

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

    // Khung tọa độ bao quanh vòng tròn (thừa 2% cho an toàn)
    const margin = 1.02;
    const deltaLat = (radiusKm / 110.574) * margin;
    const cosLat = Math.cos((latitude * Math.PI) / 180);
    const deltaLng =
      Math.abs(cosLat) < 0.01
        ? 180
        : (radiusKm / (111.32 * Math.abs(cosLat))) * margin;

    const pool = await poolPromise;
    const request = pool.request();

    request.input("latitude", sql.Float, latitude);
    request.input("longitude", sql.Float, longitude);
    request.input("radiusKm", sql.Float, radiusKm);
    request.input("minLat", sql.Float, latitude - deltaLat);
    request.input("maxLat", sql.Float, latitude + deltaLat);
    request.input("minLng", sql.Float, longitude - deltaLng);
    request.input("maxLng", sql.Float, longitude + deltaLng);
    request.input("limit", sql.Int, limit);

    let where = `WHERE ${activeCondition}
      AND t.ViDo BETWEEN @minLat AND @maxLat
      AND t.KinhDo BETWEEN @minLng AND @maxLng`;

    if (type) {
      const category = getStationType(type);

      if (!category) {
        return res.status(400).json({
          success: false,
          message: "Loại trạm không hợp lệ.",
        });
      }

      where += " AND lt.TenLoai = @category";

      request.input("category", sql.NVarChar(80), category);
    }

    const result = await request.query(`
      SELECT TOP (@limit)
        ${stationFields},
        kc.KhoangCachKm,
        COUNT(*) OVER() AS TongSo

      ${stationFrom}

      CROSS APPLY (
        SELECT
          geography::Point(
            CAST(t.ViDo AS FLOAT),
            CAST(t.KinhDo AS FLOAT),
            4326
          ).STDistance(
            geography::Point(@latitude, @longitude, 4326)
          ) / 1000.0 AS KhoangCachKm
      ) kc

      ${where}
        AND kc.KhoangCachKm <= @radiusKm

      ORDER BY kc.KhoangCachKm ASC;
    `);

    const total = result.recordset.length
      ? Number(result.recordset[0].TongSo)
      : 0;

    const data = result.recordset.map(({ TongSo, ...station }) => station);

    return res.json({
      success: true,
      message: "Tìm trạm gần vị trí thành công!",
      location: {
        latitude,
        longitude,
        radiusKm,
      },
      total,
      truncated: total > data.length,
      data,
    });
  } catch (error) {
    console.error("getNearbyStations:", error);

    return res.status(500).json({
      success: false,
      message: "Lỗi khi tìm trạm gần vị trí.",
    });
  }
};

// ======================================================
// GET /api/tramsac/categories
// ======================================================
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

// ======================================================
// GET /api/tramsac/:id
// Chi tiết một trạm: thông tin chung + trụ sạc, cổng, cột bơm, giá, dịch vụ, ảnh.
// Vẫn giữ hai trường cũ `hinhAnh` và `dichVuTienIch` để không làm hỏng code cũ.
// ======================================================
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
    const detail = await loadStationDetail(pool, id);

    return res.json({
      success: true,
      data: {
        ...station,
        ...detail,
        hinhAnh: detail.Anh,
        dichVuTienIch: detail.DichVu,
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

// Xóa cache bản đồ (admin gọi sau khi duyệt hoặc sửa trạm)
exports.clearMapCache = () => {
  mapPointsCache = null;
};