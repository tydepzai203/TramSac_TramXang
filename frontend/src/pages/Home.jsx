import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "../styles/Home.css";
import MapView from "../components/MapView";
import StationList from "../components/StationList";
import StationDetailModal from "../components/StationDetailModal";
import Navbar from "../components/Navbar";
import {
    getMapPoints,
    getStationsInBounds,
    getStationById
} from "../../services/api";
import {
    getRoute,
    buildGoogleMapsUrl,
    formatDistance,
    formatDuration
} from "../../services/routing";

const LIST_LIMIT = 100;

const toRad = (degree) => (degree * Math.PI) / 180;

// Khoảng cách giữa hai tọa độ (km)
const distanceKm = (lat1, lon1, lat2, lon2) => {
    const earthRadius = 6371;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);

    const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos(toRad(lat1)) *
            Math.cos(toRad(lat2)) *
            Math.sin(dLon / 2) ** 2;

    return 2 * earthRadius * Math.asin(Math.sqrt(a));
};

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

const letterToType = (letter) => {
    if (letter === "S") return "TRAM_SAC";
    if (letter === "H") return "TRAM_HON_HOP";
    return "TRAM_NHIEN_LIEU";
};

function Home() {
    const [location, setLocation] = useState(null);
    const [locationStatus, setLocationStatus] = useState("loading");
    const [address, setAddress] = useState("");
    const [stationType, setStationType] = useState("all");

    // Bán kính tìm kiếm, mặc định 20 km
    const [radiusKm, setRadiusKm] = useState(20);

    // Toàn bộ điểm trạm (dạng nhẹ) để vẽ marker và gom cụm
    const [points, setPoints] = useState([]);
    const [pointsTruncated, setPointsTruncated] = useState(false);
    const [loadingPoints, setLoadingPoints] = useState(true);

    // Danh sách bên phải: các trạm trong khung nhìn bản đồ
    const [view, setView] = useState(null);
    const [listStations, setListStations] = useState([]);
    const [listTotal, setListTotal] = useState(0);
    const [listLoading, setListLoading] = useState(false);
    const [refreshTick, setRefreshTick] = useState(0);

    const [searching, setSearching] = useState(false);
    const [fitTick, setFitTick] = useState(0);

    // Đã bấm "Tìm kiếm trạm": hiện vòng tròn và chỉ lọc danh sách theo bán kính
    const [searchActive, setSearchActive] = useState(false);

    const [apiError, setApiError] = useState("");
    const [selectedStation, setSelectedStation] = useState(null);

    // Yêu cầu bản đồ bay đến một trạm (chỉ tạo khi bấm trong danh sách)
    const [focusRequest, setFocusRequest] = useState(null);

    // Tuyến đường đến trạm
    const [route, setRoute] = useState(null);
    const [routeLoading, setRouteLoading] = useState(false);
    const [routeError, setRouteError] = useState("");
    const routeAbortRef = useRef(null);

    // Trạm đang mở cửa sổ chi tiết (lưu mã trạm)
    const [detailStationId, setDetailStationId] = useState(null);

    // Xóa tuyến đường và hủy yêu cầu đang chạy (nếu có)
    const clearRoute = () => {
        routeAbortRef.current?.abort();
        routeAbortRef.current = null;
        setRoute(null);
        setRouteError("");
        setRouteLoading(false);
    };

    // Lọc điểm trên bản đồ theo loại được chọn (trạm hỗn hợp hiện ở cả hai tab)
    const filteredPoints = useMemo(() => {
        if (stationType === "charging") {
            return points.filter((p) => p.t === "S" || p.t === "H");
        }

        if (stationType === "fuel") {
            return points.filter((p) => p.t === "N" || p.t === "H");
        }

        return points;
    }, [points, stationType]);

    const unverifiedCount = useMemo(
        () => filteredPoints.filter((p) => p.u === 1).length,
        [filteredPoints]
    );

    // Tải toàn bộ điểm trạm
    const loadPoints = async (refresh = false) => {
        setLoadingPoints(true);
        setApiError("");

        try {
            const result = await getMapPoints(refresh);

            if (result.success) {
                setPoints(result.data || []);
                setPointsTruncated(!!result.truncated);
            } else {
                setApiError(
                    result.message || "Không thể tải dữ liệu bản đồ."
                );
            }
        } catch (error) {
            setApiError(error.message || "Không thể kết nối máy chủ.");
        } finally {
            setLoadingPoints(false);
        }
    };

    useEffect(() => {
        loadPoints();
    }, []);

    const handleRefresh = () => {
        setSelectedStation(null);
        clearRoute();
        loadPoints(true);
        setRefreshTick((tick) => tick + 1);
    };

    // Bản đồ báo khung nhìn mới
    const handleViewChange = useCallback((nextView) => {
        setView(nextView);
    }, []);

    // Tải danh sách trạm trong khung nhìn (chờ 350ms sau lần kéo cuối, hủy yêu cầu cũ)
    useEffect(() => {
        if (!view) return;

        const controller = new AbortController();

        const timer = setTimeout(async () => {
            setListLoading(true);

            try {
                const result = await getStationsInBounds(
                    {
                        south: clamp(view.south, -90, 90),
                        north: clamp(view.north, -90, 90),
                        west: clamp(view.west, -180, 180),
                        east: clamp(view.east, -180, 180),
                        centerLat: view.centerLat,
                        centerLng: view.centerLng,
                        type: stationType,
                        limit: LIST_LIMIT
                    },
                    controller.signal
                );

                if (result.success) {
                    setListStations(result.data || []);
                    setListTotal(result.total || 0);
                }
            } catch (error) {
                if (error.name !== "AbortError") {
                    setApiError(
                        error.message || "Không thể tải danh sách trạm."
                    );
                }
            } finally {
                if (!controller.signal.aborted) {
                    setListLoading(false);
                }
            }
        }, 350);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [view, stationType, refreshTick]);

    // Có vị trí tìm kiếm thì hiện khoảng cách và sắp theo khoảng cách.
    // Sau khi bấm Tìm kiếm thì chỉ giữ trạm nằm trong bán kính.
    const listWithDistance = useMemo(() => {
        if (!location) return listStations;

        const withDistance = listStations
            .map((station) => ({
                ...station,
                KhoangCachKm: distanceKm(
                    location.latitude,
                    location.longitude,
                    Number(station.ViDo),
                    Number(station.KinhDo)
                )
            }))
            .sort((a, b) => a.KhoangCachKm - b.KhoangCachKm);

        return searchActive
            ? withDistance.filter(
                  (station) => station.KhoangCachKm <= radiusKm
              )
            : withDistance;
    }, [listStations, location, searchActive, radiusKm]);

    // Khoảng cách từ vị trí tìm kiếm đến trạm đang chọn
    const selectedDistance = useMemo(() => {
        if (!selectedStation) return null;

        if (selectedStation.KhoangCachKm != null) {
            return Number(selectedStation.KhoangCachKm);
        }

        if (!location) return null;

        const latitude = Number(selectedStation.ViDo);
        const longitude = Number(selectedStation.KinhDo);

        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            return null;
        }

        return distanceKm(
            location.latitude,
            location.longitude,
            latitude,
            longitude
        );
    }, [selectedStation, location]);

    // Xử lý kết quả GPS
    const handleLocationSuccess = (position) => {
        setLocation({
            latitude: position.coords.latitude,
            longitude: position.coords.longitude
        });

        setLocationStatus("success");
        clearRoute();
    };

    const handleLocationError = (error) => {
        if (error.code === error.PERMISSION_DENIED) {
            setLocationStatus("denied");
        } else {
            setLocationStatus("error");
        }
    };

    // Tự động yêu cầu quyền định vị khi mở trang
    useEffect(() => {
        if (!navigator.geolocation) {
            setLocationStatus("unsupported");
            return;
        }

        navigator.geolocation.getCurrentPosition(
            handleLocationSuccess,
            handleLocationError,
            {
                enableHighAccuracy: true,
                timeout: 15000,
                maximumAge: 60000
            }
        );
    }, []);

    // Yêu cầu định vị lại
    const getCurrentLocation = () => {
        if (!navigator.geolocation) {
            setLocationStatus("unsupported");
            return;
        }

        setLocationStatus("loading");

        navigator.geolocation.getCurrentPosition(
            handleLocationSuccess,
            handleLocationError,
            {
                enableHighAccuracy: true,
                timeout: 15000,
                maximumAge: 60000
            }
        );
    };

    // Tìm trạm quanh vị trí hiện tại hoặc địa chỉ nhập vào:
    // đưa bản đồ đến đó, danh sách tự tải theo khung nhìn rồi lọc theo bán kính.
    const handleSearch = async () => {
        if (!address.trim() && !location) {
            alert("Vui lòng nhập địa chỉ hoặc bật định vị để tìm trạm.");
            return;
        }

        setSearching(true);
        setApiError("");
        setSelectedStation(null);
        clearRoute();

        try {
            // Trường hợp người dùng nhập địa chỉ
            if (address.trim()) {
                const geocodeUrl =
                    `https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer/findAddressCandidates?SingleLine=${encodeURIComponent(address.trim())}&f=json&maxLocations=1&countryCode=VN`;

                let geocodeResponse;

                try {
                    geocodeResponse = await fetch(geocodeUrl);
                } catch {
                    throw new Error(
                        "Không thể kết nối dịch vụ tìm địa chỉ. Vui lòng thử lại hoặc dùng nút Vị trí hiện tại."
                    );
                }

                if (!geocodeResponse.ok) {
                    throw new Error(
                        "Không thể xác định địa chỉ. Vui lòng thử lại."
                    );
                }

                const geocodeData = await geocodeResponse.json();
                const bestCandidate = geocodeData.candidates?.[0];

                if (!bestCandidate?.location) {
                    throw new Error(
                        "Không tìm thấy địa chỉ này. Hãy nhập địa chỉ cụ thể hơn."
                    );
                }

                setLocation({
                    latitude: Number(bestCandidate.location.y),
                    longitude: Number(bestCandidate.location.x)
                });

                setLocationStatus("address");
            }

            // Ép bản đồ zoom lại vừa vòng tròn bán kính, kể cả khi vị trí không đổi
            setFitTick((tick) => tick + 1);
            setSearchActive(true);
        } catch (error) {
            console.error("Search Error:", error);

            setApiError(error.message || "Có lỗi xảy ra khi tìm kiếm.");
        } finally {
            setSearching(false);
        }
    };

    // Bấm marker trên bản đồ: hiện thẻ ngay bằng dữ liệu nhẹ, rồi tải chi tiết bổ sung
    const handleSelectPoint = (point) => {
        const id = point.id;

        setSelectedStation({
            MaTram: id,
            Ten: point.n,
            DiaChi: "",
            ViDo: point.lat,
            KinhDo: point.lng,
            TenLoai: letterToType(point.t),
            ChuaXacMinh: point.u === 1,
            NguonTao: point.u === 1 ? "NGUON_BEN_NGOAI" : null
        });

        getStationById(id)
            .then((result) => {
                if (!result.success) return;

                setSelectedStation((previous) =>
                    previous && String(previous.MaTram) === String(id)
                        ? { ...previous, ...result.data }
                        : previous
                );
            })
            .catch(() => {});
    };

    // Chọn trạm từ danh sách: chọn trạm và yêu cầu bản đồ bay đến đó.
    // Dùng tick để bấm lại cùng một trạm vẫn bay.
    const handleSelectFromList = (station) => {
        setSelectedStation(station);
        setFocusRequest({ station, tick: Date.now() });
    };

    // Tìm đường từ vị trí hiện tại / vị trí tìm kiếm đến trạm
    const handleDirections = async (station) => {
        if (!location) {
            setRouteError(
                "Chưa có vị trí xuất phát. Hãy bật định vị hoặc nhập địa chỉ rồi bấm tìm."
            );
            return;
        }

        const destination = {
            latitude: Number(station.ViDo),
            longitude: Number(station.KinhDo)
        };

        if (
            !Number.isFinite(destination.latitude) ||
            !Number.isFinite(destination.longitude)
        ) {
            setRouteError("Trạm này chưa có tọa độ hợp lệ.");
            return;
        }

        // Hủy yêu cầu cũ nếu người dùng bấm liên tiếp
        routeAbortRef.current?.abort();
        const controller = new AbortController();
        routeAbortRef.current = controller;

        setRouteLoading(true);
        setRouteError("");

        try {
            const result = await getRoute(
                location,
                destination,
                controller.signal
            );

            setRoute({ stationId: station.MaTram, ...result });
        } catch (error) {
            if (error.name === "AbortError") {
                return;
            }

            setRoute(null);
            setRouteError(
                error.message || "Không thể tìm đường đến trạm này."
            );
        } finally {
            if (routeAbortRef.current === controller) {
                routeAbortRef.current = null;
                setRouteLoading(false);
            }
        }
    };

    // Chỉ hiện tuyến khi đúng trạm đang được chọn
    const activeRoute =
        route &&
        selectedStation &&
        String(route.stationId) === String(selectedStation.MaTram)
            ? route
            : null;

    const googleMapsUrl = selectedStation
        ? buildGoogleMapsUrl(location, {
              latitude: Number(selectedStation.ViDo),
              longitude: Number(selectedStation.KinhDo)
          })
        : "#";

    return (
        <div className="home-page">

            <Navbar />

            <main id="home">
                <section className="home-hero">

                    {/* TIÊU ĐỀ GỌN */}
                    <div className="hero-intro">
                        <div>
                            <div className="hero-badge">
                                <span>●</span>
                                NỀN TẢNG TÌM KIẾM TRẠM THÔNG MINH
                            </div>

                            <h1>
                                Tìm trạm gần bạn.{" "}
                                <span>Di chuyển dễ dàng.</span>
                            </h1>
                        </div>

                        <p>
                            Tìm trạm sạc xe điện và trạm nhiên liệu xung
                            quanh bạn qua bản đồ số. Không cần đăng nhập,
                            miễn phí tìm kiếm.
                        </p>
                    </div>

                    {/* THANH TÌM KIẾM NGANG */}
                    <div className="search-panel" id="search">

                        <div className="station-tabs">
                            <button
                                type="button"
                                className={
                                    stationType === "all" ? "active" : ""
                                }
                                onClick={() => setStationType("all")}
                            >
                                Tất cả
                            </button>

                            <button
                                type="button"
                                className={
                                    stationType === "charging" ? "active" : ""
                                }
                                onClick={() => setStationType("charging")}
                            >
                                ⚡ Trạm sạc điện
                            </button>

                            <button
                                type="button"
                                className={
                                    stationType === "fuel" ? "active" : ""
                                }
                                onClick={() => setStationType("fuel")}
                            >
                                ⛽ Trạm nhiên liệu
                            </button>
                        </div>

                        <div className="location-section">
                            <label>ĐỊA ĐIỂM TÌM KIẾM</label>

                            <div className="location-box">
                                <span className="location-pin">⌖</span>

                                <input
                                    type="text"
                                    placeholder="Nhập địa điểm muốn tìm trạm..."
                                    value={address}
                                    onChange={(e) =>
                                        setAddress(e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                        if (e.key === "Enter") handleSearch();
                                    }}
                                />

                                <button
                                    className="gps-button"
                                    onClick={getCurrentLocation}
                                    type="button"
                                >
                                    <span>◎</span> Vị trí hiện tại
                                </button>
                            </div>
                        </div>

                        <div className="radius-section">
                            <label htmlFor="radiusKm">PHẠM VI</label>

                            <select
                                id="radiusKm"
                                className="radius-select"
                                value={radiusKm}
                                onChange={(e) =>
                                    setRadiusKm(Number(e.target.value))
                                }
                            >
                                <option value={5}>Trong 5 km</option>
                                <option value={10}>Trong 10 km</option>
                                <option value={20}>Trong 20 km</option>
                                <option value={50}>Trong 50 km</option>
                            </select>
                        </div>

                        <div className="submit-section">
                            <label>&nbsp;</label>

                            <button
                                className="search-submit"
                                onClick={handleSearch}
                                type="button"
                                disabled={searching}
                            >
                                <span>⌕</span>
                                {searching ? "Đang tìm..." : "Tìm kiếm trạm"}
                                <span className="submit-arrow">→</span>
                            </button>
                        </div>

                        <div className={`location-status ${locationStatus}`}>
                            {locationStatus === "loading" && (
                                <>◌ Đang xác định vị trí của bạn...</>
                            )}

                            {locationStatus === "success" && (
                                <>✓ Đã xác định vị trí hiện tại thành công.</>
                            )}

                            {locationStatus === "denied" && (
                                <>
                                    ! Bạn đã từ chối quyền định vị. Hãy bật
                                    quyền vị trí trong trình duyệt hoặc nhập
                                    địa chỉ.
                                </>
                            )}

                            {locationStatus === "error" && (
                                <>
                                    ! Không thể xác định vị trí. Vui lòng thử
                                    lại hoặc nhập địa chỉ.
                                </>
                            )}

                            {locationStatus === "unsupported" && (
                                <>! Trình duyệt không hỗ trợ định vị.</>
                            )}

                            {locationStatus === "address" && (
                                <>✓ Đã xác định vị trí từ địa chỉ bạn nhập.</>
                            )}
                        </div>
                    </div>

                    {/* BẢN ĐỒ + DANH SÁCH (PHẦN CHÍNH) */}
                    <div className="map-block" id="map">
                        <div className="map-heading">
                            <div>
                                <strong>Bản đồ trạm xung quanh</strong>
                                <small>
                                    {searchActive
                                        ? `Danh sách chỉ hiện trạm trong bán kính ${radiusKm} km quanh vị trí tìm kiếm`
                                        : "Dữ liệu trạm từ EVConnect và OpenStreetMap"}
                                </small>
                            </div>

                            <div style={{ display: "flex", gap: 8 }}>
                                {searchActive && (
                                    <button
                                        type="button"
                                        onClick={() => setSearchActive(false)}
                                    >
                                        ✕ Bỏ vòng tròn
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={handleRefresh}
                                    disabled={loadingPoints}
                                    title="Tải lại dữ liệu trạm"
                                >
                                    ↻ Làm mới
                                </button>
                            </div>
                        </div>

                        <div className="station-map-layout">
                            <div className="station-map-frame">
                                <MapView
                                    points={filteredPoints}
                                    location={location}
                                    onSelectPoint={handleSelectPoint}
                                    onViewChange={handleViewChange}
                                    selectedStation={selectedStation}
                                    focusRequest={focusRequest}
                                    route={activeRoute}
                                    radiusKm={radiusKm}
                                    fitTick={fitTick}
                                    showRadius={searchActive}
                                />

                                {/* THÔNG TIN TRẠM: nổi trên bản đồ */}
                                {selectedStation && (
                                    <div className="selected-station">
                                        <div className="selected-station-header">
                                            <div>
                                                <span className="detail-label">
                                                    THÔNG TIN TRẠM
                                                </span>
                                                <h3>{selectedStation.Ten}</h3>
                                            </div>

                                            <button
                                                type="button"
                                                className="selected-close"
                                                onClick={() =>
                                                    setSelectedStation(null)
                                                }
                                            >
                                                ×
                                            </button>
                                        </div>

                                        <div className="selected-station-type">
                                            {selectedStation.TenLoai === "TRAM_SAC"
                                                ? "⚡ Trạm sạc xe điện"
                                                : selectedStation.TenLoai === "TRAM_HON_HOP"
                                                    ? "⚡⛽ Trạm hỗn hợp"
                                                    : "⛽ Trạm nhiên liệu"}
                                        </div>

                                        {/* CHỈ ĐƯỜNG */}
                                        <div className="route-actions">
                                            <button
                                                type="button"
                                                className="route-btn primary"
                                                onClick={() =>
                                                    handleDirections(
                                                        selectedStation
                                                    )
                                                }
                                                disabled={routeLoading}
                                            >
                                                {routeLoading
                                                    ? "Đang tìm đường..."
                                                    : activeRoute
                                                        ? "↻ Tính lại"
                                                        : "➤ Chỉ đường"}
                                            </button>

                                            <a
                                                className="route-btn"
                                                href={googleMapsUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                            >
                                                Mở Google Maps
                                            </a>
                                        </div>

                                        <button
                                            type="button"
                                            className="route-btn full"
                                            onClick={() =>
                                                setDetailStationId(
                                                    selectedStation.MaTram
                                                )
                                            }
                                        >
                                            ⓘ Xem chi tiết trạm
                                        </button>

                                        {routeError && (
                                            <div className="route-error">
                                                {routeError}
                                            </div>
                                        )}

                                        {activeRoute && (
                                            <div className="route-summary">
                                                <div>
                                                    <span>Quãng đường</span>
                                                    <strong>
                                                        {formatDistance(
                                                            activeRoute.distanceM
                                                        )}
                                                    </strong>
                                                </div>

                                                <div>
                                                    <span>Dự kiến</span>
                                                    <strong>
                                                        {formatDuration(
                                                            activeRoute.durationS
                                                        )}
                                                    </strong>
                                                </div>

                                                <button
                                                    type="button"
                                                    onClick={clearRoute}
                                                >
                                                    Xóa tuyến
                                                </button>
                                            </div>
                                        )}

                                        <div className="detail-row">
                                            <span>Địa chỉ</span>
                                            <strong>
                                                {selectedStation.DiaChi ||
                                                    "Chưa có thông tin"}
                                            </strong>
                                        </div>

                                        <div className="detail-row">
                                            <span>Xác minh</span>
                                            <strong
                                                className={
                                                    selectedStation.ChuaXacMinh
                                                        ? "unverified-text"
                                                        : "verified-text"
                                                }
                                            >
                                                {selectedStation.ChuaXacMinh
                                                    ? "Chưa xác minh"
                                                    : "Đã xác minh"}
                                            </strong>
                                        </div>

                                        <div className="detail-row">
                                            <span>Tọa độ</span>
                                            <strong>
                                                {selectedStation.ViDo ?? "?"},{" "}
                                                {selectedStation.KinhDo ?? "?"}
                                            </strong>
                                        </div>

                                        {selectedDistance != null && (
                                            <div className="detail-row">
                                                <span>Khoảng cách</span>
                                                <strong>
                                                    {selectedDistance.toFixed(2)}{" "}
                                                    km
                                                </strong>
                                            </div>
                                        )}

                                        <div className="detail-source">
                                            Nguồn dữ liệu:{" "}
                                            {selectedStation.NguonTao ===
                                            "NGUON_BEN_NGOAI"
                                                ? "OpenStreetMap"
                                                : "EVConnect"}
                                        </div>
                                    </div>
                                )}
                            </div>

                            <StationList
                                stations={listWithDistance}
                                total={
                                    searchActive
                                        ? listWithDistance.length
                                        : listTotal
                                }
                                selectedStation={selectedStation}
                                onSelectStation={handleSelectFromList}
                                loading={
                                    loadingPoints ||
                                    (listLoading && listStations.length === 0)
                                }
                            />
                        </div>

                        <div className="map-summary">
                            <div>
                                <strong>
                                    {filteredPoints.length.toLocaleString("vi-VN")}
                                </strong>
                                <span>trạm trên bản đồ</span>
                            </div>

                            <div>
                                <strong>
                                    {unverifiedCount.toLocaleString("vi-VN")}
                                </strong>
                                <span>trạm chưa xác minh</span>
                            </div>
                        </div>

                        {pointsTruncated && (
                            <div className="map-message">
                                Dữ liệu quá lớn, bản đồ chỉ hiển thị 50.000
                                trạm đầu tiên.
                            </div>
                        )}

                        {apiError && (
                            <div className="map-error">{apiError}</div>
                        )}

                        {!loadingPoints &&
                            !apiError &&
                            filteredPoints.length === 0 && (
                                <div className="map-message">
                                    Chưa có trạm thuộc loại này trong dữ liệu.
                                </div>
                            )}
                    </div>
                </section>

                {/* FEATURES */}
                <section className="home-features" id="features">
                    <div className="feature-heading">
                        <span>KHÁM PHÁ EVCONNECT</span>
                        <h2>Mọi thứ bạn cần, ở một nơi</h2>
                    </div>

                    <div className="feature-grid">
                        <div className="feature-card">
                            <div className="feature-card-icon">⚡</div>
                            <h3>Tìm trạm sạc</h3>
                            <p>
                                Tra cứu trạm sạc xe điện và thông tin thiết
                                bị sạc.
                            </p>
                        </div>

                        <div className="feature-card">
                            <div className="feature-card-icon">⛽</div>
                            <h3>Tìm trạm nhiên liệu</h3>
                            <p>
                                Khám phá các trạm nhiên liệu và loại nhiên
                                liệu cung cấp.
                            </p>
                        </div>

                        <div className="feature-card">
                            <div className="feature-card-icon">⌖</div>
                            <h3>Bản đồ số</h3>
                            <p>
                                Xác định vị trí và khám phá các trạm xung
                                quanh bạn.
                            </p>
                        </div>

                        <div className="feature-card">
                            <div className="feature-card-icon">➤</div>
                            <h3>Hỗ trợ tìm đường</h3>
                            <p>
                                Hỗ trợ tìm tuyến đường đến trạm phù hợp.
                            </p>
                        </div>
                    </div>
                </section>
            </main>

            <footer className="home-footer">
                <strong>EVConnect</strong>
                <span>
                    © 2026 - Hệ thống tìm kiếm và quản lý trạm. Dữ liệu trạm ©{" "}
                    <a
                        href="https://www.openstreetmap.org/copyright"
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: "#b9e96c" }}
                    >
                        OpenStreetMap contributors
                    </a>
                    .
                </span>
            </footer>

            {/* CỬA SỔ CHI TIẾT TRẠM */}
            {selectedStation &&
                String(selectedStation.MaTram) ===
                    String(detailStationId) && (
                    <StationDetailModal
                        station={selectedStation}
                        googleMapsUrl={googleMapsUrl}
                        onClose={() => setDetailStationId(null)}
                        onDirections={() => {
                            setDetailStationId(null);
                            handleDirections(selectedStation);
                        }}
                    />
                )}
        </div>
    );
}

export default Home;