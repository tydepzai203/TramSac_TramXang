import React, { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import { communityListFavorites, communitySetFavorite } from "../../services/api";
import "../styles/Community.css";

const TYPE_LABEL = {
    TRAM_SAC: "⚡ Trạm sạc",
    TRAM_NHIEN_LIEU: "⛽ Nhiên liệu",
    TRAM_HON_HOP: "⚡⛽ Hỗn hợp"
};

function Favorites() {
    const [items, setItems] = useState(null);
    const [error, setError] = useState("");

    useEffect(() => {
        communityListFavorites()
            .then((response) => setItems(response.data))
            .catch((err) => setError(err.message));
    }, []);

    const remove = async (id) => {
        try {
            await communitySetFavorite(id, false);
            setItems((previous) =>
                previous.filter((item) => String(item.MaTram) !== String(id))
            );
        } catch (err) {
            setError(err.message);
        }
    };

    return (
        <div className="cm-page">
            <Navbar />

            <main className="cm-main cm-narrow">
                <h1>Trạm yêu thích</h1>

                {error && <div className="cm-error">{error}</div>}

                {items === null ? (
                    <p className="cm-muted">Đang tải...</p>
                ) : items.length === 0 ? (
                    <div className="cm-card cm-center">
                        <p className="cm-muted">Bạn chưa lưu trạm nào.</p>
                        <Link to="/" className="cm-btn primary">Tìm trạm trên bản đồ</Link>
                    </div>
                ) : (
                    items.map((item) => (
                        <div className="cm-card cm-fav-item" key={item.MaTram}>
                            <div>
                                <Link to={`/tram/${item.MaTram}`}>
                                    <strong>{item.Ten}</strong>
                                </Link>

                                <div className="cm-muted">
                                    {TYPE_LABEL[item.TenLoai] || item.TenLoai} · {item.DiaChi}
                                </div>

                                {item.TongLuotDanhGia > 0 && (
                                    <div className="cm-muted">
                                        ★ {Number(item.DiemTrungBinh).toFixed(1)} ({item.TongLuotDanhGia})
                                    </div>
                                )}
                            </div>

                            <button
                                type="button"
                                className="cm-btn small"
                                onClick={() => remove(item.MaTram)}
                            >
                                Bỏ lưu
                            </button>
                        </div>
                    ))
                )}
            </main>
        </div>
    );
}

export default Favorites;