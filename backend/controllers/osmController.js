const { sql, poolPromise } = require("../config/db");
const crypto = require("crypto");

// ======================================================
// 1. CẤU HÌNH OPENSTREETMAP
// ======================================================

const OVERPASS_SERVERS = [
  "https://overpass-api.de/api/interpreter",
];


// Đổi số này khi thay đổi cách đọc/ghi dữ liệu từ tag OSM.
// Nó nằm trong hash, nên các trạm đã nhập sẽ được cập nhật lại đúng một lần.
const MAPPING_VERSION = "2";

// Các vùng đồng bộ. Gọi API với ?region=caolanh để thử nhanh, mặc định là cả nước.
const REGIONS = {
  caolanh: {
    label: "Cao Lãnh (thử nghiệm)",
    bounds: { south: 10.35, west: 105.55, north: 10.55, east: 105.75 },
    tileSize: 0.25,
  },
  vietnam: {
    label: "Việt Nam",
    bounds: { south: 8.0, west: 102.0, north: 23.5, east: 110.0 },
    tileSize: 1.0,
  },
};

const DEFAULT_REGION = "vietnam";

const REQUEST_DELAY_MS = 5000;
const MAX_RETRIES = 6;

let isSyncing = false;

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

// ======================================================
// 2. CHIA KHU VỰC ĐỒNG BỘ THÀNH CÁC Ô
// ======================================================

const round4 = (value) => Math.round(value * 10000) / 10000;

function createTiles(region) {
  const { south, west, north, east } = region.bounds;
  const size = region.tileSize;

  const rows = Math.ceil((north - south) / size - 1e-9);
  const cols = Math.ceil((east - west) / size - 1e-9);

  const tiles = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const tileSouth = south + r * size;
      const tileWest = west + c * size;

      tiles.push({
        south: round4(tileSouth),
        west: round4(tileWest),
        north: round4(Math.min(tileSouth + size, north)),
        east: round4(Math.min(tileWest + size, east)),
      });
    }
  }

  return tiles;
}

// ======================================================
// 3. TẠO TRUY VẤN OVERPASS
// Lọc theo ranh giới Việt Nam (area) để không lấy nhầm trạm của
// Lào, Campuchia, Trung Quốc nằm trong cùng khung tọa độ.
// ======================================================

function buildOverpassQuery(tile) {
  const { south, west, north, east } = tile;
  const bbox = `(${south},${west},${north},${east})`;

  return `
    [out:json][timeout:90];

    area["ISO3166-1"="VN"][admin_level=2]->.vn;

    (
      nwr["amenity"="charging_station"](area.vn)${bbox};
      nwr["amenity"="fuel"](area.vn)${bbox};
    );

    out center tags;
  `;
}

// ======================================================
// 4. LẤY DỮ LIỆU TỪ OVERPASS
// ======================================================

async function fetchOverpass(query) {
  const errors = [];
  const contact = process.env.OSM_CONTACT || "contact-not-configured";

  const shorten = (text) =>
    String(text)
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 200);

  for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    for (const server of OVERPASS_SERVERS) {
      try {
        console.log(
          `Đang truy vấn Overpass: ${server} | Lần ${attempt}`
        );

        const response = await fetch(server, {
          method: "POST",

          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
            "User-Agent": `EVConnect/1.0 (student project; ${contact})`,
          },

          body: new URLSearchParams({ data: query }),

          signal: AbortSignal.timeout(120000),
        });

        const text = await response.text();

        if (!response.ok) {
          // 429 = bị giới hạn tốc độ, cần chờ lâu hơn
          if (response.status === 429) {
            await sleep(20000);
          }

          throw new Error(`HTTP ${response.status}: ${shorten(text)}`);
        }

        let result;

        try {
          result = JSON.parse(text);
        } catch {
          throw new Error(`Không phải JSON: ${shorten(text)}`);
        }

        if (!Array.isArray(result.elements)) {
          throw new Error("Dữ liệu Overpass trả về không hợp lệ.");
        }

        return result.elements;
      } catch (error) {
        const message = `${server}: ${error.message}`;

        console.error(message);

        errors.push(message);
      }
    }

        if (attempt < MAX_RETRIES) {
      await sleep(attempt * 20000);
    }
  }

  throw new Error(errors.join(" | "));
}

// ======================================================
// 5. XỬ LÝ TỌA ĐỘ, LOẠI TRẠM, TÊN, ĐỊA CHỈ
// ======================================================

function getCoordinates(element) {
  const latitude = element.lat ?? element.center?.lat;
  const longitude = element.lon ?? element.center?.lon;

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

  return { latitude, longitude };
}

function getStationCategory(tags) {
  if (tags.amenity === "charging_station") return "TRAM_SAC";
  if (tags.amenity === "fuel") return "TRAM_NHIEN_LIEU";

  return null;
}

function cleanText(value, maxLength = 120) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function getStationName(tags, element) {
  for (const key of ["name", "name:vi", "brand", "operator"]) {
    const value = cleanText(tags[key], 200);

    if (value) return value;
  }

  const prefix =
    tags.amenity === "charging_station" ? "Trạm sạc" : "Trạm nhiên liệu";

  return `${prefix} OSM #${element.id}`;
}

function getStationAddress(tags) {
  const full = cleanText(tags["addr:full"], 500);

  if (full) return full;

  const parts = [];

  const houseNumber = cleanText(tags["addr:housenumber"], 30);
  const street = cleanText(tags["addr:street"], 150);

  if (houseNumber) parts.push(houseNumber);
  if (street) parts.push(street);

  const ward =
    tags["addr:suburb"] || tags["addr:quarter"] || tags["addr:ward"];

  const district = tags["addr:district"] || tags["addr:city_district"];

  const city =
    tags["addr:city"] || tags["addr:province"] || tags["addr:state"];

  if (ward) parts.push(cleanText(ward, 100));
  if (district) parts.push(cleanText(district, 100));
  if (city) parts.push(cleanText(city, 100));

  return parts.length > 0
    ? parts.join(", ")
    : "Chưa có địa chỉ chi tiết từ OpenStreetMap";
}

function getAddressPart(tags, keys) {
  for (const key of keys) {
    const value = cleanText(tags[key], 100);

    if (value) return value;
  }

  return null;
}

// ======================================================
// 6. ĐỌC SỐ ĐIỆN THOẠI, GIỜ MỞ CỬA, MÔ TẢ TỪ TAG OSM
// Chỉ đọc những dạng đơn giản, chắc chắn đúng.
// Dạng phức tạp thì để trống, không đoán.
// ======================================================

function getPhone(tags) {
  const raw = tags.phone || tags["contact:phone"];

  if (!raw) return null;

  const first = String(raw).split(";")[0].trim();
  const cleaned = first.replace(/[^0-9+\s().-]/g, "").trim();

  return cleaned.length >= 6 && cleaned.length <= 20 ? cleaned : null;
}

function parseOpeningHours(value) {
  const none = { open24: false, open: null, close: null };

  if (!value) return none;

  const text = String(value).trim();

  if (/^24\/7$/i.test(text)) {
    return { open24: true, open: null, close: null };
  }

  // Chỉ nhận: "06:00-22:00" hoặc "Mo-Su 06:00-22:00"
  const match = text.match(
    /^(?:Mo-Su\s+)?(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})$/i
  );

  if (!match) return none;

  const toTime = (hourText, minuteText) => {
    const hour = Number(hourText);
    const minute = Number(minuteText);

    if (minute > 59 || hour > 24 || (hour === 24 && minute > 0)) {
      return null;
    }

    const normalizedHour = hour === 24 ? 0 : hour;

    return `${String(normalizedHour).padStart(2, "0")}:${String(
      minute
    ).padStart(2, "0")}`;
  };

  const open = toTime(match[1], match[2]);
  const close = toTime(match[3], match[4]);

  if (!open || !close) return none;

  return { open24: false, open, close };
}

const SOCKET_LABELS = {
  "socket:type2": "Type 2",
  "socket:type2_combo": "CCS2",
  "socket:chademo": "CHAdeMO",
  "socket:type1": "Type 1",
  "socket:type1_combo": "CCS1",
  "socket:gb_t": "GB/T",
  "socket:tesla_supercharger": "Tesla Supercharger",
  "socket:schuko": "Schuko",
};

const FUEL_LABELS = {
  "fuel:octane_95": "RON 95",
  "fuel:octane_92": "RON 92",
  "fuel:e5": "E5",
  "fuel:e10": "E10",
  "fuel:diesel": "Diesel",
  "fuel:lpg": "LPG",
  "fuel:cng": "CNG",
};

// Mô tả bằng chữ, ghi rõ là theo OSM và chưa xác minh.
// Không tạo trụ sạc / cột bơm giả vì OSM không có đủ dữ liệu để biết chính xác.
function describeOSM(tags) {
  const parts = [
    "Dữ liệu được nhập từ OpenStreetMap. Thông tin chưa được xác minh.",
  ];

  const operator = cleanText(tags.operator, 100);
  const brand = cleanText(tags.brand, 100);
  const network = cleanText(tags.network, 100);

  if (operator) parts.push(`Đơn vị vận hành: ${operator}.`);
  if (brand && brand !== operator) parts.push(`Thương hiệu: ${brand}.`);
  if (network && network !== operator && network !== brand) {
    parts.push(`Mạng lưới: ${network}.`);
  }

  if (tags.amenity === "charging_station") {
    const capacity = Number(tags.capacity);

    if (Number.isInteger(capacity) && capacity > 0 && capacity < 1000) {
      parts.push(`Số điểm sạc theo OSM: ${capacity}.`);
    }

    const sockets = [];

    for (const [key, label] of Object.entries(SOCKET_LABELS)) {
      const raw = tags[key];

      if (!raw || raw === "no") continue;

      const count = Number(raw);
      let text = label;

      if (Number.isInteger(count) && count > 1) text += ` ×${count}`;

      const output = String(tags[`${key}:output`] || "").trim();

      if (/^\d+(\.\d+)?\s?kW$/i.test(output)) text += ` (${output})`;

      sockets.push(text);
    }

    if (sockets.length > 0) {
      parts.push(`Đầu sạc theo OSM: ${sockets.join(", ")}.`);
    }
  }

  if (tags.amenity === "fuel") {
    const fuels = Object.entries(FUEL_LABELS)
      .filter(([key]) => tags[key] === "yes")
      .map(([, label]) => label);

    if (fuels.length > 0) {
      parts.push(`Nhiên liệu theo OSM: ${fuels.join(", ")}.`);
    }
  }

  return parts.join(" ");
}

// ======================================================
// 7. DỮ LIỆU GỐC VÀ HASH
// ======================================================

function getRawData(element) {
  return JSON.stringify({
    type: element.type,
    id: element.id,
    lat: element.lat ?? element.center?.lat ?? null,
    lon: element.lon ?? element.center?.lon ?? null,
    tags: element.tags || {},
  });
}

function getHash(rawData) {
  return crypto
    .createHash("sha256")
    .update(`${MAPPING_VERSION}|${rawData}`)
    .digest("hex");
}

function getOSMUrl(element) {
  return `https://www.openstreetmap.org/${element.type}/${element.id}`;
}

// Gom mọi giá trị sẽ ghi vào bảng Tram
function buildStationValues(element, coordinates) {
  const tags = element.tags || {};
  const hours = parseOpeningHours(tags.opening_hours);

  return {
    name: getStationName(tags, element),
    address: getStationAddress(tags),
    province: getAddressPart(tags, [
      "addr:province",
      "addr:city",
      "addr:state",
    ]),
    district: getAddressPart(tags, ["addr:district", "addr:city_district"]),
    ward: getAddressPart(tags, [
      "addr:suburb",
      "addr:quarter",
      "addr:ward",
    ]),
    latitude: coordinates.latitude,
    longitude: coordinates.longitude,
    phone: getPhone(tags),
    openTime: hours.open,
    closeTime: hours.close,
    open24: hours.open24,
    description: describeOSM(tags),
  };
}

function addStationInputs(request, values) {
  return request
    .input("name", sql.NVarChar(200), values.name)
    .input("address", sql.NVarChar(500), values.address)
    .input("province", sql.NVarChar(100), values.province)
    .input("district", sql.NVarChar(100), values.district)
    .input("ward", sql.NVarChar(100), values.ward)
    .input("latitude", sql.Decimal(10, 7), values.latitude)
    .input("longitude", sql.Decimal(10, 7), values.longitude)
    .input("phone", sql.VarChar(20), values.phone)
    .input("openTime", sql.VarChar(8), values.openTime)
    .input("closeTime", sql.VarChar(8), values.closeTime)
    .input("open24", sql.Bit, values.open24)
    .input("description", sql.NVarChar(sql.MAX), values.description);
}

// ======================================================
// 8. LƯU MỘT ĐỐI TƯỢNG OSM VÀO SQL SERVER
// Trả về: INSERTED | UPDATED | UNCHANGED | SKIPPED
// ======================================================

async function saveOSMElement({
  pool,
  sourceId,
  syncId,
  categoryIds,
  links,
  element,
}) {
  const tags = element.tags || {};

  const categoryCode = getStationCategory(tags);
  const coordinates = getCoordinates(element);

  if (!categoryCode || !coordinates) {
    return "SKIPPED";
  }

  const categoryId = categoryIds[categoryCode];

  if (!categoryId) {
    throw new Error(`Không tìm thấy loại trạm ${categoryCode}.`);
  }

  const externalType = element.type;
  const externalId = String(element.id);
  const key = `${externalType}/${externalId}`;

  const rawData = getRawData(element);
  const hash = getHash(rawData);

  const existing = links.get(key);

  // Dữ liệu OSM không đổi so với lần trước: bỏ qua, không ghi gì vào database.
  if (existing && existing.hash === hash) {
    return "UNCHANGED";
  }

  const values = buildStationValues(element, coordinates);

  const transaction = new sql.Transaction(pool);

  await transaction.begin();

  try {
    // ---------- Đối tượng OSM đã có trong hệ thống ----------
    if (existing) {
      await new sql.Request(transaction)
        .input("linkId", sql.BigInt, existing.linkId)
        .input("syncId", sql.BigInt, syncId)
        .input("rawData", sql.NVarChar(sql.MAX), rawData)
        .input("hash", sql.VarChar(128), hash)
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

      // Chỉ cập nhật thông tin trạm khi trạm vẫn là bản nhập tự động chưa ai duyệt.
      // Trạm đã được quản trị viên hoặc doanh nghiệp quản lý thì không bị ghi đè.
      await addStationInputs(
        new sql.Request(transaction).input(
          "stationId",
          sql.BigInt,
          existing.stationId
        ),
        values
      ).query(`
          UPDATE dbo.Tram
          SET
            Ten = @name,
            DiaChi = @address,
            TinhThanh = @province,
            QuanHuyen = @district,
            PhuongXa = @ward,
            ViDo = @latitude,
            KinhDo = @longitude,
            SoDienThoai = @phone,
            GioMoCua = @openTime,
            GioDongCua = @closeTime,
            MoCua24Gio = @open24,
            MoTa = @description,
            NgayCapNhat = SYSDATETIME()
          WHERE MaTram = @stationId
            AND DaXoa = 0
            AND TrangThai = 'CHO_DUYET'
            AND NguonTao = 'NGUON_BEN_NGOAI';
        `);

      await transaction.commit();

      existing.hash = hash;

      return "UPDATED";
    }

    // ---------- Đối tượng OSM mới: tạo trạm ----------
    const insertStation = await addStationInputs(
      new sql.Request(transaction).input("categoryId", sql.Int, categoryId),
      values
    ).query(`
        INSERT INTO dbo.Tram (
          MaLoaiTram,
          Ten,
          DiaChi,
          TinhThanh,
          QuanHuyen,
          PhuongXa,
          ViDo,
          KinhDo,
          GioMoCua,
          GioDongCua,
          MoCua24Gio,
          SoDienThoai,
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
          @openTime,
          @closeTime,
          @open24,
          @phone,
          @description,
          'CHO_DUYET',
          'NGUON_BEN_NGOAI'
        );
      `);

    const stationId = insertStation.recordset[0].MaTram;

    const insertLink = await new sql.Request(transaction)
      .input("stationId", sql.BigInt, stationId)
      .input("sourceId", sql.Int, sourceId)
      .input("externalType", sql.VarChar(30), externalType)
      .input("externalId", sql.NVarChar(150), externalId)
      .input("osmUrl", sql.NVarChar(600), getOSMUrl(element))
      .input("syncId", sql.BigInt, syncId)
      .input("rawData", sql.NVarChar(sql.MAX), rawData)
      .input("hash", sql.VarChar(128), hash)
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
        OUTPUT INSERTED.MaTramNguon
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

    links.set(key, {
      linkId: insertLink.recordset[0].MaTramNguon,
      stationId,
      hash,
    });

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
// 9. CẬP NHẬT TIẾN ĐỘ ĐỒNG BỘ
// ======================================================

async function updateSyncProgress(pool, syncId, values) {
  await pool.request()
    .input("syncId", sql.BigInt, syncId)
    .input("status", sql.VarChar(20), values.status)
    .input("area", sql.NVarChar(200), values.area)
    .input("read", sql.Int, values.read)
    .input("inserted", sql.Int, values.inserted)
    .input("updated", sql.Int, values.updated)
    .input("errors", sql.Int, values.errors)
    .input("errorInfo", sql.NVarChar(sql.MAX), values.errorInfo || null)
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
// 10. CHẠY TIẾN TRÌNH ĐỒNG BỘ
// ======================================================

async function runRegionSync(syncId, regionKey) {
  const region = REGIONS[regionKey];
  const pool = await poolPromise;

  let read = 0;
  let inserted = 0;
  let updated = 0;
  let unchanged = 0;
  let errors = 0;

  const errorMessages = [];
  const tiles = createTiles(region);

  // Một đối tượng OSM có thể xuất hiện ở 2 ô liền kề, chỉ xử lý một lần.
  const processed = new Set();

  try {
    // Lấy nguồn OSM.
    const sourceResult = await pool.request().query(`
      SELECT TOP 1 MaNguon
      FROM dbo.NguonDuLieu
      WHERE MaNguonCode = 'OSM'
        AND DangHoatDong = 1;
    `);

    if (sourceResult.recordset.length === 0) {
      throw new Error("Không tìm thấy nguồn OSM trong database.");
    }

    const sourceId = sourceResult.recordset[0].MaNguon;

    // Lấy danh mục loại trạm.
    const categoryResult = await pool.request().query(`
      SELECT MaLoaiTram, TenLoai
      FROM dbo.LoaiTram
      WHERE TenLoai IN (N'TRAM_SAC', N'TRAM_NHIEN_LIEU')
        AND DangHoatDong = 1;
    `);

    const categoryIds = {};

    for (const item of categoryResult.recordset) {
      categoryIds[item.TenLoai] = item.MaLoaiTram;
    }

    if (!categoryIds.TRAM_SAC || !categoryIds.TRAM_NHIEN_LIEU) {
      throw new Error(
        "Database thiếu loại trạm sạc hoặc trạm nhiên liệu."
      );
    }

    // Nạp sẵn các đối tượng OSM đã nhập vào bộ nhớ để khỏi truy vấn từng trạm.
    const linkResult = await pool.request()
      .input("sourceId", sql.Int, sourceId)
      .query(`
        SELECT
          LoaiDoiTuongNgoai,
          MaDoiTuongNgoai,
          MaTramNguon,
          MaTram,
          HashDuLieu
        FROM dbo.Tram_NguonDuLieu
        WHERE MaNguon = @sourceId;
      `);

    const links = new Map();

    for (const row of linkResult.recordset) {
      links.set(`${row.LoaiDoiTuongNgoai}/${row.MaDoiTuongNgoai}`, {
        linkId: row.MaTramNguon,
        stationId: row.MaTram,
        hash: row.HashDuLieu,
      });
    }

    await pool.request()
      .input("syncId", sql.BigInt, syncId)
      .input("sourceId", sql.Int, sourceId)
      .query(`
        UPDATE dbo.DotDongBoDuLieu
        SET MaNguon = @sourceId
        WHERE MaDotDongBo = @syncId;
      `);

    console.log(
      `Bắt đầu đồng bộ OSM: ${region.label}. Tổng số ô: ${tiles.length}. Đã có sẵn ${links.size} đối tượng.`
    );

    for (let index = 0; index < tiles.length; index++) {
      const tile = tiles[index];

      const areaName = `${region.label} | Ô ${index + 1}/${tiles.length}`;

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
        const elements = await fetchOverpass(buildOverpassQuery(tile));

        console.log(`Overpass trả về ${elements.length} đối tượng.`);

        for (const element of elements) {
          const key = `${element.type}/${element.id}`;

          if (processed.has(key)) continue;

          processed.add(key);
          read++;

          try {
            const result = await saveOSMElement({
              pool,
              sourceId,
              syncId,
              categoryIds,
              links,
              element,
            });

            if (result === "INSERTED") inserted++;
            if (result === "UPDATED") updated++;
            if (result === "UNCHANGED") unchanged++;
          } catch (error) {
            errors++;

            if (errorMessages.length < 100) {
              errorMessages.push(`${key}: ${error.message}`);
            }

            console.error(`Lỗi lưu ${key}:`, error.message);
          }
        }
      } catch (error) {
        errors++;

        if (errorMessages.length < 100) {
          errorMessages.push(`Ô ${index + 1}: ${error.message}`);
        }

        console.error(`Lỗi truy vấn ô ${index + 1}:`, error.message);
      }

      await updateSyncProgress(pool, syncId, {
        status: "DANG_CHAY",
        area: `${region.label} | Đã xử lý ${index + 1}/${tiles.length} ô`,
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
      area: `${region.label} | Hoàn tất`,
      read,
      inserted,
      updated,
      errors,
      errorInfo: errorMessages.slice(-20).join("\n"),
    });

    console.log("-----------------------------------");
    console.log("ĐỒNG BỘ OSM HOÀN TẤT:", region.label);
    console.log("Đã đọc:", read);
    console.log("Đã thêm:", inserted);
    console.log("Đã cập nhật:", updated);
    console.log("Không thay đổi:", unchanged);
    console.log("Lỗi:", errors);
    console.log("Trạng thái:", finalStatus);
    console.log("-----------------------------------");
  } catch (error) {
    errors++;

    console.error("Lỗi tiến trình đồng bộ:", error);

    await updateSyncProgress(pool, syncId, {
      status: "THAT_BAI",
      area: `${region.label} | Đồng bộ thất bại`,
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
// 11. API BẮT ĐẦU ĐỒNG BỘ
// POST /api/tramsac/sync/osm/vietnam?region=caolanh|vietnam
// Cần header x-sync-token trùng OSM_SYNC_TOKEN trong .env
// ======================================================

exports.startVietnamSync = async (req, res) => {
  try {
    const syncToken = process.env.OSM_SYNC_TOKEN;

    if (!syncToken || req.headers["x-sync-token"] !== syncToken) {
      return res.status(401).json({
        success: false,
        message: "Không có quyền thực hiện đồng bộ dữ liệu.",
      });
    }

    const regionKey = String(req.query.region || DEFAULT_REGION).toLowerCase();

    if (!REGIONS[regionKey]) {
      return res.status(400).json({
        success: false,
        message: `Vùng không hợp lệ. Dùng: ${Object.keys(REGIONS).join(", ")}.`,
      });
    }

    if (isSyncing) {
      return res.status(409).json({
        success: false,
        message: "Đang có một tiến trình đồng bộ OSM khác chạy.",
      });
    }

    const pool = await poolPromise;

    const source = await pool.request().query(`
      SELECT TOP 1 MaNguon
      FROM dbo.NguonDuLieu
      WHERE MaNguonCode = 'OSM'
        AND DangHoatDong = 1;
    `);

    if (source.recordset.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Database chưa có nguồn dữ liệu OSM hoạt động.",
      });
    }

    const region = REGIONS[regionKey];

    // Tạo đợt đồng bộ.
    const result = await pool.request()
      .input("sourceId", sql.Int, source.recordset[0].MaNguon)
      .input("area", sql.NVarChar(200), `${region.label} | Đang chuẩn bị`)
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
          @area
        );
      `);

    const syncId = result.recordset[0].MaDotDongBo;

    isSyncing = true;

    // Chạy nền.
    setImmediate(() => {
      runRegionSync(syncId, regionKey).catch((error) => {
        console.error("OSM background sync error:", error);

        isSyncing = false;
      });
    });

    return res.status(202).json({
      success: true,
      message: `Đã bắt đầu đồng bộ dữ liệu OSM: ${region.label}.`,
      syncId,
      region: regionKey,
      totalTiles: createTiles(region).length,
      statusUrl: `/api/tramsac/sync/osm/vietnam/${syncId}`,
    });
  } catch (error) {
    console.error("startVietnamSync:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể khởi tạo tiến trình đồng bộ OSM.",
    });
  }
};

// ======================================================
// 12. API KIỂM TRA TIẾN ĐỘ
// GET /api/tramsac/sync/osm/vietnam/:id
// ======================================================

exports.getVietnamSyncStatus = async (req, res) => {
  try {
    const syncId = Number(req.params.id);

    if (!Number.isSafeInteger(syncId) || syncId <= 0) {
      return res.status(400).json({
        success: false,
        message: "Mã đợt đồng bộ không hợp lệ.",
      });
    }

    const pool = await poolPromise;

    const result = await pool.request()
      .input("syncId", sql.BigInt, syncId)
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
        message: "Không tìm thấy đợt đồng bộ.",
      });
    }

    return res.json({
      success: true,
      data: result.recordset[0],
    });
  } catch (error) {
    console.error("getVietnamSyncStatus:", error);

    return res.status(500).json({
      success: false,
      message: "Không thể lấy tiến độ đồng bộ.",
    });
  }
};

// Chỉ dùng để kiểm thử các hàm xử lý dữ liệu
exports.__test = {
  createTiles,
  buildOverpassQuery,
  parseOpeningHours,
  getPhone,
  describeOSM,
  getStationName,
  getStationAddress,
  REGIONS,
};