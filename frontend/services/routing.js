// Dịch vụ chỉ đường dùng OSRM (server công cộng, miễn phí, không cần API key)
const OSRM_URL = "https://router.project-osrm.org/route/v1/driving";

/**
 * Lấy tuyến đường lái xe từ origin đến destination.
 * origin, destination: { latitude, longitude }
 * Trả về: { coordinates: [[lat, lng], ...], distanceM, durationS }
 */
export async function getRoute(origin, destination, signal) {
    const url =
        `${OSRM_URL}/` +
        `${origin.longitude},${origin.latitude};` +
        `${destination.longitude},${destination.latitude}` +
        `?overview=full&geometries=geojson`;

    let response;

    try {
        response = await fetch(url, { signal });
    } catch (error) {
        if (error.name === "AbortError") {
            throw error;
        }

        throw new Error(
            "Không thể kết nối dịch vụ chỉ đường. Vui lòng thử lại."
        );
    }

    if (!response.ok) {
        throw new Error(
            "Dịch vụ chỉ đường đang bận. Vui lòng thử lại sau ít phút."
        );
    }

    const data = await response.json();

    if (data.code !== "Ok" || !data.routes?.length) {
        throw new Error("Không tìm được tuyến đường đến trạm này.");
    }

    const route = data.routes[0];

    return {
        // GeoJSON là [lng, lat], Leaflet cần [lat, lng]
        coordinates: route.geometry.coordinates.map(([lng, lat]) => [
            lat,
            lng
        ]),
        distanceM: route.distance,
        durationS: route.duration
    };
}

/**
 * Link mở Google Maps chỉ đường.
 * Không có origin thì Google Maps tự dùng vị trí hiện tại của thiết bị.
 */
export function buildGoogleMapsUrl(origin, destination) {
    const params = new URLSearchParams({
        api: "1",
        destination: `${destination.latitude},${destination.longitude}`,
        travelmode: "driving"
    });

    if (origin) {
        params.set("origin", `${origin.latitude},${origin.longitude}`);
    }

    return `https://www.google.com/maps/dir/?${params.toString()}`;
}

export function formatDistance(meters) {
    if (!Number.isFinite(meters)) return "";

    if (meters < 1000) {
        return `${Math.round(meters)} m`;
    }

    return `${(meters / 1000).toFixed(1)} km`;
}

export function formatDuration(seconds) {
    if (!Number.isFinite(seconds)) return "";

    const totalMinutes = Math.max(1, Math.round(seconds / 60));

    if (totalMinutes < 60) {
        return `${totalMinutes} phút`;
    }

    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;

    return minutes === 0
        ? `${hours} giờ`
        : `${hours} giờ ${minutes} phút`;
}