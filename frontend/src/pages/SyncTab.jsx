import React, { useCallback, useEffect, useState } from "react";
import { adminListSyncs, adminStartSync } from "../../services/api";

const STATUS_LABEL = {
    DANG_CHAY: "Đang chạy",
    HOAN_TAT: "Hoàn tất",
    HOAN_TAT_MOT_PHAN: "Hoàn tất một phần",
    HOAT_DONG_MOT_PHAN: "Hoàn tất một phần",
    THAT_BAI: "Thất bại"
};

const REGION_LABEL = {
    caolanh: "Cao Lãnh",
    vietnam: "Cả nước"
};

// Giờ trong database là giờ máy chủ nhưng bị gắn nhãn UTC, nên hiển thị theo UTC
const formatDate = (value) =>
    value
        ? new Date(value).toLocaleString("vi-VN", { timeZone: "UTC" })
        : "—";

function SyncTab() {
    const [syncs, setSyncs] = useState([]);
    const [running, setRunning] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");

    const load = useCallback(async () => {
        try {
            const response = await adminListSyncs();
            setSyncs(response.data);
            setRunning(response.running);
        } catch (err) {
            setError(err.message);
        }
    }, []);

    // Tải lần đầu, rồi tự làm mới mỗi 5 giây khi đang có đợt chạy
    useEffect(() => {
        load();
    }, [load]);

    useEffect(() => {
        if (!running) return undefined;

        const timer = setInterval(load, 5000);
        return () => clearInterval(timer);
    }, [running, load]);

    const start = async (region) => {
        if (
            region === "vietnam" &&
            !window.confirm(
                "Đồng bộ CẢ NƯỚC mất vài giờ và gọi máy chủ Overpass rất nhiều lần. Chỉ nên chạy lúc đêm. Tiếp tục?"
            )
        ) {
            return;
        }

        setBusy(true);
        setError("");
        setNotice("");

        try {
            const response = await adminStartSync(region);
            setNotice(response.message);
            await load();
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <div className="admin-panel" style={{ marginBottom: 14 }}>
                <h3>Đồng bộ dữ liệu từ OpenStreetMap</h3>

                <p className="admin-sub" style={{ marginBottom: 12 }}>
                    Trạm mới sẽ vào mục <strong>Chờ duyệt</strong>. Trạm đã duyệt
                    hoặc đã sửa tay sẽ không bị ghi đè.
                </p>

                <div className="admin-bulk-actions">
                    <button
                        type="button"
                        className="btn primary"
                        disabled={busy || running}
                        onClick={() => start("caolanh")}
                    >
                        Đồng bộ thử: Cao Lãnh
                    </button>

                    <button
                        type="button"
                        className="btn"
                        disabled={busy || running}
                        onClick={() => start("vietnam")}
                    >
                        Đồng bộ cả nước
                    </button>

                    <button
                        type="button"
                        className="btn"
                        onClick={load}
                    >
                        ↻ Làm mới
                    </button>
                </div>

                {running && (
                    <div className="admin-notice" style={{ marginTop: 12 }}>
                        Đang có một đợt đồng bộ chạy. Bảng bên dưới tự cập nhật
                        mỗi 5 giây.
                    </div>
                )}
            </div>

            {notice && <div className="admin-notice">{notice}</div>}
            {error && <div className="admin-error">{error}</div>}

            <div className="admin-table-wrap">
                <table className="admin-table">
                    <thead>
                        <tr>
                            <th>Đợt</th>
                            <th>Khu vực</th>
                            <th>Trạng thái</th>
                            <th>Bắt đầu</th>
                            <th>Kết thúc</th>
                            <th>Đọc</th>
                            <th>Thêm</th>
                            <th>Cập nhật</th>
                            <th>Lỗi</th>
                        </tr>
                    </thead>

                    <tbody>
                        {syncs.length === 0 ? (
                            <tr>
                                <td colSpan={9} className="admin-empty">
                                    Chưa có đợt đồng bộ nào.
                                </td>
                            </tr>
                        ) : (
                            syncs.map((item) => (
                                <tr key={item.MaDotDongBo}>
                                    <td>#{item.MaDotDongBo}</td>
                                    <td>
                                        {REGION_LABEL[item.KhuVuc] ||
                                            item.KhuVuc ||
                                            "—"}
                                    </td>
                                    <td>
                                        <strong>
                                            {item.DangChay
                                                ? "Đang chạy..."
                                                : item.TrangThai === "DANG_CHAY"
                                                    ? "Bị gián đoạn"
                                                    : STATUS_LABEL[item.TrangThai] ||
                                                      item.TrangThai}
                                        </strong>
                                    </td>
                                    <td>{formatDate(item.BatDauLuc)}</td>
                                    <td>{formatDate(item.KetThucLuc)}</td>
                                    <td>{item.SoBanGhiDoc ?? 0}</td>
                                    <td>{item.SoBanGhiThem ?? 0}</td>
                                    <td>{item.SoBanGhiCapNhat ?? 0}</td>
                                    <td>{item.SoBanGhiLoi ?? 0}</td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>
        </>
    );
}

export default SyncTab;