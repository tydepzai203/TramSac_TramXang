import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState
} from "react";
import {
    getToken,
    setToken,
    loginRequest,
    registerRequest,
    logoutRequest,
    getMe
} from "../../services/api";

const AuthContext = createContext(null);

const ADMIN_ROLE = "QUAN_TRI_VIEN";

export function AuthProvider({ children }) {
    const [user, setUser] = useState(null);

    // Có token lưu sẵn thì phải kiểm tra với máy chủ trước khi biết đã đăng nhập hay chưa
    const [loading, setLoading] = useState(() => !!getToken());

    useEffect(() => {
        if (!getToken()) {
            setLoading(false);
            return;
        }

        let cancelled = false;

        getMe()
            .then((result) => {
                if (!cancelled) setUser(result.data);
            })
            .catch((error) => {
                // Token hết hạn hoặc bị thu hồi
                if (error.status === 401) setToken(null);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, []);

    const login = useCallback(async (identifier, password) => {
        const result = await loginRequest(identifier, password);

        setToken(result.token);
        setUser(result.user);

        return result.user;
    }, []);

    const register = useCallback(async (form) => {
        const result = await registerRequest(form);

        setToken(result.token);
        setUser(result.user);

        return result.user;
    }, []);

    const logout = useCallback(async () => {
        try {
            await logoutRequest();
        } catch {
            // Dù máy chủ lỗi vẫn xóa phiên ở trình duyệt
        }

        setToken(null);
        setUser(null);
    }, []);

    const value = useMemo(
        () => ({
            user,
            loading,
            isAdmin: !!user?.roles?.includes(ADMIN_ROLE),
            login,
            register,
            logout
        }),
        [user, loading, login, register, logout]
    );

    return (
        <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
    );
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
    const context = useContext(AuthContext);

    if (!context) {
        throw new Error("useAuth phải được dùng bên trong AuthProvider.");
    }

    return context;
}