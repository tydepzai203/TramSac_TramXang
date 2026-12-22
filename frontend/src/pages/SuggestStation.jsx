
import React, { useState } from "react";
import { Link } from "react-router-dom";
import {
    MapContainer,
    TileLayer,
    CircleMarker,
    useMap,
    useMapEvents
} from "react-leaflet";
import Navbar from "../components/Navbar";
import { communitySuggestStation } from "../../services/api";
import "../styles/Community.css";

const DEFAULT_CENTER = [10.4575, 105.6322]; // Cao Lãnh

function ClickPicker({ onPick }) {
    useMapEvents({
        click(event) {
            onPick(event.latlng.lat, event.latlng.lng);
        }
    });

    return null;
}

function FlyTo({ target }) {
    const map = useMap();

    React.useEffect(() => {
        if (target) map.setView(target, 17);
    }, [target, map]);

    return null;
}

const EMPTY_FORM = {
    ten: "",
    loaiTram: "charging",
    diaChi: "",
    tinhThanh: "",
    quanHuyen: "",
    phuongXa: "",
    soDienThoai: "",
    gioMoCua: "",
    gioDongCua: "",
    moCua24Gio: false,
    moTa: ""
};

function SuggestStation() {
    const [form, setForm] = useState(EMPTY_FORM);
    const [position, setPosition] = useState(null);
    const [flyTarget, setFlyTarget] = useState(null);
    const [sending, setSending] = useState(false);
    const [error, setError] = useState("");
    const [done, setDone] = useState(false);

    const setField = (key, value) =>
        setForm((previous) => ({ ...previous, [key]: value }));

    const useMyLocation = () => {
        if (!navigator.geolocation) {
            setError("Trình duyệt không hỗ trợ định vị.");
            return;
        }

        navigator.geolocation.getCurrentPosition(
            (result) => {
                const point = [result.coords.latitude, result.coords.longitude];
                setPosition(point);
                setFlyTarget(point);
                setError("");
            },
            () => setError("Không lấy được vị trí. Hãy bấm trực tiếp lên bản đồ."),
            { enableHighAccuracy: true, timeout: 10000 }
        );
    };

    const handleSubmit = async (event) => {
        event.preventDefault();
        setError("");

        if (!position) {
            setError("Hãy bấm lên bản đồ để chọn vị trí của trạm.");
            return;
        }

        setSending(true);

        try {
            await communitySuggestStation({
                ...form,
                lat: position[0],
                lng: position[1]
            });

            setDone(true);
        } catch (err) {
            setError(err.message);
        } finally {
            setSending(false);
        }
    };

    const reset = () => {
        setForm(EMPTY_FORM);
        setPosition(null);
        setDone(false);
        setError("");
    };

    if (done) {
        return (
            <div className="cm-page">
                <Navbar />

                <main className="cm-main cm-narrow">
                    <div className="cm-card cm-center">
                        <h2>Cảm ơn bạn đã đóng góp! 🎉</h2>
                        <p className="cm-muted">
                            Đề xuất đã được gửi. Quản trị viên sẽ kiểm tra rồi
                            mới hiển thị trạm trên bản đồ.
                        </p>

                        <div className="cm-actions cm-center-row">
                            <button type="button" className="cm-btn" onClick={reset}>
                                Đề xuất thêm trạm
                            </button>
                            <Link to="/" className="cm-btn primary">
                                Về bản đồ
                            </Link>
                        </div>
                    </div>
                </main>
            </div>
        );
    }

    return (
        <div className="cm-page">
            <Navbar />

            <main className="cm-main cm-narrow">
                <h1>Đề xuất trạm mới</h1>
                <p className="cm-muted">
                    Biết một trạm sạc hoặc trạm xăng chưa có trên bản đồ? Điền
                    thông tin bên dưới để quản trị viên xét duyệt.
                </p>

                <form className="cm-card" onSubmit={handleSubmit}>
                    <label>Tên trạm *</label>
                    <input
                        value={form.ten}
                        onChange={(e) => setField("ten", e.target.value)}
                        maxLength={200}
                        required
                    />

                    <label>Loại trạm *</label>
                    <select
                        value={form.loaiTram}
                        onChange={(e) => setField("loaiTram", e.target.value)}
                    >
                        <option value="charging">⚡ Trạm sạc</option>
                        <option value="fuel">⛽ Trạm nhiên liệu</option>
                        <option value="hybrid">⚡⛽ Hỗn hợp</option>
                    </select>

                    <label>Vị trí trên bản đồ *</label>
                    <div className="cm-map-box">
                        <MapContainer
                            center={DEFAULT_CENTER}
                            zoom={13}
                            style={{ height: "100%", width: "100%" }}
                        >
                            <TileLayer
                                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                            />

                            <ClickPicker
                                onPick={(lat, lng) => setPosition([lat, lng])}
                            />
                            <FlyTo target={flyTarget} />

                            {position && (
                                <CircleMarker
                                    center={position}
                                    radius={11}
                                    pathOptions={{
                                        color: "#ffffff",
                                        weight: 3,
                                        fillColor: "#6e9e3c",
                                        fillOpacity: 1
                                    }}
                                />
                            )}
                        </MapContainer>
                    </div>

                    <div className="cm-row-between">
                        <span className="cm-muted">
                            {position
                                ? `Đã chọn: ${position[0].toFixed(5)}, ${position[1].toFixed(5)}`
                                : "Bấm lên bản đồ để đặt vị trí."}
                        </span>

                        <button type="button" className="cm-btn small" onClick={useMyLocation}>
                            📍 Dùng vị trí của tôi
                        </button>
                    </div>

                    <label>Địa chỉ *</label>
                    <input
                        value={form.diaChi}
                        onChange={(e) => setField("diaChi", e.target.value)}
                        placeholder="Số nhà, đường..."
                        maxLength={500}
                        required
                    />

                    <div className="cm-grid-3">
                        <div>
                            <label>Phường / xã</label>
                            <input
                                value={form.phuongXa}
                                onChange={(e) => setField("phuongXa", e.target.value)}
                            />
                        </div>
                        <div>
                            <label>Quận / huyện</label>
                            <input
                                value={form.quanHuyen}
                                onChange={(e) => setField("quanHuyen", e.target.value)}
                            />
                        </div>
                        <div>
                            <label>Tỉnh / thành</label>
                            <input
                                value={form.tinhThanh}
                                onChange={(e) => setField("tinhThanh", e.target.value)}
                            />
                        </div>
                    </div>

                    <label>Số điện thoại</label>
                    <input
                        value={form.soDienThoai}
                        onChange={(e) => setField("soDienThoai", e.target.value)}
                    />

                    <div className="cm-grid-3">
                        <div>
                            <label>Giờ mở cửa</label>
                            <input
                                type="time"
                                value={form.gioMoCua}
                                disabled={form.moCua24Gio}
                                onChange={(e) => setField("gioMoCua", e.target.value)}
                            />
                        </div>
                        <div>
                            <label>Giờ đóng cửa</label>
                            <input
                                type="time"
                                value={form.gioDongCua}
                                disabled={form.moCua24Gio}
                                onChange={(e) => setField("gioDongCua", e.target.value)}
                            />
                        </div>
                        <div className="cm-check">
                            <label>
                                <input
                                    type="checkbox"
                                    checked={form.moCua24Gio}
                                    onChange={(e) => setField("moCua24Gio", e.target.checked)}
                                />
                                Mở cửa 24/7
                            </label>
                        </div>
                    </div>

                    <label>Ghi chú thêm</label>
                    <textarea
                        rows={3}
                        value={form.moTa}
                        maxLength={2000}
                        onChange={(e) => setField("moTa", e.target.value)}
                        placeholder="Loại cổng sạc, các tiện ích xung quanh..."
                    />

                    {error && <div className="cm-error">{error}</div>}

                    <div className="cm-actions">
                        <Link to="/" className="cm-btn">Hủy</Link>
                        <button type="submit" className="cm-btn primary" disabled={sending}>
                            {sending ? "Đang gửi..." : "Gửi đề xuất"}
                        </button>
                    </div>
                </form>
            </main>
        </div>
    );
}

export default SuggestStation;