import React, { useEffect, useMemo, useState } from "react";
import {
    getStationDetail,
    resolveImageUrl
} from "../../services/stationDetail";
import "../styles/StationDetailModal.css";

const NA = "Chưa cập nhật";

const PORT_STATUS = {
    SAN_SANG: "Sẵn sàng",
    DANG_SU_DUNG: "Đang sử dụng",
    NGUNG_HOAT_DONG: "Ngừng hoạt động"
};

// "06:30" -> số phút trong ngày
const toMinutes = (time) => {
    if (!time) return null;

    const [hour, minute] = String(time).split(":").map(Number);

    return Number.isFinite(hour) && Number.isFinite(minute)
        ? hour * 60 + minute
        : null;
};

// Trạng thái mở cửa tại thời điểm hiện tại
function getOpenStatus(info) {
    if (info.TrangThai === "DONG_CUA") {
        return { text: "Đã đóng cửa", tone: "closed" };
    }

    if (info.TrangThai === "BAO_TRI") {
        return { text: "Đang bảo trì", tone: "closed" };
    }

    if (info.MoCua24Gio) {
        return { text: "Mở cửa 24/7", tone: "open" };
    }

    const open = toMinutes(info.GioMoCua);
    const close = toMinutes(info.GioDongCua);

    if (open == null || close == null) {
        return null;
    }

    if (open === close) {
        return { text: "Mở cửa 24/7", tone: "open" };
    }

    const now = new Date();
    const current = now.getHours() * 60 + now.getMinutes();

    // Giờ đóng nhỏ hơn giờ mở nghĩa là qua đêm (ví dụ 18:00 - 02:00)
    const isOpen =
        open < close
            ? current >= open && current < close
            : current >= open || current < close;

    return isOpen
        ? { text: "Đang mở cửa", tone: "open" }
        : { text: "Đã đóng cửa", tone: "closed" };
}

function getHoursText(info) {
    if (info.MoCua24Gio) return "Cả ngày (24/7)";

    if (info.GioMoCua && info.GioDongCua) {
        return `${info.GioMoCua} – ${info.GioDongCua}`;
    }

    return NA;
}

const formatPrice = (price) =>
    price
        ? `${Number(price.DonGia).toLocaleString("vi-VN")}đ/${price.DonVi}`
        : NA;

const getTypeLabel = (type) => {
    if (type === "TRAM_SAC") return "⚡ Trạm sạc xe điện";
    if (type === "TRAM_HON_HOP") return "⚡⛽ Trạm hỗn hợp";
    return "⛽ Trạm nhiên liệu";
};

function Section({ title, children }) {
    return (
        <section className="sdm-section">
            <h3>{title}</h3>
            {children}
        </section>
    );
}

function InfoRow({ label, children }) {
    return (
        <div className="sdm-row">
            <span>{label}</span>
            <strong>{children}</strong>
        </div>
    );
}

function StationDetailModal({
    station,
    onClose,
    onDirections,
    googleMapsUrl
}) {
    const [detail, setDetail] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [imageIndex, setImageIndex] = useState(0);
    const [brokenImages, setBrokenImages] = useState({});

    // Tải chi tiết khi mở
    useEffect(() => {
        const controller = new AbortController();

        setDetail(null);
        setError("");
        setLoading(true);
        setImageIndex(0);
        setBrokenImages({});

        getStationDetail(station.MaTram, controller.signal)
            .then(setDetail)
            .catch((err) => {
                if (err.name !== "AbortError") {
                    setError(err.message);
                }
            })
            .finally(() => {
                if (!controller.signal.aborted) {
                    setLoading(false);
                }
            });

        return () => controller.abort();
    }, [station.MaTram]);

    // Esc để đóng, khóa cuộn trang phía sau
    useEffect(() => {
        const handleKey = (event) => {
            if (event.key === "Escape") onClose();
        };

        document.addEventListener("keydown", handleKey);

        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = "hidden";

        return () => {
            document.removeEventListener("keydown", handleKey);
            document.body.style.overflow = previousOverflow;
        };
    }, [onClose]);

    // Thông tin từ danh sách, được bổ sung / ghi đè bằng chi tiết khi đã tải xong
    const info = useMemo(
        () => ({ ...station, ...(detail || {}) }),
        [station, detail]
    );

    const hasCharging =
        info.HoTroSac !== undefined
            ? !!info.HoTroSac
            : ["TRAM_SAC", "TRAM_HON_HOP"].includes(info.TenLoai);

    const hasFuel =
        info.HoTroNhienLieu !== undefined
            ? !!info.HoTroNhienLieu
            : ["TRAM_NHIEN_LIEU", "TRAM_HON_HOP"].includes(info.TenLoai);

    const openStatus = getOpenStatus(info);
    const prices = detail?.MucGia || [];

    // Ảnh: ưu tiên bảng AnhTram, nếu không có thì dùng ảnh đại diện từ danh sách
    const images = useMemo(() => {
        const list = (detail?.Anh || [])
            .map((image) => resolveImageUrl(image.DuongDan))
            .filter(Boolean);

        if (list.length === 0 && station.AnhDaiDien) {
            return [resolveImageUrl(station.AnhDaiDien)];
        }

        return list;
    }, [detail, station.AnhDaiDien]);

    const visibleImages = images.filter((_, index) => !brokenImages[index]);
    const currentImage = images[imageIndex];

    // Tổng hợp trạm sạc
    const charging = useMemo(() => {
        const piles = detail?.TruSac || [];

        const ports = piles.flatMap((pile) => pile.Cong || []);

        const types = new Map();

        ports.forEach((port) => {
            const key = port.TenLoaiCong || "Khác";

            const entry = types.get(key) || {
                name: key,
                standard: port.TieuChuan,
                current: port.LoaiDong,
                count: 0,
                ready: 0,
                maxKW: 0
            };

            entry.count += 1;
            if (port.TrangThaiCong === "SAN_SANG") entry.ready += 1;
            entry.maxKW = Math.max(
                entry.maxKW,
                Number(port.CongSuatToiDaKW) || 0
            );

            types.set(key, entry);
        });

        const maxKW = Math.max(
            0,
            ...ports.map((port) => Number(port.CongSuatToiDaKW) || 0),
            ...piles.map((pile) => Number(pile.CongSuatKW) || 0)
        );

        return {
            piles,
            portCount: ports.length,
            readyCount: ports.filter(
                (port) => port.TrangThaiCong === "SAN_SANG"
            ).length,
            maxKW,
            types: [...types.values()]
        };
    }, [detail]);

    // Tổng hợp nhiên liệu
    const fuels = useMemo(() => {
        const map = new Map();

        (detail?.CotBom || []).forEach((pump) => {
            const entry = map.get(pump.MaLoaiNhienLieu) || {
                id: pump.MaLoaiNhienLieu,
                name: pump.TenNhienLieu,
                pumps: 0,
                ready: 0,
                price: null
            };

            entry.pumps += 1;
            if (pump.TrangThai === "SAN_SANG") entry.ready += 1;

            map.set(pump.MaLoaiNhienLieu, entry);
        });

        prices
            .filter((price) => price.MaLoaiNhienLieu != null)
            .forEach((price) => {
                const entry = map.get(price.MaLoaiNhienLieu) || {
                    id: price.MaLoaiNhienLieu,
                    name: price.TenNhienLieu,
                    pumps: 0,
                    ready: 0,
                    price: null
                };

                entry.price = price;
                map.set(price.MaLoaiNhienLieu, entry);
            });

        return [...map.values()];
    }, [detail, prices]);

    const chargingPriceByType = useMemo(() => {
        const map = new Map();

        prices
            .filter((price) => price.MaLoaiCongSac != null)
            .forEach((price) => map.set(price.TenLoaiCong, price));

        return map;
    }, [prices]);

    const services = detail?.DichVu || [];
    const isOsm = info.NguonTao === "NGUON_BEN_NGOAI";
    const hasRating = Number(info.TongLuotDanhGia) > 0;

    return (
        <div
            className="sdm-overlay"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                className="sdm-dialog"
                role="dialog"
                aria-modal="true"
                aria-label={`Chi tiết ${info.Ten}`}
            >
                {/* ĐẦU */}
                <div className="sdm-header">
                    <div>
                        <span className="sdm-type">
                            {getTypeLabel(info.TenLoai)}
                        </span>

                        <h2>{info.Ten}</h2>

                        <div className="sdm-badges">
                            {openStatus && (
                                <span
                                    className={`sdm-badge ${openStatus.tone}`}
                                >
                                    ● {openStatus.text}
                                </span>
                            )}

                            <span
                                className={`sdm-badge ${
                                    info.ChuaXacMinh ? "warn" : "open"
                                }`}
                            >
                                {info.ChuaXacMinh
                                    ? "Chưa xác minh"
                                    : "Đã xác minh"}
                            </span>

                            <span className="sdm-badge neutral">
                                {hasRating
                                    ? `★ ${Number(info.DiemTrungBinh).toFixed(1)} (${info.TongLuotDanhGia} đánh giá)`
                                    : "Chưa có đánh giá"}
                            </span>
                        </div>
                    </div>

                    <button
                        type="button"
                        className="sdm-close"
                        onClick={onClose}
                        aria-label="Đóng"
                    >
                        ×
                    </button>
                </div>

                <div className="sdm-body">
                    {/* HÀNH ĐỘNG */}
                    <div className="sdm-actions">
                        <button
                            type="button"
                            className="sdm-btn primary"
                            onClick={onDirections}
                        >
                            ➤ Chỉ đường
                        </button>

                        <a
                            className="sdm-btn"
                            href={googleMapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                        >
                            Mở Google Maps
                        </a>

                        {info.SoDienThoai && (
                            <a
                                className="sdm-btn"
                                href={`tel:${String(info.SoDienThoai).replace(/\s+/g, "")}`}
                            >
                                ✆ Gọi {info.SoDienThoai}
                            </a>
                        )}
                    </div>

                    {loading && (
                        <div className="sdm-note">
                            Đang tải chi tiết trạm...
                        </div>
                    )}

                    {error && (
                        <div className="sdm-note warn">
                            {error} Đang hiển thị thông tin cơ bản.
                        </div>
                    )}

                    {/* ẢNH */}
                    <Section title="Hình ảnh">
                        {currentImage && !brokenImages[imageIndex] ? (
                            <div className="sdm-gallery">
                                <img
                                    className="sdm-gallery-main"
                                    src={currentImage}
                                    alt={info.Ten}
                                    onError={() =>
                                        setBrokenImages((previous) => ({
                                            ...previous,
                                            [imageIndex]: true
                                        }))
                                    }
                                />

                                {images.length > 1 && (
                                    <div className="sdm-thumbs">
                                        {images.map((src, index) =>
                                            brokenImages[index] ? null : (
                                                <button
                                                    type="button"
                                                    key={src + index}
                                                    className={
                                                        index === imageIndex
                                                            ? "active"
                                                            : ""
                                                    }
                                                    onClick={() =>
                                                        setImageIndex(index)
                                                    }
                                                >
                                                    <img
                                                        src={src}
                                                        alt=""
                                                    />
                                                </button>
                                            )
                                        )}
                                    </div>
                                )}
                            </div>
                        ) : (
                            <div className="sdm-empty">
                                {visibleImages.length === 0 && images.length > 0
                                    ? "Không tải được ảnh."
                                    : "Trạm này chưa có hình ảnh."}
                            </div>
                        )}
                    </Section>

                    {/* THÔNG TIN CHUNG */}
                    <Section title="Thông tin chung">
                        <InfoRow label="Địa chỉ">
                            {info.DiaChi || NA}
                        </InfoRow>

                        {(info.PhuongXa ||
                            info.QuanHuyen ||
                            info.TinhThanh) && (
                            <InfoRow label="Khu vực">
                                {[info.PhuongXa, info.QuanHuyen, info.TinhThanh]
                                    .filter(Boolean)
                                    .join(", ")}
                            </InfoRow>
                        )}

                        <InfoRow label="Giờ hoạt động">
                            {getHoursText(info)}
                        </InfoRow>

                        <InfoRow label="Số điện thoại">
                            {info.SoDienThoai || NA}
                        </InfoRow>

                        <InfoRow label="Tọa độ">
                            {info.ViDo}, {info.KinhDo}
                        </InfoRow>

                        {info.KhoangCachKm != null && (
                            <InfoRow label="Khoảng cách">
                                {Number(info.KhoangCachKm).toFixed(2)} km
                            </InfoRow>
                        )}

                        {info.MoTa && (
                            <p className="sdm-desc">{info.MoTa}</p>
                        )}
                    </Section>

                    {/* TRẠM SẠC */}
                    {hasCharging && (
                        <Section title="⚡ Sạc xe điện">
                            {charging.piles.length === 0 ? (
                                <div className="sdm-empty">
                                    Chưa cập nhật thông tin trụ sạc.
                                </div>
                            ) : (
                                <>
                                    <div className="sdm-stats">
                                        <div>
                                            <strong>
                                                {charging.piles.length}
                                            </strong>
                                            <span>trụ sạc</span>
                                        </div>

                                        <div>
                                            <strong>
                                                {charging.portCount}
                                            </strong>
                                            <span>cổng sạc</span>
                                        </div>

                                        <div>
                                            <strong>
                                                {charging.maxKW} kW
                                            </strong>
                                            <span>công suất tối đa</span>
                                        </div>

                                        <div>
                                            <strong>
                                                {charging.readyCount}/
                                                {charging.portCount}
                                            </strong>
                                            <span>cổng sẵn sàng</span>
                                        </div>
                                    </div>

                                    <h4>Loại đầu sạc</h4>

                                    <div className="sdm-list">
                                        {charging.types.map((type) => (
                                            <div
                                                className="sdm-list-item"
                                                key={type.name}
                                            >
                                                <div>
                                                    <strong>
                                                        {type.name}
                                                    </strong>
                                                    <small>
                                                        {[
                                                            type.current,
                                                            `tối đa ${type.maxKW} kW`,
                                                            `${type.ready}/${type.count} sẵn sàng`
                                                        ]
                                                            .filter(Boolean)
                                                            .join(" · ")}
                                                    </small>
                                                </div>

                                                <span className="sdm-price">
                                                    {formatPrice(
                                                        chargingPriceByType.get(
                                                            type.name
                                                        )
                                                    )}
                                                </span>
                                            </div>
                                        ))}
                                    </div>

                                    <h4>Danh sách trụ</h4>

                                    <div className="sdm-list">
                                        {charging.piles.map((pile) => (
                                            <div
                                                className="sdm-list-item column"
                                                key={pile.MaTru}
                                            >
                                                <div className="sdm-pile-head">
                                                    <strong>
                                                        Trụ {pile.MaSo}
                                                    </strong>
                                                    <small>
                                                        {pile.CongSuatKW} kW
                                                    </small>
                                                </div>

                                                <div className="sdm-chips">
                                                    {pile.Cong.length ===
                                                    0 ? (
                                                        <span className="sdm-chip">
                                                            Chưa có cổng
                                                        </span>
                                                    ) : (
                                                        pile.Cong.map(
                                                            (port) => (
                                                                <span
                                                                    key={
                                                                        port.MaCong
                                                                    }
                                                                    className={`sdm-chip ${port.TrangThaiCong}`}
                                                                >
                                                                    {
                                                                        port.TenLoaiCong
                                                                    }{" "}
                                                                    ·{" "}
                                                                    {PORT_STATUS[
                                                                        port
                                                                            .TrangThaiCong
                                                                    ] ||
                                                                        port.TrangThaiCong}
                                                                </span>
                                                            )
                                                        )
                                                    )}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </>
                            )}
                        </Section>
                    )}

                    {/* TRẠM NHIÊN LIỆU */}
                    {hasFuel && (
                        <Section title="⛽ Nhiên liệu">
                            {fuels.length === 0 ? (
                                <div className="sdm-empty">
                                    Chưa cập nhật loại nhiên liệu và giá.
                                </div>
                            ) : (
                                <div className="sdm-list">
                                    {fuels.map((fuel) => (
                                        <div
                                            className="sdm-list-item"
                                            key={fuel.id}
                                        >
                                            <div>
                                                <strong>{fuel.name}</strong>
                                                <small>
                                                    {fuel.pumps > 0
                                                        ? `${fuel.pumps} cột bơm · ${fuel.ready} sẵn sàng`
                                                        : "Chưa có thông tin cột bơm"}
                                                </small>
                                            </div>

                                            <span className="sdm-price">
                                                {formatPrice(fuel.price)}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </Section>
                    )}

                    {/* DỊCH VỤ */}
                    <Section title="Dịch vụ và tiện ích">
                        {services.length === 0 ? (
                            <div className="sdm-empty">
                                Chưa cập nhật dịch vụ, tiện ích.
                            </div>
                        ) : (
                            <div className="sdm-chips">
                                {services.map((service) => (
                                    <span
                                        className="sdm-chip service"
                                        key={service.MaDichVu}
                                        title={
                                            service.GhiChu ||
                                            service.MoTa ||
                                            ""
                                        }
                                    >
                                        ✓ {service.Ten}
                                    </span>
                                ))}
                            </div>
                        )}
                    </Section>

                    {/* NGUỒN DỮ LIỆU */}
                    <div className="sdm-source">
                        Nguồn dữ liệu:{" "}
                        {isOsm ? "OpenStreetMap" : "EVConnect"}
                        {isOsm && " · © OpenStreetMap contributors (ODbL)"}
                        {prices.length > 0 &&
                            " · Giá chỉ mang tính tham khảo, có thể thay đổi."}
                    </div>
                </div>
            </div>
        </div>
    );
}

export default StationDetailModal;