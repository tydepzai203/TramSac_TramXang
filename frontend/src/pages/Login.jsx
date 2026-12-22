import React, { useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import Navbar from "../components/Navbar";
import { useAuth } from "../context/AuthContext";
import "../styles/Login.css";

function Login() {
    const { user, login, register } = useAuth();
    const navigate = useNavigate();
    const location = useLocation();

    const [mode, setMode] = useState("login");
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);

    const [identifier, setIdentifier] = useState("");
    const [password, setPassword] = useState("");

    const [email, setEmail] = useState("");
    const [username, setUsername] = useState("");
    const [fullName, setFullName] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");

    // Đã đăng nhập thì không cần ở trang này
    if (user) {
        return <Navigate to="/" replace />;
    }

    const redirectTo = location.state?.from || "/";

    const switchMode = (nextMode) => {
        setMode(nextMode);
        setError("");
    };

    const handleSubmit = async (event) => {
        event.preventDefault();
        setError("");

        if (mode === "register" && password !== confirmPassword) {
            setError("Mật khẩu nhập lại không khớp.");
            return;
        }

        setSubmitting(true);

        try {
            if (mode === "login") {
                await login(identifier.trim(), password);
            } else {
                await register({
                    email: email.trim(),
                    username: username.trim(),
                    fullName: fullName.trim(),
                    password
                });
            }

            navigate(redirectTo, { replace: true });
        } catch (err) {
            setError(err.message || "Có lỗi xảy ra. Vui lòng thử lại.");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="auth-page">
            <Navbar />

            <main className="auth-main">
                <div className="auth-card">
                    <div className="auth-tabs">
                        <button
                            type="button"
                            className={mode === "login" ? "active" : ""}
                            onClick={() => switchMode("login")}
                        >
                            Đăng nhập
                        </button>

                        <button
                            type="button"
                            className={mode === "register" ? "active" : ""}
                            onClick={() => switchMode("register")}
                        >
                            Đăng ký
                        </button>
                    </div>

                    <h1>
                        {mode === "login"
                            ? "Chào mừng trở lại"
                            : "Tạo tài khoản mới"}
                    </h1>

                    <p className="auth-sub">
                        {mode === "login"
                            ? "Đăng nhập để lưu trạm yêu thích, đánh giá và đề xuất trạm mới."
                            : "Đăng ký miễn phí để lưu trạm yêu thích và đánh giá trạm."}
                    </p>

                    <form onSubmit={handleSubmit}>
                        {mode === "login" ? (
                            <div className="auth-field">
                                <label htmlFor="identifier">
                                    EMAIL HOẶC TÊN ĐĂNG NHẬP
                                </label>
                                <input
                                    id="identifier"
                                    type="text"
                                    autoComplete="username"
                                    value={identifier}
                                    onChange={(e) =>
                                        setIdentifier(e.target.value)
                                    }
                                    required
                                />
                            </div>
                        ) : (
                            <>
                                <div className="auth-field">
                                    <label htmlFor="fullName">HỌ TÊN</label>
                                    <input
                                        id="fullName"
                                        type="text"
                                        autoComplete="name"
                                        value={fullName}
                                        onChange={(e) =>
                                            setFullName(e.target.value)
                                        }
                                        required
                                    />
                                </div>

                                <div className="auth-field">
                                    <label htmlFor="email">EMAIL</label>
                                    <input
                                        id="email"
                                        type="email"
                                        autoComplete="email"
                                        value={email}
                                        onChange={(e) =>
                                            setEmail(e.target.value)
                                        }
                                        required
                                    />
                                </div>

                                <div className="auth-field">
                                    <label htmlFor="username">
                                        TÊN ĐĂNG NHẬP
                                    </label>
                                    <input
                                        id="username"
                                        type="text"
                                        autoComplete="username"
                                        value={username}
                                        onChange={(e) =>
                                            setUsername(e.target.value)
                                        }
                                        required
                                    />
                                    <div className="auth-hint">
                                        3-30 ký tự: chữ, số, dấu chấm hoặc
                                        gạch dưới.
                                    </div>
                                </div>
                            </>
                        )}

                        <div className="auth-field">
                            <label htmlFor="password">MẬT KHẨU</label>
                            <input
                                id="password"
                                type="password"
                                autoComplete={
                                    mode === "login"
                                        ? "current-password"
                                        : "new-password"
                                }
                                value={password}
                                onChange={(e) => setPassword(e.target.value)}
                                required
                            />
                            {mode === "register" && (
                                <div className="auth-hint">
                                    Ít nhất 8 ký tự, gồm cả chữ và số.
                                </div>
                            )}
                        </div>

                        {mode === "register" && (
                            <div className="auth-field">
                                <label htmlFor="confirmPassword">
                                    NHẬP LẠI MẬT KHẨU
                                </label>
                                <input
                                    id="confirmPassword"
                                    type="password"
                                    autoComplete="new-password"
                                    value={confirmPassword}
                                    onChange={(e) =>
                                        setConfirmPassword(e.target.value)
                                    }
                                    required
                                />
                            </div>
                        )}

                        {error && <div className="auth-error">{error}</div>}

                        <button
                            type="submit"
                            className="auth-submit"
                            disabled={submitting}
                        >
                            {submitting
                                ? "Vui lòng chờ..."
                                : mode === "login"
                                    ? "Đăng nhập"
                                    : "Tạo tài khoản"}
                        </button>
                    </form>
                </div>
            </main>
        </div>
    );
}

export default Login;