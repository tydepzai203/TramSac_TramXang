import React, { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { MapContainer, TileLayer, CircleMarker } from "react-leaflet";
import Navbar from "../components/Navbar";
import { useAuth } from "../context/AuthContext";
import {
    communityGetStation,
    communityGetReviews,
    communityGetMine,
    communitySaveReview,
    communityDeleteReview,
    communitySetFavorite
} from "../../services/api";
import "../styles/Community.css";

const TYPE_LABEL = {
    TRAM_SAC: "⚡ Trạm sạc",
    TRAM_NHIEN_LIEU: "⛽ Trạm nhiên liệu",
    TRAM_HON_HOP: "⚡⛽ Trạm hỗn hợp"
};

const formatDate = (value) =>
    value
        ? new Date(value).toLocaleDateString("vi-VN", { timeZone: "UTC" })
        : "";

const stars = (value) =>
    "★".repeat(Math.round(value)) + "☆".repeat(5 - Math.round(value));

function StarPicker({ value, onChange }) {
    return (
        <div className="cm-star-picker">
            {[1, 2, 3, 4, 5].map((n) => (
                <button
                    key={n}
                    type="button"
                    className={n <= value ? "on" : ""}
                    onClick={() => onChange(n)}
                    aria-label={`${n} sao`}
                >
                    ★
                </button>
            ))}
        </div>
    );
}

function StationPage() {
    const { id } = useParams();
    const { user } = useAuth();

    const [station, setStation] = useState(null);
    const [error, setError] = useState("");

    const [summary, setSummary] = useState({
        count: 0,
        average: 0,
        distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }
    });
    const [reviews, setReviews] = useState([]);
    const [reviewPage, setReviewPage] = useState(1);
    const [reviewPages, setReviewPages] = useState(1);

    const [favorite, setFavorite] = useState(false);
    const [score, setScore] = useState(0);
    const [comment, setComment] = useState("");
    const [hasReview, setHasReview] = useState(false);
    const [hidden, setHidden] = useState(false);
    const [saving, setSaving] = useState(false);
    const [notice, setNotice] = useState("");
    const [formError, setFormError] = useState("");

    const loadReviews = useCallback(
        async (page = 1) => {
            const response = await communityGetReviews(id, page);

            setSummary(response.summary);
            setReviewPages(response.pagination.totalPages);
            setReviewPage(page);
            setReviews((previous) =>
                page === 1 ? response.data : [...previous, ...response.data]
            );
        },
        [id]
    );

    // Tải thông tin trạm và đánh giá
    useEffect(() => {
        setStation(null);
        setError("");

        communityGetStation(id)
            .then((response) => setStation(response.data))
            .catch((err) => setError(err.message));

        loadReviews(1).catch(() => {});
    }, [id, loadReviews]);

    // Tải dữ liệu riêng của người đăng nhập
    useEffect(() => {
        if (!user) {
            setFavorite(false);
            setHasReview(false);
            setScore(0);
            setComment("");
            return;
        }

        communityGetMine(id)
            .then((response) => {
                const { review, favorite: fav } = response.data;

                setFavorite(fav);
                setHasReview(!!review);
                setHidden(!!review?.hidden);
                setScore(review?.score || 0);
                setComment(review?.comment || "");
            })
            .catch(() => {});
    }, [id, user]);

    const toggleFavorite = async () => {
        const next = !favorite;
        setFavorite(next);

        try {
            await communitySetFavorite(id, next);
        } catch (err) {
            setFavorite(!next);
            setFormError(err.message);
        }
    };

    const submitReview = async (event) => {
        event.preventDefault();
        setFormError("");
        setNotice("");

        if (score < 1) {
            setFormError("Hãy chọn số sao.");
            return;
        }

        setSaving(true);

        try {
            await communitySaveReview(id, score, comment);
            setHasReview(true);
            setNotice("Đã lưu đánh giá của bạn.");
            await loadReviews(1);
        } catch (err) {
            setFormError(err.message);
        } finally {
            setSaving(false);
        }
    };

    const removeReview = async () => {
        if (!window.confirm("Xóa đánh giá của bạn?")) return;

        setFormError("");
        setNotice("");

        try {
            await communityDeleteReview(id);
            setHasReview(false);
            setScore(0);
            setComment("");
            setNotice("Đã xóa đánh giá.");
            await loadReviews(1);
        } catch (err) {
            setFormError(err.message);
        }
    };

    if (error) {
        return (
            <div className="cm-page">
                <Navbar />
                <main className="cm-main cm-narrow">
                    <div className="cm-card cm-center">
                        <h2>{error}</h2>
                        <Link to="/" className="cm-btn primary">Về bản đồ</Link>
                    </div>
                </main>
            </div>
        );
    }

    if (!station) {
        return (
            <div className="cm-page">
                <Navbar />
                <main className="cm-main cm-narrow">
                    <p className="cm-muted">Đang tải...</p>
                </main>
            </div>
        );
    }

    const position = [station.ViDo, station.KinhDo];

    const hours = station.MoCua24Gio
        ? "Mở cửa 24/7"
        : station.GioMoCua && station.GioDongCua
            ? `${station.GioMoCua} – ${station.GioDongCua}`
            : "Chưa có thông tin";

    const area = [station.PhuongXa, station.QuanHuyen, station.TinhThanh]
        .filter(Boolean)
        .join(", ");

    const maxBar = Math.max(1, ...Object.values(summary.distribution));

    return (
        <div className="cm-page">
            <Navbar />

            <main className="cm-main cm-narrow">
                <Link to="/" className="cm-back">← Về bản đồ</Link>

                <div className="cm-card">
                    {station.AnhDaiDien && (
                        <img
                            className="cm-cover"
                            src={station.AnhDaiDien}
                            alt={station.Ten}
                        />
                    )}

                    <div className="cm-row-between">
                        <div>
                            <span className="cm-badge">
                                {TYPE_LABEL[station.TenLoai] || station.TenLoai}
                            </span>

                            {station.TrangThai === "CHO_DUYET" && (
                                <span className="cm-badge warn">Chưa xác minh</span>
                            )}

                            <h1>{station.Ten}</h1>
                        </div>

                        {user && (
                            <button
                                type="button"
                                className={`cm-fav ${favorite ? "on" : ""}`}
                                onClick={toggleFavorite}
                            >
                                {favorite ? "♥ Đã lưu" : "♡ Lưu trạm"}
                            </button>
                        )}
                    </div>

                    <div className="cm-rating-line">
                        <span className="cm-stars">{stars(summary.average)}</span>{" "}
                        <strong>{summary.count ? summary.average : "Chưa có"}</strong>{" "}
                        <span className="cm-muted">({summary.count} đánh giá)</span>
                    </div>

                    <div className="cm-info">
                        <p><strong>Địa chỉ:</strong> {station.DiaChi}</p>
                        {area && <p><strong>Khu vực:</strong> {area}</p>}
                        <p><strong>Giờ hoạt động:</strong> {hours}</p>
                        {station.SoDienThoai && (
                            <p>
                                <strong>Điện thoại:</strong>{" "}
                                <a href={`tel:${station.SoDienThoai}`}>{station.SoDienThoai}</a>
                            </p>
                        )}
                        {station.MoTa && <p>{station.MoTa}</p>}
                    </div>

                    <div className="cm-map-box small">
                        <MapContainer
                            center={position}
                            zoom={16}
                            style={{ height: "100%", width: "100%" }}
                            scrollWheelZoom={false}
                        >
                            <TileLayer
                                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                            />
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
                        </MapContainer>
                    </div>

                    <div className="cm-actions">
                        <a
                            className="cm-btn primary"
                            target="_blank"
                            rel="noopener noreferrer"
                            href={`https://www.google.com/maps/dir/?api=1&destination=${station.ViDo},${station.KinhDo}`}
                        >
                            Chỉ đường
                        </a>

                        {station.OsmUrl && (
                            <a
                                className="cm-btn"
                                target="_blank"
                                rel="noopener noreferrer"
                                href={station.OsmUrl}
                            >
                                Xem trên OpenStreetMap
                            </a>
                        )}
                    </div>
                </div>

                {/* ĐÁNH GIÁ */}
                <div className="cm-card">
                    <h2>Đánh giá</h2>

                    {summary.count > 0 && (
                        <div className="cm-bars">
                            {[5, 4, 3, 2, 1].map((n) => (
                                <div className="cm-bar-row" key={n}>
                                    <span>{n} ★</span>
                                    <div className="cm-bar">
                                        <div
                                            style={{
                                                width: `${(summary.distribution[n] / maxBar) * 100}%`
                                            }}
                                        />
                                    </div>
                                    <span className="cm-muted">{summary.distribution[n]}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {user ? (
                        <form className="cm-review-form" onSubmit={submitReview}>
                            <h3>{hasReview ? "Đánh giá của bạn" : "Viết đánh giá"}</h3>

                            {hidden && (
                                <div className="cm-error">
                                    Đánh giá của bạn đang bị quản trị viên ẩn.
                                </div>
                            )}

                            <StarPicker value={score} onChange={setScore} />

                            <textarea
                                rows={3}
                                maxLength={2000}
                                value={comment}
                                onChange={(e) => setComment(e.target.value)}
                                placeholder="Chia sẻ trải nghiệm của bạn (không bắt buộc)"
                            />

                            {notice && <div className="cm-notice">{notice}</div>}
                            {formError && <div className="cm-error">{formError}</div>}

                            <div className="cm-actions">
                                {hasReview && (
                                    <button
                                        type="button"
                                        className="cm-btn danger"
                                        onClick={removeReview}
                                    >
                                        Xóa
                                    </button>
                                )}

                                <button
                                    type="submit"
                                    className="cm-btn primary"
                                    disabled={saving}
                                >
                                    {saving
                                        ? "Đang lưu..."
                                        : hasReview ? "Cập nhật" : "Gửi đánh giá"}
                                </button>
                            </div>
                        </form>
                    ) : (
                        <p className="cm-muted">
                            <Link to="/login">Đăng nhập</Link> để đánh giá và lưu trạm.
                        </p>
                    )}

                    <div className="cm-review-list">
                        {reviews.length === 0 ? (
                            <p className="cm-muted">Chưa có đánh giá nào.</p>
                        ) : (
                            reviews.map((review) => (
                                <div className="cm-review" key={review.MaDanhGia}>
                                    <div className="cm-row-between">
                                        <strong>{review.TenNguoi}</strong>
                                        <span className="cm-muted">
                                            {formatDate(review.NgayCapNhat || review.NgayTao)}
                                        </span>
                                    </div>

                                    <span className="cm-stars">{stars(review.DiemSo)}</span>

                                    {review.BinhLuan && <p>{review.BinhLuan}</p>}
                                </div>
                            ))
                        )}
                    </div>

                    {reviewPage < reviewPages && (
                        <div className="cm-center-row">
                            <button
                                type="button"
                                className="cm-btn"
                                onClick={() => loadReviews(reviewPage + 1)}
                            >
                                Xem thêm đánh giá
                            </button>
                        </div>
                    )}
                </div>

                <p className="cm-muted cm-center">
                    Dữ liệu bản đồ © OpenStreetMap contributors
                </p>
            </main>
        </div>
    );
}

export default StationPage;