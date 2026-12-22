import React, { useEffect, useState } from "react";
import Navbar from "../components/Navbar";
import SyncTab from "./SyncTab";
import AccountsTab from "./AccountsTab";
import { useAuth } from "../context/AuthContext";
import {
    adminGetStats,
    adminGetProvinces,
    adminListStations,
    adminUpdateStation,
    adminReviewStations
} from "../../services/api";
import "../styles/Admin.css";

const PAGE_SIZE = 20;

const TYPE_LABEL = {
    TRAM_SAC: "⚡ Trạm sạc",
    TRAM_NHIEN_LIEU: "⛽ Nhiên liệu",
    TRAM_HON_HOP: "⚡⛽ Hỗn hợp"
};

const TYPE_KEY = {
    TRAM_SAC: "charging",
    TRAM_NHIEN_LIEU: "fuel",
    TRAM_HON_HOP: "hybrid"
};

const STATUS_LABEL = {
    CHO_DUYET: "Chờ duyệt",
    HOAT_DONG: "Đã duyệt",
    BI_TU_CHOI: "Đã từ chối",
    DONG_CUA: "Đóng cửa",
    BAO_TRI: "Bảo trì"
};

const SOURCE_LABEL = {
    NGUON_BEN_NGOAI: "OpenStreetMap",
    NGUOI_DUNG: "Người dùng",
    DOANH_NGHIEP: "Doanh nghiệp",
    QUAN_TRI: "Quản trị"
};

const ACTION_LABEL = {
    approve: "Đã duyệt",
    reject: "Đã từ chối",
    restore: "Đã khôi phục"
};

// Giờ trong database là giờ máy chủ nhưng bị gắn nhãn UTC, nên hiển thị theo UTC
const formatDate = (value) =>
    value
        ? new Date(value).toLocaleString("vi-VN", { timeZone: "UTC" })
        : "—";

// ======================================================
// TAB TỔNG QUAN
// ======================================================

function Overview({ onGoReview }) {
    const [stats, setStats] = useState(null);
    const [error, setError] = useState("");

    useEffect(() => {
        adminGetStats()
            .then((result) => setStats(result.data))
            .catch((err) => setError(err.message));
    }, []);

    if (error) return <div className="admin-error">{error}</div>;
    if (!stats) return <div className="admin-empty">Đang tải thống kê...</div>;

    const { stations, accounts, lastSync } = stats;
    const pending = stations.byStatus.CHO_DUYET || 0;

    return (
        <>
            <div className="admin-cards">
                <div className="admin-stat warn">
                    <span>Trạm chờ duyệt</span>
                    <strong>{pending.toLocaleString("vi-VN")}</strong>
                    {pending > 0 && (
                        <button type="button" onClick={onGoReview}>
                            Duyệt ngay →
                        </button>
                    )}
                </div>

                <div className="admin-stat">
                    <span>Trạm đã duyệt</span>
                    <strong>
                        {(stations.byStatus.HOAT_DONG || 0).toLocaleString("vi-VN")}
                    </strong>
                </div>

                <div className="admin-stat">
                    <span>Trạm bị từ chối</span>
                    <strong>
                        {(stations.byStatus.BI_TU_CHOI || 0).toLocaleString("vi-VN")}
                    </strong>
                </div>

                <div className="admin-stat">
                    <span>Tài khoản</span>
                    <strong>{accounts.total.toLocaleString("vi-VN")}</strong>
                </div>
            </div>

            <div className="admin-columns">
                <div className="admin-panel">
                    <h3>Theo loại trạm</h3>
                    {Object.entries(stations.byType).map(([key, count]) => (
                        <div className="admin-row" key={key}>
                            <span>{TYPE_LABEL[key] || key}</span>
                            <strong>{count.toLocaleString("vi-VN")}</strong>
                        </div>
                    ))}
                </div>

                <div className="admin-panel">
                    <h3>Theo nguồn dữ liệu</h3>
                    {Object.entries(stations.bySource).map(([key, count]) => (
                        <div className="admin-row" key={key}>
                            <span>{SOURCE_LABEL[key] || key}</span>
                            <strong>{count.toLocaleString("vi-VN")}</strong>
                        </div>
                    ))}
                </div>

                <div className="admin-panel">
                    <h3>Đồng bộ OpenStreetMap gần nhất</h3>

                    {lastSync ? (
                        <>
                            <div className="admin-row">
                                <span>Trạng thái</span>
                                <strong>{lastSync.TrangThai}</strong>
                            </div>
                            <div className="admin-row">
                                <span>Bắt đầu</span>
                                <strong>{formatDate(lastSync.BatDauLuc)}</strong>
                            </div>
                            <div className="admin-row">
                                <span>Kết thúc</span>
                                <strong>{formatDate(lastSync.KetThucLuc)}</strong>
                            </div>
                            <div className="admin-row">
                                <span>Đã đọc / thêm / lỗi</span>
                                <strong>
                                    {lastSync.SoBanGhiDoc} /{" "}
                                    {lastSync.SoBanGhiThem} /{" "}
                                    {lastSync.SoBanGhiLoi}
                                </strong>
                            </div>
                        </>
                    ) : (
                        <div className="admin-empty">Chưa có đợt đồng bộ nào.</div>
                    )}
                </div>
            </div>
        </>
    );
}

// ======================================================
// CỬA SỔ SỬA TRẠM
// ======================================================

function EditModal({ station, onClose, onSaved }) {
    const [form, setForm] = useState({
        Ten: station.Ten || "",
        DiaChi: station.DiaChi || "",
        TinhThanh: station.TinhThanh || "",
        QuanHuyen: station.QuanHuyen || "",
        PhuongXa: station.PhuongXa || "",
        SoDienThoai: station.SoDienThoai || "",
        GioMoCua: station.GioMoCua || "",
        GioDongCua: station.GioDongCua || "",
        MoCua24Gio: !!station.MoCua24Gio,
        loaiTram: TYPE_KEY[station.TenLoai] || "fuel"
    });

    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");

    const setField = (key, value) =>
        setForm((previous) => ({ ...previous, [key]: value }));

    const handleSave = async (event) => {
        event.preventDefault();
        setSaving(true);
        setError("");

        try {
            const result = await adminUpdateStation(station.MaTram, form);
            onSaved(result.data);
        } catch (err) {
            setError(err.message);
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="admin-modal-backdrop" onClick={onClose}>
            <form
                className="admin-modal"
                onClick={(e) => e.stopPropagation()}
                onSubmit={handleSave}
            >
                <h3>Sửa thông tin trạm</h3>

                <label>Tên trạm</label>
                <input
                    value={form.Ten}
                    onChange={(e) => setField("Ten", e.target.value)}
                    required
                />

                <label>Địa chỉ</label>
                <input
                    value={form.DiaChi}
                    onChange={(e) => setField("DiaChi", e.target.value)}
                    required
                />

                <div className="admin-grid-3">
                    <div>
                        <label>Tỉnh thành</label>
                        <input
                            value={form.TinhThanh}
                            onChange={(e) => setField("TinhThanh", e.target.value)}
                        />
                    </div>
                    <div>
                        <label>Quận huyện</label>
                        <input
                            value={form.QuanHuyen}
                            onChange={(e) => setField("QuanHuyen", e.target.value)}
                        />
                    </div>
                    <div>
                        <label>Phường xã</label>
                        <input
                            value={form.PhuongXa}
                            onChange={(e) => setField("PhuongXa", e.target.value)}
                        />
                    </div>
                </div>

                <div className="admin-grid-2">
                    <div>
                        <label>Loại trạm</label>
                        <select
                            value={form.loaiTram}
                            onChange={(e) => setField("loaiTram", e.target.value)}
                        >
                            <option value="charging">⚡ Trạm sạc</option>
                            <option value="fuel">⛽ Nhiên liệu</option>
                            <option value="hybrid">⚡⛽ Hỗn hợp</option>
                        </select>
                    </div>
                    <div>
                        <label>Số điện thoại</label>
                        <input
                            value={form.SoDienThoai}
                            onChange={(e) => setField("SoDienThoai", e.target.value)}
                        />
                    </div>
                </div>

                <div className="admin-grid-3">
                    <div>
                        <label>Giờ mở cửa</label>
                        <input
                            type="time"
                            value={form.GioMoCua}
                            disabled={form.MoCua24Gio}
                            onChange={(e) => setField("GioMoCua", e.target.value)}
                        />
                    </div>
                    <div>
                        <label>Giờ đóng cửa</label>
                        <input
                            type="time"
                            value={form.GioDongCua}
                            disabled={form.MoCua24Gio}
                            onChange={(e) => setField("GioDongCua", e.target.value)}
                        />
                    </div>
                    <div className="admin-check">
                        <label>
                            <input
                                type="checkbox"
                                checked={form.MoCua24Gio}
                                onChange={(e) =>
                                    setField("MoCua24Gio", e.target.checked)
                                }
                            />
                            Mở cửa 24/7
                        </label>
                    </div>
                </div>

                {error && <div className="admin-error">{error}</div>}

                <div className="admin-modal-actions">
                    <button type="button" className="btn" onClick={onClose}>
                        Hủy
                    </button>
                    <button type="submit" className="btn primary" disabled={saving}>
                        {saving ? "Đang lưu..." : "Lưu thay đổi"}
                    </button>
                </div>
            </form>
        </div>
    );
}

// ======================================================
// TAB DUYỆT TRẠM
// ======================================================

const DEFAULT_FILTERS = {
    status: "CHO_DUYET",
    source: "",
    type: "",
    province: "",
    named: "",
    hasAddress: "",
    keyword: ""
};

function ReviewTab() {
    const [filters, setFilters] = useState(DEFAULT_FILTERS);
    const [page, setPage] = useState(1);
    const [result, setResult] = useState({ rows: [], total: 0, totalPages: 1 });
    const [provinces, setProvinces] = useState([]);
    const [selected, setSelected] = useState([]);
    const [editing, setEditing] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [refreshTick, setRefreshTick] = useState(0);

    // Tải danh sách trạm (chờ 300ms sau lần gõ cuối, hủy yêu cầu cũ)
    useEffect(() => {
        const controller = new AbortController();

        const timer = setTimeout(async () => {
            setLoading(true);
            setError("");

            try {
                const response = await adminListStations(
                    { ...filters, page, limit: PAGE_SIZE },
                    controller.signal
                );

                setResult({
                    rows: response.data,
                    total: response.pagination.total,
                    totalPages: response.pagination.totalPages
                });
            } catch (err) {
                if (err.name !== "AbortError") setError(err.message);
            } finally {
                if (!controller.signal.aborted) setLoading(false);
            }
        }, 300);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [filters, page, refreshTick]);

    // Tải danh sách tỉnh thành theo trạng thái đang xem
    useEffect(() => {
        adminGetProvinces(filters.status)
            .then((response) => setProvinces(response.data))
            .catch(() => setProvinces([]));
    }, [filters.status, refreshTick]);

    const changeFilter = (key, value) => {
        setFilters((previous) => ({
            ...previous,
            [key]: value,
            // Đổi trạng thái thì danh sách tỉnh khác, bỏ lọc tỉnh cũ
            ...(key === "status" ? { province: "" } : {})
        }));
        setPage(1);
        setSelected([]);
        setNotice("");
    };

    const toggleOne = (id) =>
        setSelected((previous) =>
            previous.includes(id)
                ? previous.filter((item) => item !== id)
                : [...previous, id]
        );

    const pageIds = result.rows.map((row) => String(row.MaTram));
    const allOnPageSelected =
        pageIds.length > 0 && pageIds.every((id) => selected.includes(id));

    const toggleAllOnPage = () =>
        setSelected((previous) =>
            allOnPageSelected
                ? previous.filter((id) => !pageIds.includes(id))
                : [...new Set([...previous, ...pageIds])]
        );

    const runReview = async (body, confirmText) => {
        if (confirmText && !window.confirm(confirmText)) return;

        setBusy(true);
        setError("");
        setNotice("");

        try {
            const response = await adminReviewStations(body);

            setNotice(
                `${ACTION_LABEL[body.action]} ${response.affected.toLocaleString("vi-VN")} trạm.`
            );
            setSelected([]);
            setRefreshTick((tick) => tick + 1);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusy(false);
        }
    };

    const reviewIds = (action, ids) => runReview({ action, ids });

    const reviewAllFiltered = (action) => {
        const verb =
            action === "approve"
                ? "DUYỆT"
                : action === "reject"
                    ? "TỪ CHỐI"
                    : "KHÔI PHỤC";

        runReview(
            { action, filter: filters },
            `${verb} TẤT CẢ ${result.total.toLocaleString("vi-VN")} trạm đang lọc?\n\nHành động này áp dụng cho mọi trang, không chỉ trang đang xem.`
        );
    };

    const handleSaved = (updated) => {
        setResult((previous) => ({
            ...previous,
            rows: previous.rows.map((row) =>
                String(row.MaTram) === String(updated.MaTram) ? updated : row
            )
        }));
        setEditing(null);
        setNotice("Đã lưu thay đổi.");
    };

    const status = filters.status;

    return (
        <>
            {/* BỘ LỌC */}
            <div className="admin-filters">
                <select
                    value={status}
                    onChange={(e) => changeFilter("status", e.target.value)}
                >
                    <option value="CHO_DUYET">Chờ duyệt</option>
                    <option value="HOAT_DONG">Đã duyệt</option>
                    <option value="BI_TU_CHOI">Đã từ chối</option>
                </select>

                <select
                    value={filters.source}
                    onChange={(e) => changeFilter("source", e.target.value)}
                >
                    <option value="">Mọi nguồn</option>
                    <option value="NGUON_BEN_NGOAI">OpenStreetMap</option>
                    <option value="NGUOI_DUNG">Người dùng</option>
                    <option value="DOANH_NGHIEP">Doanh nghiệp</option>
                    <option value="QUAN_TRI">Quản trị</option>
                </select>

                <select
                    value={filters.type}
                    onChange={(e) => changeFilter("type", e.target.value)}
                >
                    <option value="">Mọi loại</option>
                    <option value="charging">⚡ Trạm sạc</option>
                    <option value="fuel">⛽ Nhiên liệu</option>
                    <option value="hybrid">⚡⛽ Hỗn hợp</option>
                </select>

                <select
                    value={filters.province}
                    onChange={(e) => changeFilter("province", e.target.value)}
                >
                    <option value="">Mọi tỉnh thành</option>
                    {provinces.map((province) => (
                        <option
                            key={province.name ?? "__none__"}
                            value={province.name ?? "__none__"}
                        >
                            {province.name ?? "(Chưa có tỉnh)"} ({province.count})
                        </option>
                    ))}
                </select>

                <select
                    value={filters.named}
                    onChange={(e) => changeFilter("named", e.target.value)}
                >
                    <option value="">Tên: tất cả</option>
                    <option value="1">Có tên thật</option>
                    <option value="0">Tên tự đặt (OSM #...)</option>
                </select>

                <select
                    value={filters.hasAddress}
                    onChange={(e) => changeFilter("hasAddress", e.target.value)}
                >
                    <option value="">Địa chỉ: tất cả</option>
                    <option value="1">Có địa chỉ</option>
                    <option value="0">Chưa có địa chỉ</option>
                </select>

                <input
                    type="search"
                    placeholder="Tìm theo tên, địa chỉ, tỉnh..."
                    value={filters.keyword}
                    onChange={(e) => changeFilter("keyword", e.target.value)}
                />
            </div>

            {/* THANH THAO TÁC HÀNG LOẠT */}
            <div className="admin-bulk">
                <span>
                    <strong>{result.total.toLocaleString("vi-VN")}</strong> trạm
                    phù hợp
                    {selected.length > 0 && <> · đã chọn {selected.length}</>}
                </span>

                <div className="admin-bulk-actions">
                    {status === "CHO_DUYET" && (
                        <>
                            <button
                                type="button"
                                className="btn primary"
                                disabled={busy || selected.length === 0}
                                onClick={() => reviewIds("approve", selected)}
                            >
                                ✓ Duyệt đã chọn
                            </button>

                            <button
                                type="button"
                                className="btn danger"
                                disabled={busy || selected.length === 0}
                                onClick={() => reviewIds("reject", selected)}
                            >
                                ✕ Từ chối đã chọn
                            </button>

                            <button
                                type="button"
                                className="btn"
                                disabled={busy || result.total === 0}
                                onClick={() => reviewAllFiltered("approve")}
                            >
                                Duyệt tất cả {result.total.toLocaleString("vi-VN")} kết quả lọc
                            </button>
                        </>
                    )}

                    {status === "BI_TU_CHOI" && (
                        <>
                            <button
                                type="button"
                                className="btn"
                                disabled={busy || selected.length === 0}
                                onClick={() => reviewIds("restore", selected)}
                            >
                                ↺ Khôi phục đã chọn
                            </button>

                            <button
                                type="button"
                                className="btn"
                                disabled={busy || result.total === 0}
                                onClick={() => reviewAllFiltered("restore")}
                            >
                                Khôi phục tất cả kết quả lọc
                            </button>
                        </>
                    )}
                </div>
            </div>

            {notice && <div className="admin-notice">{notice}</div>}
            {error && <div className="admin-error">{error}</div>}

            {/* BẢNG TRẠM */}
            <div className="admin-table-wrap">
                <table className="admin-table">
                    <thead>
                        <tr>
                            <th style={{ width: 36 }}>
                                {status !== "HOAT_DONG" && (
                                    <input
                                        type="checkbox"
                                        checked={allOnPageSelected}
                                        onChange={toggleAllOnPage}
                                    />
                                )}
                            </th>
                            <th>Trạm</th>
                            <th>Loại</th>
                            <th>Địa chỉ</th>
                            <th>Nguồn</th>
                            <th style={{ width: 210 }}>Thao tác</th>
                        </tr>
                    </thead>

                    <tbody>
                        {loading && result.rows.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="admin-empty">
                                    Đang tải...
                                </td>
                            </tr>
                        ) : result.rows.length === 0 ? (
                            <tr>
                                <td colSpan={6} className="admin-empty">
                                    Không có trạm nào phù hợp.
                                </td>
                            </tr>
                        ) : (
                            result.rows.map((row) => {
                                const id = String(row.MaTram);

                                return (
                                    <tr
                                        key={id}
                                        className={loading ? "dim" : ""}
                                    >
                                        <td>
                                            {status !== "HOAT_DONG" && (
                                                <input
                                                    type="checkbox"
                                                    checked={selected.includes(id)}
                                                    onChange={() => toggleOne(id)}
                                                />
                                            )}
                                        </td>

                                        <td>
                                            <strong>{row.Ten}</strong>
                                            <div className="admin-sub">
                                                #{id} · {row.ViDo}, {row.KinhDo}
                                                {row.OsmUrl && (
                                                    <>
                                                        {" · "}
                                                        <a
                                                            href={row.OsmUrl}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                        >
                                                            Xem trên OSM
                                                        </a>
                                                    </>
                                                )}
                                            </div>
                                        </td>

                                        <td>{TYPE_LABEL[row.TenLoai] || row.TenLoai}</td>

                                        <td>
                                            {row.DiaChi}
                                            <div className="admin-sub">
                                                {[row.PhuongXa, row.QuanHuyen, row.TinhThanh]
                                                    .filter(Boolean)
                                                    .join(", ") || "Chưa rõ khu vực"}
                                            </div>
                                        </td>

                                        <td>{SOURCE_LABEL[row.NguonTao] || row.NguonTao}</td>

                                        <td>
                                            <div className="admin-row-actions">
                                                <button
                                                    type="button"
                                                    className="btn small"
                                                    onClick={() => setEditing(row)}
                                                >
                                                    Sửa
                                                </button>

                                                {status === "CHO_DUYET" && (
                                                    <>
                                                        <button
                                                            type="button"
                                                            className="btn small primary"
                                                            disabled={busy}
                                                            onClick={() =>
                                                                reviewIds("approve", [id])
                                                            }
                                                        >
                                                            Duyệt
                                                        </button>
                                                        <button
                                                            type="button"
                                                            className="btn small danger"
                                                            disabled={busy}
                                                            onClick={() =>
                                                                reviewIds("reject", [id])
                                                            }
                                                        >
                                                            Từ chối
                                                        </button>
                                                    </>
                                                )}

                                                {status === "BI_TU_CHOI" && (
                                                    <button
                                                        type="button"
                                                        className="btn small"
                                                        disabled={busy}
                                                        onClick={() =>
                                                            reviewIds("restore", [id])
                                                        }
                                                    >
                                                        Khôi phục
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>

            {/* PHÂN TRANG */}
            <div className="admin-pager">
                <button
                    type="button"
                    className="btn small"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => p - 1)}
                >
                    ← Trước
                </button>

                <span>
                    Trang {page} / {result.totalPages}
                </span>

                <button
                    type="button"
                    className="btn small"
                    disabled={page >= result.totalPages}
                    onClick={() => setPage((p) => p + 1)}
                >
                    Sau →
                </button>
            </div>

            {editing && (
                <EditModal
                    station={editing}
                    onClose={() => setEditing(null)}
                    onSaved={handleSaved}
                />
            )}
        </>
    );
}

// ======================================================
// TRANG QUẢN TRỊ
// ======================================================

function Admin() {
    const { user } = useAuth();
    const [tab, setTab] = useState("overview");

    return (
        <div className="admin-page">
            <Navbar />

            <main className="admin-page-main">
                <div className="admin-title">
                    <div>
                        <h1>Trang quản trị</h1>
                        <p>
                            Xin chào <strong>{user.fullName}</strong> ·{" "}
                            {user.roles.join(", ")}
                        </p>
                    </div>
                </div>

                <div className="admin-tabs">
                    <button
                        type="button"
                        className={tab === "overview" ? "active" : ""}
                        onClick={() => setTab("overview")}
                    >
                        Tổng quan
                    </button>

                    <button
                        type="button"
                        className={tab === "review" ? "active" : ""}
                        onClick={() => setTab("review")}
                    >
                        Duyệt trạm
                    </button>

                    <button
                        type="button"
                        className={tab === "sync" ? "active" : ""}
                        onClick={() => setTab("sync")}
                    >
                        Đồng bộ OSM
                    </button>

                    <button
                        type="button"
                        className={tab === "accounts" ? "active" : ""}
                        onClick={() => setTab("accounts")}
                    >
                        Tài khoản
                    </button>
                </div>

                {tab === "overview" && (
                    <Overview onGoReview={() => setTab("review")} />
                )}
                {tab === "review" && <ReviewTab />}
                {tab === "sync" && <SyncTab />}
                {tab === "accounts" && <AccountsTab />}
            </main>
        </div>
    );
}

export default Admin;