import React from "react";
import { Link, useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import "../styles/Home.css";

function Navbar() {
    const { user, isAdmin, logout } = useAuth();
    const navigate = useNavigate();

    const handleLogout = async () => {
        await logout();
        navigate("/");
    };

    return (
        <header className="home-header">
            <Link to="/" className="home-logo">
                <div className="logo-icon">⚡</div>
                <span>
                    EV<span>Connect</span>
                </span>
            </Link>

            <nav className="home-nav">
                <a href="/#home">Trang chủ</a>
                <a href="/#search">Tìm kiếm trạm</a>
                <a href="/#features">Giới thiệu</a>
                {user && (
                    <>
                        <Link to="/de-xuat-tram">Đề xuất trạm</Link>
                        <Link to="/yeu-thich">Yêu thích</Link>
                    </>
                )}
            </nav>

            <div className="header-actions">
                {user ? (
                    <>
                        <span className="user-chip">
                            👤 {user.fullName || user.username}
                        </span>

                        {isAdmin && (
                            <Link className="header-login" to="/admin">
                                Quản trị
                            </Link>
                        )}

                        <button
                            className="header-login"
                            type="button"
                            onClick={handleLogout}
                        >
                            Đăng xuất
                        </button>
                    </>
                ) : (
                    <>
                        <span className="guest-label">
                            <span></span> Khách truy cập
                        </span>

                        <Link className="header-login" to="/login">
                            Đăng nhập
                        </Link>
                    </>
                )}
            </div>
        </header>
    );
}

export default Navbar;