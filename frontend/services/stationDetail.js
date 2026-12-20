// Địa chỉ backend. Có thể đặt VITE_API_URL trong file .env của frontend,
// ví dụ: VITE_API_URL=http://localhost:5000/api
const API_BASE =
    import.meta.env.VITE_API_URL || "http://localhost:5000/api";

// Gốc của server (bỏ đuôi /api) để ghép đường dẫn ảnh tương đối
const API_ORIGIN = API_BASE.replace(/\/api\/?$/, "");

/**
 * Lấy chi tiết một trạm: trụ sạc, cổng, cột bơm, giá, dịch vụ, ảnh.
 */
export async function getStationDetail(id, signal) {
    let response;

    try {
        response = await fetch(
            `${API_BASE}/tramsac/${encodeURIComponent(id)}`,
            { signal }
        );
    } catch (error) {
        if (error.name === "AbortError") {
            throw error;
        }

        throw new Error("Không thể kết nối máy chủ để tải chi tiết trạm.");
    }

    if (response.status === 404) {
        throw new Error(
            "Máy chủ chưa có API chi tiết trạm hoặc không tìm thấy trạm này."
        );
    }

    if (!response.ok) {
        throw new Error("Không thể tải chi tiết trạm.");
    }

    const result = await response.json();

    if (!result.success) {
        throw new Error(result.message || "Không thể tải chi tiết trạm.");
    }

    return result.data;
}

/**
 * Đường dẫn ảnh trong database có thể là URL đầy đủ hoặc đường dẫn tương đối.
 */
export function resolveImageUrl(path) {
    if (!path) {
        return "";
    }

    if (/^(https?:)?\/\//i.test(path) || path.startsWith("data:")) {
        return path;
    }

    return `${API_ORIGIN}${path.startsWith("/") ? "" : "/"}${path}`;
}