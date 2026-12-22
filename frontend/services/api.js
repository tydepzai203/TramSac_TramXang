const API_URL = "http://localhost:5000/api";
const TOKEN_KEY = "evconnect_token";

// ======================================================
// TOKEN ĐĂNG NHẬP (lưu trong localStorage)
// ======================================================

export const getToken = () => {
    try {
        return localStorage.getItem(TOKEN_KEY);
    } catch {
        return null;
    }
};

export const setToken = (token) => {
    try {
        if (token) {
            localStorage.setItem(TOKEN_KEY, token);
        } else {
            localStorage.removeItem(TOKEN_KEY);
        }
    } catch {
        // Trình duyệt chặn localStorage: bỏ qua
    }
};

// ======================================================
// GỌI API
// ======================================================

async function request(endpoint, { signal, method = "GET", body } = {}) {
    try {
        const headers = {};
        const token = getToken();

        if (token) {
            headers.Authorization = `Bearer ${token}`;
        }

        if (body !== undefined) {
            headers["Content-Type"] = "application/json";
        }

        const response = await fetch(`${API_URL}${endpoint}`, {
            method,
            headers,
            signal,
            body: body !== undefined ? JSON.stringify(body) : undefined
        });

        const result = await response.json();

        if (!response.ok) {
            const error = new Error(
                result.message || "Không thể kết nối máy chủ!"
            );

            error.status = response.status;

            throw error;
        }

        return result;
    } catch (error) {
        // Request bị hủy chủ động thì không phải lỗi
        if (error.name !== "AbortError") {
            console.error("API Error:", error);
        }

        throw error;
    }
}

// ======================================================
// TRẠM
// ======================================================

// Danh sách có phân trang (dùng cho tìm kiếm theo từ khóa)
export const getAllStations = (params = {}) => {
    const query = new URLSearchParams(params).toString();
    return request(`/tramsac${query ? `?${query}` : ""}`);
};

export const searchStations = (keyword) =>
    request(`/tramsac/search?keyword=${encodeURIComponent(keyword)}`);

// Toàn bộ trạm ở dạng nhẹ để vẽ marker và gom cụm
export const getMapPoints = (refresh = false, signal) =>
    request(`/tramsac/map${refresh ? "?refresh=1" : ""}`, { signal });

// Trạm trong khung nhìn bản đồ, sắp theo khoảng cách đến tâm
export const getStationsInBounds = (
    { south, west, north, east, centerLat, centerLng, type, limit = 50 },
    signal
) => {
    const params = new URLSearchParams({ south, west, north, east, limit });

    if (centerLat != null) params.set("centerLat", centerLat);
    if (centerLng != null) params.set("centerLng", centerLng);
    if (type && type !== "all") params.set("type", type);

    return request(`/tramsac/in-bounds?${params.toString()}`, { signal });
};

export const getNearbyStations = (
    latitude,
    longitude,
    radiusKm = 10,
    type,
    signal
) => {
    const params = new URLSearchParams({ latitude, longitude, radiusKm });

    if (type && type !== "all") params.set("type", type);

    return request(`/tramsac/nearby?${params.toString()}`, { signal });
};

export const getStationCategories = () => request("/tramsac/categories");

export const getStationById = (id) => request(`/tramsac/${id}`);

// ======================================================
// TÀI KHOẢN
// ======================================================

export const loginRequest = (identifier, password) =>
    request("/auth/login", {
        method: "POST",
        body: { identifier, password }
    });

export const registerRequest = ({ email, username, fullName, password }) =>
    request("/auth/register", {
        method: "POST",
        body: { email, username, fullName, password }
    });

export const logoutRequest = () =>
    request("/auth/logout", { method: "POST" });

export const getMe = () => request("/auth/me");

// ======================================================
// QUẢN TRỊ
// ======================================================

export const adminGetStats = () => request("/admin/stats");

export const adminGetProvinces = (status) =>
    request(`/admin/provinces?status=${encodeURIComponent(status)}`);

export const adminListStations = (params, signal) => {
    const query = new URLSearchParams();

    Object.entries(params).forEach(([key, value]) => {
        if (value !== "" && value != null) query.set(key, value);
    });

    return request(`/admin/stations?${query.toString()}`, { signal });
};

export const adminUpdateStation = (id, body) =>
    request(`/admin/stations/${id}`, { method: "PATCH", body });

export const adminReviewStations = (body) =>
    request("/admin/stations/review", { method: "POST", body });

export const adminListSyncs = () => request("/admin/syncs");

export const adminStartSync = (region) =>
    request("/admin/syncs", { method: "POST", body: { region } });

export const adminListRoles = () => request("/admin/roles");

export const adminListAccounts = (params, signal) => {
    const query = new URLSearchParams();

    Object.entries(params).forEach(([key, value]) => {
        if (value !== "" && value != null) query.set(key, value);
    });

    return request(`/admin/accounts?${query.toString()}`, { signal });
};

export const adminSetAccountStatus = (id, status) =>
    request(`/admin/accounts/${id}/status`, { method: "PATCH", body: { status } });

export const adminSetAccountRoles = (id, roles) =>
    request(`/admin/accounts/${id}/roles`, { method: "PUT", body: { roles } });

// ======================================================
// CỘNG ĐỒNG: ĐỀ XUẤT TRẠM, ĐÁNH GIÁ, YÊU THÍCH
// ======================================================

export const communitySuggestStation = (body) =>
    request("/community/stations", { method: "POST", body });

export const communityGetStation = (id) =>
    request(`/community/stations/${id}`);

export const communityGetReviews = (id, page = 1) =>
    request(`/community/stations/${id}/reviews?page=${page}`);

export const communityGetMine = (id) =>
    request(`/community/stations/${id}/me`);

export const communitySaveReview = (id, score, comment) =>
    request(`/community/stations/${id}/review`, {
        method: "PUT",
        body: { score, comment }
    });

export const communityDeleteReview = (id) =>
    request(`/community/stations/${id}/review`, { method: "DELETE" });

export const communitySetFavorite = (id, on) =>
    request(`/community/stations/${id}/favorite`, {
        method: on ? "PUT" : "DELETE"
    });

export const communityListFavorites = () => request("/community/favorites");