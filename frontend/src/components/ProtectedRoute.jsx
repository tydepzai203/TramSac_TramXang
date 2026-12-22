import React from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import "../styles/Login.css";

// Chặn trang với người chưa đăng nhập hoặc không đủ vai trò.
// Dùng: <ProtectedRoute roles={["QUAN_TRI_VIEN"]}><Admin /></ProtectedRoute>
function ProtectedRoute({ roles, children }) {
    const { user, loading } = useAuth();
    const location = useLocation();

    if (loading) {
        return (
            <div className="auth-loading">Đang kiểm tra đăng nhập...</div>
        );
    }

    if (!user) {
        return (
            <Navigate
                to="/login"
                replace
                state={{ from: location.pathname }}
            />
        );
    }

    if (roles?.length && !roles.some((role) => user.roles.includes(role))) {
        return (
            <div className="auth-forbidden">
                <h2>Bạn không có quyền truy cập trang này</h2>
                <Link to="/">← Về trang chủ</Link>
            </div>
        );
    }

    return children;
}

export default ProtectedRoute;