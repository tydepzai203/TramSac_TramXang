
const API_URL = "http://localhost:5000/api";

async function request(endpoint) {
    try {
        const response = await fetch(`${API_URL}${endpoint}`);

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.message || "Không thể kết nối máy chủ!"
            );
        }

        return result;
    } catch (error) {
        console.error("API Error:", error);
        throw error;
    }
}

// Lấy toàn bộ trạm
export const getAllStations = (params = {}) => {
    const query = new URLSearchParams(params).toString();

    return request(`/tramsac${query ? `?${query}` : ""}`);
};

// Tìm kiếm trạm
export const searchStations = (keyword) => {
    return request(
        `/tramsac/search?keyword=${encodeURIComponent(keyword)}`
    );
};

// Lấy trạm gần vị trí hiện tại
export const getNearbyStations = (latitude, longitude, radiusKm = 10) => {
    const params = new URLSearchParams({
        latitude,
        longitude,
        radiusKm,
    });

    return request(`/tramsac/nearby?${params.toString()}`);
};

// Lấy danh sách loại trạm
export const getStationCategories = () => {
    return request("/tramsac/categories");
};

// Lấy chi tiết trạm
export const getStationById = (id) => {
    return request(`/tramsac/${id}`);
};
