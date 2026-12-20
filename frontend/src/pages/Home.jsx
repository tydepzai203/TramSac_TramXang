import React, { useEffect, useMemo, useRef, useState } from "react";
import "../styles/Home.css";
import MapView from "../components/MapView";
import StationList from "../components/StationList";
import StationDetailModal from "../components/StationDetailModal";
import {
    getAllStations,
    getNearbyStations
} from "../../services/api";
import {
    getRoute,
    buildGoogleMapsUrl,
    formatDistance,
    formatDuration
} from "../../services/routing";

function Home() {
    const [location, setLocation] = useState(null);
    const [locationStatus, setLocationStatus] = useState("loading");
    const [address, setAddress] = useState("");
    const [stationType, setStationType] = useState("all");

    // Bán kính tìm kiếm, mặc định 20 km
    const [radiusKm, setRadiusKm] = useState(20);

    const [stations, setStations] = useState([]);
    const [loadingStations, setLoadingStations] = useState(true);
    const [searching, setSearching] = useState(false);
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

    const [searchMode, setSearchMode] = useState("all");

    // Lọc trạm theo loại được chọn
    const displayedStations = useMemo(() => {
        if (stationType === "charging") {
            return stations.filter(
                (station) => station.TenLoai === "TRAM_SAC"
            );
        }

        if (stationType === "fuel") {
            return stations.filter(
                (station) => station.TenLoai === "TRAM_NHIEN_LIEU"
            );
        }

        return stations;
    }, [stations, stationType]);

    // Tải toàn bộ trạm từ Backend
    const loadAllStations = async () => {
        setLoadingStations(true);
        setApiError("");
        setSelectedStation(null);
        clearRoute();

        try {
            const result = await getAllStations();

            if (result.success) {
                setStations(result.data || []);
                setSearchMode("all");
            } else {
                setApiError(
                    result.message || "Không thể tải danh sách trạm."
                );
            }
        } catch (error) {
            setApiError(
                error.message || "Không thể kết nối máy chủ."
            );
        } finally {
            setLoadingStations(false);
        }
    };

    // Tự động tải trạm khi mở trang
    useEffect(() => {
        loadAllStations();
    }, []);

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

    // Tìm trạm gần vị trí hiện tại hoặc địa chỉ nhập vào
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
            let latitude;
            let longitude;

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

                latitude = Number(bestCandidate.location.y);
                longitude = Number(bestCandidate.location.x);

                // Cập nhật vị trí tìm kiếm để bản đồ di chuyển đến đó
                setLocation({
                    latitude,
                    longitude
                });

                setLocationStatus("address");
            } else {
                // Trường hợp sử dụng GPS
                latitude = location.latitude;
                longitude = location.longitude;
            }

            // Tìm trạm theo bán kính người dùng đã chọn
            const result = await getNearbyStations(
                latitude,
                longitude,
                radiusKm
            );

            if (result.success) {
                setStations(result.data || []);
                setSearchMode("nearby");
            } else {
                setApiError(
                    result.message || "Không thể tìm trạm gần vị trí này."
                );
            }
        } catch (error) {
            console.error("Search Error:", error);

            setApiError(
                error.message || "Có lỗi xảy ra khi tìm kiếm."
            );
        } finally {
            setSearching(false);
        }
    };

    // Chọn trạm để xem thông tin
    const handleSelectStation = (station) => {
        setSelectedStation(station);
    };

    // Chọn trạm từ danh sách: chọn trạm và yêu cầu bản đồ bay đến đó.
    // Dùng tick để bấm lại cùng một trạm vẫn bay và mở lại popup.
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

            {/* HEADER */}
            <header className="home-header">
                <div className="home-logo">
                    <div className="logo-icon">⚡</div>
                    <span>
                        EV<span>Connect</span>
                    </span>
                </div>

                <nav className="home-nav">
                    <a href="#home">Trang chủ</a>
                    <a href="#search">Tìm kiếm trạm</a>
                    <a href="#features">Giới thiệu</a>
                </nav>

                <div className="header-actions">
                    <span className="guest-label">
                        <span></span> Khách truy cập
                    </span>

                    <button className="header-login" type="button">
                        Đăng nhập
                    </button>
                </div>
            </header>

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
                                    {searchMode === "nearby"
                                        ? `Các trạm trong bán kính ${radiusKm} km`
                                        : "Dữ liệu trạm từ EVConnect"}
                                </small>
                            </div>

                            <button
                                type="button"
                                onClick={loadAllStations}
                                disabled={loadingStations}
                                title="Tải lại danh sách trạm"
                            >
                                ↻ Làm mới
                            </button>
                        </div>

                        <div className="station-map-layout">
                            <div className="station-map-frame">
                                <MapView
                                    stations={displayedStations}
                                    location={location}
                                    onSelectStation={handleSelectStation}
                                    selectedStation={selectedStation}
                                    focusRequest={focusRequest}
                                    route={activeRoute}
                                    radiusKm={radiusKm}
                                    searchMode={searchMode}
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

                                        {selectedStation.KhoangCachKm != null && (
                                            <div className="detail-row">
                                                <span>Khoảng cách</span>
                                                <strong>
                                                    {Number(
                                                        selectedStation.KhoangCachKm
                                                    ).toFixed(2)}{" "}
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
                                stations={displayedStations}
                                selectedStation={selectedStation}
                                onSelectStation={handleSelectFromList}
                                loading={loadingStations}
                            />
                        </div>

                        <div className="map-summary">
                            <div>
                                <strong>{displayedStations.length}</strong>
                                <span>trạm đang hiển thị</span>
                            </div>

                            <div>
                                <strong>
                                    {
                                        displayedStations.filter(
                                            (station) => station.ChuaXacMinh
                                        ).length
                                    }
                                </strong>
                                <span>trạm chưa xác minh</span>
                            </div>
                        </div>

                        {apiError && (
                            <div className="map-error">{apiError}</div>
                        )}

                        {!loadingStations &&
                            !apiError &&
                            displayedStations.length === 0 && (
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
                <span>© 2026 - Hệ thống tìm kiếm và quản lý trạm.</span>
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