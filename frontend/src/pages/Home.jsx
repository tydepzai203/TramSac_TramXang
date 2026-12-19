
import React, { useEffect, useState } from "react";
import "../styles/Home.css";

function Home() {
    const [location, setLocation] = useState(null);
    const [locationStatus, setLocationStatus] = useState("loading");
    const [address, setAddress] = useState("");
    const [stationType, setStationType] = useState("all");

    // Tự động yêu cầu quyền định vị khi mở trang chủ
    useEffect(() => {
        if (!navigator.geolocation) {
            setLocationStatus("unsupported");
            return;
        }

        navigator.geolocation.getCurrentPosition(
            (position) => {
                setLocation({
                    latitude: position.coords.latitude,
                    longitude: position.coords.longitude
                });
                setLocationStatus("success");
            },
            (error) => {
                if (error.code === error.PERMISSION_DENIED) {
                    setLocationStatus("denied");
                } else {
                    setLocationStatus("error");
                }
            },
            {
                enableHighAccuracy: true,
                timeout: 15000,
                maximumAge: 60000
            }
        );
    }, []);

    // Cho phép người dùng yêu cầu định vị lại
    const getCurrentLocation = () => {
        if (!navigator.geolocation) {
            setLocationStatus("unsupported");
            return;
        }

        setLocationStatus("loading");

        navigator.geolocation.getCurrentPosition(
            (position) => {
                setLocation({
                    latitude: position.coords.latitude,
                    longitude: position.coords.longitude
                });
                setLocationStatus("success");
            },
            (error) => {
                setLocationStatus(
                    error.code === error.PERMISSION_DENIED
                        ? "denied"
                        : "error"
                );
            },
            {
                enableHighAccuracy: true,
                timeout: 15000,
                maximumAge: 60000
            }
        );
    };

    const handleSearch = () => {
        if (location) {
            console.log("Tìm trạm theo GPS:", location);
        } else if (address.trim()) {
            console.log("Tìm trạm theo địa chỉ:", address);
        } else {
            alert("Vui lòng bật định vị hoặc nhập vị trí cần tìm.");
            return;
        }

        console.log("Loại trạm:", stationType);

        // Bước tiếp theo sẽ kết nối API tìm kiếm trạm.
    };

    return (
        <div className="home-page">

            {/* HEADER */}
            <header className="home-header">
                <div className="home-logo">
                    <div className="logo-icon">⚡</div>
                    <span>EV<span>Connect</span></span>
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

                    <button className="header-login">
                        Đăng nhập
                    </button>
                </div>
            </header>

            {/* HERO */}
            <main id="home">
                <section className="home-hero">

                    <div className="hero-content">
                        <div className="hero-badge">
                            <span>●</span> NỀN TẢNG TÌM KIẾM TRẠM THÔNG MINH
                        </div>

                        <h1>
                            Tìm trạm gần bạn.
                            <br />
                            <span>Di chuyển dễ dàng.</span>
                        </h1>

                        <p>
                            Tìm kiếm trạm sạc xe điện và trạm nhiên liệu
                            xung quanh bạn nhanh chóng thông qua bản đồ số.
                            Không cần đăng nhập để bắt đầu.
                        </p>

                        {/* SEARCH BOX */}
                        <div className="search-panel" id="search">

                            <div className="search-title">
                                <div>
                                    <h2>Bạn muốn tìm trạm nào?</h2>
                                    <p>Chọn loại trạm và xác định vị trí của bạn.</p>
                                </div>

                                <div className="search-symbol">⌕</div>
                            </div>

                            <div className="station-tabs">
                                <button
                                    className={stationType === "all" ? "active" : ""}
                                    onClick={() => setStationType("all")}
                                >
                                    Tất cả
                                </button>

                                <button
                                    className={stationType === "charging" ? "active" : ""}
                                    onClick={() => setStationType("charging")}
                                >
                                    ⚡ Trạm sạc điện
                                </button>

                                <button
                                    className={stationType === "fuel" ? "active" : ""}
                                    onClick={() => setStationType("fuel")}
                                >
                                    ⛽ Trạm nhiên liệu
                                </button>
                            </div>

                            {/* LOCATION */}
                            <div className="location-section">
                                <label>VỊ TRÍ CỦA BẠN</label>

                                <div className="location-box">
                                    <span className="location-pin">⌖</span>

                                    <input
                                        type="text"
                                        placeholder="Nhập địa chỉ hoặc khu vực..."
                                        value={address}
                                        onChange={(e) => setAddress(e.target.value)}
                                    />

                                    <button
                                        className="gps-button"
                                        onClick={getCurrentLocation}
                                        type="button"
                                    >
                                        <span>◎</span> Vị trí hiện tại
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
                                        <>! Bạn đã từ chối quyền định vị. Hãy bật quyền vị trí trong trình duyệt hoặc nhập địa chỉ.</>
                                    )}

                                    {locationStatus === "error" && (
                                        <>! Không thể xác định vị trí. Vui lòng thử lại hoặc nhập địa chỉ.</>
                                    )}

                                    {locationStatus === "unsupported" && (
                                        <>! Trình duyệt không hỗ trợ định vị.</>
                                    )}
                                </div>
                            </div>

                            <button
                                className="search-submit"
                                onClick={handleSearch}
                            >
                                <span>⌕</span>
                                Tìm kiếm trạm
                                <span className="submit-arrow">→</span>
                            </button>

                            <div className="guest-notice">
                                ✓ Không cần đăng nhập · ✓ Miễn phí tìm kiếm
                            </div>
                        </div>
                    </div>

                    <div className="hero-visual">
                        <div className="map-decoration">
                            <div className="map-road road-one"></div>
                            <div className="map-road road-two"></div>
                            <div className="map-road road-three"></div>

                            <div className="map-pin pin-one">⚡</div>
                            <div className="map-pin pin-two">⛽</div>
                            <div className="map-pin pin-three">⚡</div>

                            <div className="map-center">
                                <div className="center-circle">⌖</div>
                                <span>Vị trí của bạn</span>
                            </div>
                        </div>

                        <div className="floating-info">
                            <div className="floating-icon">⚡</div>
                            <div>
                                <strong>Tìm trạm gần nhất</strong>
                                <small>Khám phá địa điểm xung quanh</small>
                            </div>
                        </div>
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
                                Tra cứu trạm sạc xe điện và thông tin
                                thiết bị sạc.
                            </p>
                        </div>

                        <div className="feature-card">
                            <div className="feature-card-icon">⛽</div>
                            <h3>Tìm trạm nhiên liệu</h3>
                            <p>
                                Khám phá các trạm nhiên liệu và loại
                                nhiên liệu cung cấp.
                            </p>
                        </div>

                        <div className="feature-card">
                            <div className="feature-card-icon">⌖</div>
                            <h3>Bản đồ số</h3>
                            <p>
                                Xác định vị trí và khám phá các trạm
                                xung quanh bạn.
                            </p>
                        </div>

                        <div className="feature-card">
                            <div className="feature-card-icon">➤</div>
                            <h3>Hỗ trợ tìm đường</h3>
                            <p>
                                Hỗ trợ tìm tuyến đường đến trạm
                                phù hợp.
                            </p>
                        </div>
                    </div>
                </section>
            </main>

            <footer className="home-footer">
                <strong>EVConnect</strong>
                <span>© 2026 - Hệ thống tìm kiếm và quản lý trạm.</span>
            </footer>

        </div>
    );
}

export default Home;
