import React, { useEffect, useState } from "react";
import { useAuth } from "../context/AuthContext";
import {
    adminListAccounts,
    adminListRoles,
    adminSetAccountStatus,
    adminSetAccountRoles
} from "../../services/api";

const PAGE_SIZE = 20;

const ROLE_LABEL = {
    QUAN_TRI_VIEN: "Quản trị viên",
    NGUOI_DUNG: "Người dùng",
    CHU_DOANH_NGHIEP: "Chủ doanh nghiệp",
    NHAN_VIEN_TRAM: "Nhân viên trạm"
};

const LOCKED = "BI_KHOA";
const ACTIVE = "HOAT_DONG";

// Giờ trong database là giờ máy chủ nhưng bị gắn nhãn UTC, nên hiển thị theo UTC
const formatDate = (value) =>
    value
        ? new Date(value).toLocaleString("vi-VN", { timeZone: "UTC" })
        : "—";

function RolesModal({ account, roles, onClose, onSaved }) {
    const [selected, setSelected] = useState(account.VaiTro);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");

    const toggle = (name) =>
        setSelected((previous) =>
            previous.includes(name)
                ? previous.filter((item) => item !== name)
                : [...previous, name]
        );

    const handleSave = async (event) => {
        event.preventDefault();
        setSaving(true);
        setError("");

        try {
            await adminSetAccountRoles(account.MaTaiKhoan, selected);
            onSaved();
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
                <h3>Phân quyền: {account.TenDangNhap}</h3>

                {roles.map((role) => (
                    <div className="admin-check" key={role.MaVaiTro}>
                        <label>
                            <input
                                type="checkbox"
                                checked={selected.includes(role.TenVaiTro)}
                                onChange={() => toggle(role.TenVaiTro)}
                            />
                            <span>
                                <strong>
                                    {ROLE_LABEL[role.TenVaiTro] || role.TenVaiTro}
                                </strong>
                                {role.MoTa && (
                                    <span className="admin-sub"> · {role.MoTa}</span>
                                )}
                            </span>
                        </label>
                    </div>
                ))}

                {error && <div className="admin-error">{error}</div>}

                <div className="admin-modal-actions">
                    <button type="button" className="btn" onClick={onClose}>
                        Hủy
                    </button>
                    <button
                        type="submit"
                        className="btn primary"
                        disabled={saving || selected.length === 0}
                    >
                        {saving ? "Đang lưu..." : "Lưu vai trò"}
                    </button>
                </div>
            </form>
        </div>
    );
}

function AccountsTab() {
    const { user } = useAuth();

    const [filters, setFilters] = useState({ keyword: "", status: "", role: "" });
    const [page, setPage] = useState(1);
    const [result, setResult] = useState({ rows: [], total: 0, totalPages: 1 });
    const [roles, setRoles] = useState([]);
    const [editing, setEditing] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busyId, setBusyId] = useState(null);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [refreshTick, setRefreshTick] = useState(0);

    useEffect(() => {
        adminListRoles()
            .then((response) => setRoles(response.data))
            .catch(() => setRoles([]));
    }, []);

    useEffect(() => {
        const controller = new AbortController();

        const timer = setTimeout(async () => {
            setLoading(true);
            setError("");

            try {
                const response = await adminListAccounts(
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

    const changeFilter = (key, value) => {
        setFilters((previous) => ({ ...previous, [key]: value }));
        setPage(1);
        setNotice("");
    };

    const toggleLock = async (account) => {
        const locking = account.TrangThai !== LOCKED;

        if (
            locking &&
            !window.confirm(`Khóa tài khoản "${account.TenDangNhap}"? Người này sẽ bị đăng xuất.`)
        ) {
            return;
        }

        setBusyId(account.MaTaiKhoan);
        setError("");
        setNotice("");

        try {
            const response = await adminSetAccountStatus(
                account.MaTaiKhoan,
                locking ? LOCKED : ACTIVE
            );

            setNotice(response.message);
            setRefreshTick((tick) => tick + 1);
        } catch (err) {
            setError(err.message);
        } finally {
            setBusyId(null);
        }
    };

    return (
        <>
            <div className="admin-filters">
                <select
                    value={filters.status}
                    onChange={(e) => changeFilter("status", e.target.value)}
                >
                    <option value="">Mọi trạng thái</option>
                    <option value={ACTIVE}>Đang hoạt động</option>
                    <option value={LOCKED}>Bị khóa</option>
                </select>

                <select
                    value={filters.role}
                    onChange={(e) => changeFilter("role", e.target.value)}
                >
                    <option value="">Mọi vai trò</option>
                    {roles.map((role) => (
                        <option key={role.MaVaiTro} value={role.TenVaiTro}>
                            {ROLE_LABEL[role.TenVaiTro] || role.TenVaiTro}
                        </option>
                    ))}
                </select>

                <input
                    type="search"
                    placeholder="Tìm theo email, tên đăng nhập, họ tên..."
                    value={filters.keyword}
                    onChange={(e) => changeFilter("keyword", e.target.value)}
                />
            </div>

            <div className="admin-bulk">
                <span>
                    <strong>{result.total.toLocaleString("vi-VN")}</strong> tài khoản
                </span>
            </div>

            {notice && <div className="admin-notice">{notice}</div>}
            {error && <div className="admin-error">{error}</div>}

            <div className="admin-table-wrap">
                <table className="admin-table">
                    <thead>
                        <tr>
                            <th>Tài khoản</th>
                            <th>Vai trò</th>
                            <th>Trạng thái</th>
                            <th>Đăng nhập cuối</th>
                            <th style={{ width: 200 }}>Thao tác</th>
                        </tr>
                    </thead>

                    <tbody>
                        {loading && result.rows.length === 0 ? (
                            <tr>
                                <td colSpan={5} className="admin-empty">
                                    Đang tải...
                                </td>
                            </tr>
                        ) : result.rows.length === 0 ? (
                            <tr>
                                <td colSpan={5} className="admin-empty">
                                    Không có tài khoản nào.
                                </td>
                            </tr>
                        ) : (
                            result.rows.map((account) => {
                                const isMe =
                                    String(account.MaTaiKhoan) === String(user.id);
                                const locked = account.TrangThai === LOCKED;

                                return (
                                    <tr
                                        key={account.MaTaiKhoan}
                                        className={loading ? "dim" : ""}
                                    >
                                        <td>
                                            <strong>{account.HoTen || account.TenDangNhap}</strong>
                                            {isMe && " (bạn)"}
                                            <div className="admin-sub">
                                                @{account.TenDangNhap} · {account.Email}
                                            </div>
                                        </td>

                                        <td>
                                            {account.VaiTro.length
                                                ? account.VaiTro
                                                    .map((name) => ROLE_LABEL[name] || name)
                                                    .join(", ")
                                                : "—"}
                                        </td>

                                        <td>
                                            <strong
                                                style={{
                                                    color: locked ? "#b4472c" : "#4d7a2c"
                                                }}
                                            >
                                                {locked ? "Bị khóa" : "Hoạt động"}
                                            </strong>
                                        </td>

                                        <td>{formatDate(account.LanDangNhapCuoi)}</td>

                                        <td>
                                            <div className="admin-row-actions">
                                                <button
                                                    type="button"
                                                    className="btn small"
                                                    disabled={isMe}
                                                    onClick={() => setEditing(account)}
                                                >
                                                    Vai trò
                                                </button>

                                                <button
                                                    type="button"
                                                    className={`btn small ${locked ? "" : "danger"}`}
                                                    disabled={isMe || busyId === account.MaTaiKhoan}
                                                    onClick={() => toggleLock(account)}
                                                >
                                                    {locked ? "Mở khóa" : "Khóa"}
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                );
                            })
                        )}
                    </tbody>
                </table>
            </div>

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
                <RolesModal
                    account={editing}
                    roles={roles}
                    onClose={() => setEditing(null)}
                    onSaved={() => {
                        setEditing(null);
                        setNotice("Đã cập nhật vai trò.");
                        setRefreshTick((tick) => tick + 1);
                    }}
                />
            )}
        </>
    );
}

export default AccountsTab;