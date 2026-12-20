
const { sql, poolPromise } = require("../config/db");
const crypto = require("crypto");

// ======================================================
// 1. CẤU HÌNH OPENSTREETMAP
// ======================================================

const OVERPASS_SERVERS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

// Phạm vi thử nghiệm quanh Cao Lãnh, Đồng Tháp.
// Sau khi kiểm thử thành công mới mở rộng toàn quốc.
const VIETNAM_BOUNDS = {
  south: 10.35,
  west: 105.55,
  north: 10.55,
  east: 105.75,
};

const TILE_SIZE = 1.5;

const REQUEST_DELAY_MS = 1200;
const MAX_RETRIES = 3;

let isSyncing = false;

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

// ======================================================
// 2. CHIA KHU VỰC ĐỒNG BỘ
// ======================================================

function createTiles() {
  const tiles = [];

  for (
    let south = VIETNAM_BOUNDS.south;
    south < VIETNAM_BOUNDS.north;
    south += TILE_SIZE
  ) {
    for (
      let west = VIETNAM_BOUNDS.west;
      west < VIETNAM_BOUNDS.east;
      west += TILE_SIZE
    ) {
      tiles.push({
        south,
        west,
        north: Math.min(
          south + TILE_SIZE,
          VIETNAM_BOUNDS.north
        ),
        east: Math.min(
          west + TILE_SIZE,
          VIETNAM_BOUNDS.east
        ),
      });
    }
  }

  return tiles;
}

// ======================================================
// 3. TẠO TRUY VẤN OVERPASS
// ======================================================

function buildOverpassQuery(tile) {
  const { south, west, north, east } = tile;

  return `
    [out:json][timeout:90];

    (
      nwr(${south},${west},${north},${east})
        ["amenity"~"^(charging_station|fuel)$"];
    );

    out center tags;
  `;
}

// ======================================================
// 4. LẤY DỮ LIỆU TỪ OVERPASS
// ======================================================

async function fetchOverpass(query) {
  const errors = [];

  for (
    let attempt = 1;
    attempt <= MAX_RETRIES;
    attempt++
  ) {
    for (const server of OVERPASS_SERVERS) {
      try {
        console.log(
          `Đang truy vấn Overpass: ${server} | Lần ${attempt}`
        );

        const response = await fetch(server, {
          method: "POST",

          headers: {
            "Content-Type":
              "application/x-www-form-urlencoded",

            "User-Agent":
              `EVConnect/1.0 (${process.env.OSM_CONTACT || "contact-not-configured"})`,
          },

          body: new URLSearchParams({
            data: query,
          }),

          signal: AbortSignal.timeout(110000),
        });

        if (!response.ok) {
          throw new Error(
            `Overpass HTTP ${response.status}`
          );
        }

        const result = await response.json();

        if (!Array.isArray(result.elements)) {
          throw new Error(
            "Dữ liệu Overpass trả về không hợp lệ."
          );
        }

        return result.elements;
      } catch (error) {
        const message =
          `${server}: ${error.message}`;

        console.error(message);

        errors.push(message);
      }
    }

    if (attempt < MAX_RETRIES) {
      await sleep(attempt * 3000);
    }
  }

  throw new Error(errors.join(" | "));
}

// ======================================================
// 5. XỬ LÝ TỌA ĐỘ
// ======================================================

function getCoordinates(element) {
  const latitude =
    element.lat ?? element.center?.lat;

  const longitude =
    element.lon ?? element.center?.lon;

  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return {
    latitude,
    longitude,
  };
}

// ======================================================
// 6. XÁC ĐỊNH LOẠI TRẠM
// ======================================================

function getStationCategory(tags) {
  if (tags.amenity === "charging_station") {
    return "TRAM_SAC";
  }

  if (tags.amenity === "fuel") {
    return "TRAM_NHIEN_LIEU";
  }

  return null;
}

// ======================================================
// 7. LẤY TÊN TRẠM
// ======================================================

function getStationName(tags, element) {
  if (tags.name?.trim()) {
    return tags.name.trim();
  }

  if (tags.brand?.trim()) {
    return tags.brand.trim();
  }

  if (tags.operator?.trim()) {
    return tags.operator.trim();
  }

  const prefix =
    tags.amenity === "charging_station"
      ? "Trạm sạc"
      : "Trạm nhiên liệu";

  return `${prefix} OSM #${element.id}`;
}

// ======================================================
// 8. LẤY ĐỊA CHỈ
// ======================================================

function getStationAddress(tags) {
  if (tags["addr:full"]?.trim()) {
    return tags["addr:full"].trim();
  }

  const parts = [];

  const houseNumber =
    tags["addr:housenumber"];

  const street =
    tags["addr:street"];

  if (houseNumber) parts.push(houseNumber);
  if (street) parts.push(street);

  const ward =
    tags["addr:suburb"] ||
    tags["addr:quarter"] ||
    tags["addr:ward"];

  const district =
    tags["addr:district"] ||
    tags["addr:city_district"];

  const city =
    tags["addr:city"] ||
    tags["addr:province"] ||
    tags["addr:state"];

  if (ward) parts.push(ward);
  if (district) parts.push(district);
  if (city) parts.push(city);

  return parts.length > 0
    ? parts.join(", ")
    : "Chưa có địa chỉ chi tiết từ OpenStreetMap";
}

function getAddressPart(tags, keys) {
  for (const key of keys) {
    if (tags[key]?.trim()) {
      return tags[key].trim();
    }
  }

  return null;
}

// ======================================================
// 9. DỮ LIỆU GỐC VÀ HASH
// ======================================================

function getRawData(element) {
  return JSON.stringify({
    type: element.type,
    id: element.id,

    lat:
      element.lat ??
      element.center?.lat ??
      null,

    lon:
      element.lon ??
      element.center?.lon ??
      null,

    tags: element.tags || {},
  });
}

function getHash(rawData) {
  return crypto
    .createHash("sha256")
    .update(rawData)
    .digest("hex");
}

function getOSMUrl(element) {
  return `https://www.openstreetmap.org/${element.type}/${element.id}`;
}

// ======================================================
// 10. LƯU TRẠM OSM VÀO SQL SERVER
// ======================================================

async function saveOSMElement({
  pool,
  sourceId,
  syncId,
  categoryIds,
  element,
}) {
  const tags = element.tags || {};

  const categoryCode =
    getStationCategory(tags);

  const coordinates =
    getCoordinates(element);

  if (!categoryCode || !coordinates) {
    return "SKIPPED";
  }

  const categoryId =
    categoryIds[categoryCode];

  if (!categoryId) {
    throw new Error(
      `Không tìm thấy loại trạm ${categoryCode}.`
    );
  }

  const externalType = element.type;
  const externalId = String(element.id);

  const rawData = getRawData(element);
  const hash = getHash(rawData);

  const transaction =
    new sql.Transaction(pool);

  await transaction.begin();

  try {
    // Kiểm tra đối tượng OSM đã tồn tại chưa.
    const existing = await new sql.Request(transaction)
      .input("sourceId", sql.Int, sourceId)
      .input(
        "externalType",
        sql.VarChar(30),
        externalType
      )
      .input(
        "externalId",
        sql.NVarChar(150),
        externalId
      )
      .query(`
        SELECT TOP 1
          MaTramNguon,
          MaTram
        FROM dbo.Tram_NguonDuLieu
        WHERE MaNguon = @sourceId
          AND LoaiDoiTuongNgoai = @externalType
          AND MaDoiTuongNgoai = @externalId;
      `);

    // Nếu đã tồn tại, cập nhật dữ liệu nguồn.
    // Không ghi đè thông tin trạm do doanh nghiệp quản lý.
    if (existing.recordset.length > 0) {
      const link = existing.recordset[0];

      await new sql.Request(transaction)
        .input(
          "linkId",
          sql.BigInt,
          link.MaTramNguon
        )
        .input(
          "syncId",
          sql.BigInt,
          syncId
        )
        .input(
          "rawData",
          sql.NVarChar(sql.MAX),
          rawData
        )
        .input(
          "hash",
          sql.VarChar(128),
          hash
        )
        .query(`
          UPDATE dbo.Tram_NguonDuLieu
          SET
            MaDotDongBo = @syncId,
            DuLieuGoc = @rawData,
            HashDuLieu = @hash,
            LanCuoiDongBo = SYSDATETIME(),
            TrangThaiDongBo = 'BINH_THUONG'
          WHERE MaTramNguon = @linkId;
        `);

      await transaction.commit();

      return "UPDATED";
    }

    // Tạo trạm mới.
    const name =
      getStationName(tags, element);

    const address =
      getStationAddress(tags);

    const province = getAddressPart(tags, [
      "addr:province",
      "addr:city",
      "addr:state",
    ]);

    const district = getAddressPart(tags, [
      "addr:district",
      "addr:city_district",
    ]);

    const ward = getAddressPart(tags, [
      "addr:suburb",
      "addr:quarter",
      "addr:ward",
    ]);

    const insertStation =
      await new sql.Request(transaction)
        .input(
          "categoryId",
          sql.Int,
          categoryId
        )
        .input(
          "name",
          sql.NVarChar(200),
          name
        )
        .input(
          "address",
          sql.NVarChar(500),
          address
        )
        .input(
          "province",
          sql.NVarChar(100),
          province
        )
        .input(
          "district",
          sql.NVarChar(100),
          district
        )
        .input(
          "ward",
          sql.NVarChar(100),
          ward
        )
        .input(
          "latitude",
          sql.Decimal(10, 7),
          coordinates.latitude
        )
        .input(
          "longitude",
          sql.Decimal(10, 7),
          coordinates.longitude
        )
        .input(
          "description",
          sql.NVarChar(sql.MAX),
          "Dữ liệu được nhập từ OpenStreetMap. Thông tin chưa được xác minh."
        )
        .query(`
          INSERT INTO dbo.Tram (
            MaLoaiTram,
            Ten,
            DiaChi,
            TinhThanh,
            QuanHuyen,
            PhuongXa,
            ViDo,
            KinhDo,
            MoTa,
            TrangThai,
            NguonTao
          )
          OUTPUT INSERTED.MaTram
          VALUES (
            @categoryId,
            @name,
            @address,
            @province,
            @district,
            @ward,
            @latitude,
            @longitude,
            @description,
            'CHO_DUYET',
            'NGUON_BEN_NGOAI'
          );
        `);

    const stationId =
      insertStation.recordset[0].MaTram;

    // Tạo liên kết với nguồn OSM.
    await new sql.Request(transaction)
      .input(
        "stationId",
        sql.BigInt,
        stationId
      )
      .input(
        "sourceId",
        sql.Int,
        sourceId
      )
      .input(
        "externalType",
        sql.VarChar(30),
        externalType
      )
      .input(
        "externalId",
        sql.NVarChar(150),
        externalId
      )
      .input(
        "osmUrl",
        sql.NVarChar(600),
        getOSMUrl(element)
      )
      .input(
        "syncId",
        sql.BigInt,
        syncId
      )
      .input(
        "rawData",
        sql.NVarChar(sql.MAX),
        rawData
      )
      .input(
        "hash",
        sql.VarChar(128),
        hash
      )
      .query(`
        INSERT INTO dbo.Tram_NguonDuLieu (
          MaTram,
          MaNguon,
          LoaiDoiTuongNgoai,
          MaDoiTuongNgoai,
          UrlBanGhiNgoai,
          MaDotDongBo,
          LaNguonChinh,
          DuLieuGoc,
          LanCuoiDongBo,
          HashDuLieu,
          TrangThaiDongBo
        )
        VALUES (
          @stationId,
          @sourceId,
          @externalType,
          @externalId,
          @osmUrl,
          @syncId,
          1,
          @rawData,
          SYSDATETIME(),
          @hash,
          'BINH_THUONG'
        );
      `);

    await transaction.commit();

    return "INSERTED";
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (_) {
      // Giao dịch có thể đã được rollback.
    }

    throw error;
  }
}

// ======================================================
// 11. CẬP NHẬT TIẾN ĐỘ ĐỒNG BỘ
// ======================================================

async function updateSyncProgress(
  pool,
  syncId,
  values
) {
  await pool.request()
    .input(
      "syncId",
      sql.BigInt,
      syncId
    )
    .input(
      "status",
      sql.VarChar(20),
      values.status
    )
    .input(
      "area",
      sql.NVarChar(200),
      values.area
    )
    .input(
      "read",
      sql.Int,
      values.read
    )
    .input(
      "inserted",
      sql.Int,
      values.inserted
    )
    .input(
      "updated",
      sql.Int,
      values.updated
    )
    .input(
      "errors",
      sql.Int,
      values.errors
    )
    .input(
      "errorInfo",
      sql.NVarChar(sql.MAX),
      values.errorInfo || null
    )
    .query(`
      UPDATE dbo.DotDongBoDuLieu
      SET
        TrangThai = @status,
        KhuVuc = @area,
        SoBanGhiDoc = @read,
        SoBanGhiThem = @inserted,
        SoBanGhiCapNhat = @updated,
        SoBanGhiLoi = @errors,
        ThongTinLoi = @errorInfo,

        KetThucLuc =
          CASE
            WHEN @status IN (
              'HOAN_TAT',
              'THAT_BAI',
              'HOAN_TAT_MOT_PHAN'
            )
            THEN SYSDATETIME()
            ELSE NULL
          END

      WHERE MaDotDongBo = @syncId;
    `);
}

// ======================================================
// 12. CHẠY TIẾN TRÌNH ĐỒNG BỘ
// ======================================================

async function runVietnamSync(syncId) {
  const pool = await poolPromise;

  let read = 0;
  let inserted = 0;
  let updated = 0;
  let errors = 0;

  const errorMessages = [];
  const tiles = createTiles();

  try {
    // Lấy nguồn OSM.
    const sourceResult =
      await pool.request().query(`
        SELECT TOP 1 MaNguon
        FROM dbo.NguonDuLieu
        WHERE MaNguonCode = 'OSM'
          AND DangHoatDong = 1;
      `);

    if (sourceResult.recordset.length === 0) {
      throw new Error(
        "Không tìm thấy nguồn OSM trong database."
      );
    }

    const sourceId =
      sourceResult.recordset[0].MaNguon;

    // Lấy danh mục loại trạm.
    const categoryResult =
      await pool.request().query(`
        SELECT
          MaLoaiTram,
          TenLoai
        FROM dbo.LoaiTram
        WHERE TenLoai IN (
          N'TRAM_SAC',
          N'TRAM_NHIEN_LIEU'
        )
          AND DangHoatDong = 1;
      `);

    const categoryIds = {};

    for (const item of categoryResult.recordset) {
      categoryIds[item.TenLoai] =
        item.MaLoaiTram;
    }

    if (
      !categoryIds.TRAM_SAC ||
      !categoryIds.TRAM_NHIEN_LIEU
    ) {
      throw new Error(
        "Database thiếu loại trạm sạc hoặc trạm nhiên liệu."
      );
    }

    // Cập nhật nguồn cho đợt đồng bộ.
    await pool.request()
      .input(
        "syncId",
        sql.BigInt,
        syncId
      )
      .input(
        "sourceId",
        sql.Int,
        sourceId
      )
      .query(`
        UPDATE dbo.DotDongBoDuLieu
        SET MaNguon = @sourceId
        WHERE MaDotDongBo = @syncId;
      `);

    console.log(
      `Bắt đầu đồng bộ OSM thử nghiệm. Tổng số ô: ${tiles.length}`
    );

    // Duyệt từng ô.
    for (
      let index = 0;
      index < tiles.length;
      index++
    ) {
      const tile = tiles[index];

      const areaName =
        `Cao Lãnh | Ô ${index + 1}/${tiles.length}`;

      console.log(`Đang xử lý ${areaName}`);

      await updateSyncProgress(pool, syncId, {
        status: "DANG_CHAY",
        area: areaName,
        read,
        inserted,
        updated,
        errors,
        errorInfo: errorMessages.slice(-20).join("\n"),
      });

      try {
        const query =
          buildOverpassQuery(tile);

        const elements =
          await fetchOverpass(query);

        console.log(
          `Overpass trả về ${elements.length} đối tượng.`
        );

        for (const element of elements) {
          read++;

          try {
            const result =
              await saveOSMElement({
                pool,
                sourceId,
                syncId,
                categoryIds,
                element,
              });

            if (result === "INSERTED") {
              inserted++;
            }

            if (result === "UPDATED") {
              updated++;
            }
          } catch (error) {
            errors++;

            if (errorMessages.length < 100) {
              errorMessages.push(
                `${element.type}/${element.id}: ${error.message}`
              );
            }

            console.error(
              `Lỗi lưu ${element.type}/${element.id}:`,
              error.message
            );
          }
        }
      } catch (error) {
        errors++;

        if (errorMessages.length < 100) {
          errorMessages.push(
            `Ô ${index + 1}: ${error.message}`
          );
        }

        console.error(
          `Lỗi truy vấn ô ${index + 1}:`,
          error.message
        );
      }

      await updateSyncProgress(pool, syncId, {
        status: "DANG_CHAY",
        area: `Cao Lãnh | Đã xử lý ${index + 1}/${tiles.length} ô`,
        read,
        inserted,
        updated,
        errors,
        errorInfo: errorMessages.slice(-20).join("\n"),
      });

      if (index < tiles.length - 1) {
        await sleep(REQUEST_DELAY_MS);
      }
    }

    const finalStatus =
      errors === 0
        ? "HOAN_TAT"
        : read > 0
          ? "HOAN_TAT_MOT_PHAN"
          : "THAT_BAI";

    await updateSyncProgress(pool, syncId, {
      status: finalStatus,
      area: "Cao Lãnh | Hoàn tất",
      read,
      inserted,
      updated,
      errors,
      errorInfo: errorMessages.slice(-20).join("\n"),
    });

    console.log("-----------------------------------");
    console.log("ĐỒNG BỘ OSM HOÀN TẤT");
    console.log("Đã đọc:", read);
    console.log("Đã thêm:", inserted);
    console.log("Đã cập nhật:", updated);
    console.log("Lỗi:", errors);
    console.log("Trạng thái:", finalStatus);
    console.log("-----------------------------------");
  } catch (error) {
    errors++;

    console.error(
      "Lỗi tiến trình đồng bộ:",
      error
    );

    await updateSyncProgress(pool, syncId, {
      status: "THAT_BAI",
      area: "Cao Lãnh | Đồng bộ thất bại",
      read,
      inserted,
      updated,
      errors,
      errorInfo: error.message,
    });
  } finally {
    isSyncing = false;
  }
}

// ======================================================
// 13. API BẮT ĐẦU ĐỒNG BỘ
// POST /api/tramsac/sync/osm/vietnam
// ======================================================

exports.startVietnamSync = async (req, res) => {
  try {
    const syncToken =
      process.env.OSM_SYNC_TOKEN;

    if (
      !syncToken ||
      req.headers["x-sync-token"] !== syncToken
    ) {
      return res.status(401).json({
        success: false,
        message:
          "Không có quyền thực hiện đồng bộ dữ liệu.",
      });
    }

    if (isSyncing) {
      return res.status(409).json({
        success: false,
        message:
          "Đang có một tiến trình đồng bộ OSM khác chạy.",
      });
    }

    const pool = await poolPromise;

    // Kiểm tra nguồn OSM.
    const source =
      await pool.request().query(`
        SELECT TOP 1 MaNguon
        FROM dbo.NguonDuLieu
        WHERE MaNguonCode = 'OSM'
          AND DangHoatDong = 1;
      `);

    if (source.recordset.length === 0) {
      return res.status(400).json({
        success: false,
        message:
          "Database chưa có nguồn dữ liệu OSM hoạt động.",
      });
    }

    // Tạo đợt đồng bộ.
    const result = await pool.request()
      .input(
        "sourceId",
        sql.Int,
        source.recordset[0].MaNguon
      )
      .query(`
        INSERT INTO dbo.DotDongBoDuLieu (
          MaNguon,
          TrangThai,
          KhuVuc
        )
        OUTPUT INSERTED.MaDotDongBo
        VALUES (
          @sourceId,
          'DANG_CHAY',
          N'Cao Lãnh | Đang chuẩn bị'
        );
      `);

    const syncId =
      result.recordset[0].MaDotDongBo;

    isSyncing = true;

    // Chạy nền.
    setImmediate(() => {
      runVietnamSync(syncId).catch((error) => {
        console.error(
          "OSM background sync error:",
          error
        );

        isSyncing = false;
      });
    });

    return res.status(202).json({
      success: true,
      message:
        "Đã bắt đầu đồng bộ dữ liệu OSM thử nghiệm quanh Cao Lãnh.",
      syncId,
      totalTiles: createTiles().length,
      statusUrl:
        `/api/tramsac/sync/osm/vietnam/${syncId}`,
    });
  } catch (error) {
    console.error(
      "startVietnamSync:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Không thể khởi tạo tiến trình đồng bộ OSM.",
    });
  }
};

// ======================================================
// 14. API KIỂM TRA TIẾN ĐỘ
// GET /api/tramsac/sync/osm/vietnam/:id
// ======================================================

exports.getVietnamSyncStatus = async (req, res) => {
  try {
    const syncId =
      Number(req.params.id);

    if (
      !Number.isSafeInteger(syncId) ||
      syncId <= 0
    ) {
      return res.status(400).json({
        success: false,
        message:
          "Mã đợt đồng bộ không hợp lệ.",
      });
    }

    const pool = await poolPromise;

    const result = await pool.request()
      .input(
        "syncId",
        sql.BigInt,
        syncId
      )
      .query(`
        SELECT
          MaDotDongBo,
          TrangThai,
          KhuVuc,
          BatDauLuc,
          KetThucLuc,
          SoBanGhiDoc,
          SoBanGhiThem,
          SoBanGhiCapNhat,
          SoBanGhiLoi,
          ThongTinLoi
        FROM dbo.DotDongBoDuLieu
        WHERE MaDotDongBo = @syncId;
      `);

    if (result.recordset.length === 0) {
      return res.status(404).json({
        success: false,
        message:
          "Không tìm thấy đợt đồng bộ.",
      });
    }

    return res.json({
      success: true,
      data: result.recordset[0],
    });
  } catch (error) {
    console.error(
      "getVietnamSyncStatus:",
      error
    );

    return res.status(500).json({
      success: false,
      message:
        "Không thể lấy tiến độ đồng bộ.",
    });
  }
};
