import React, { useEffect, useMemo, useRef, useState } from "react";
import {
    MapContainer,
    TileLayer,
    Marker,
    Popup,
    Polyline,
    useMap,
    useMapEvents
} from "react-leaflet";
import L from "leaflet";
import Supercluster from "supercluster";
import "leaflet/dist/leaflet.css";

// Mặc định nhìn toàn Việt Nam, khi có vị trí GPS thì bay đến vị trí đó
const DEFAULT_CENTER = [14.8, 106.5];
const DEFAULT_ZOOM = 6;

// Mức zoom khi bay đến một trạm (phải lớn hơn CLUSTER_MAX_ZOOM
// để trạm luôn hiện thành marker riêng)
const FOCUS_ZOOM = 17;

// Từ mức zoom này trở lên thì không gom cụm nữa
const CLUSTER_MAX_ZOOM = 16;
const MAX_MAP_ZOOM = 19;

// ======================================================
// BIỂU TƯỢNG
// ======================================================

const typeLetter = (tenLoai) => {
    if (tenLoai === "TRAM_SAC") return "S";
    if (tenLoai === "TRAM_HON_HOP") return "H";
    return "N";
};

// Cache icon theo (loại, chưa xác minh, được chọn) để không tạo lại hàng nghìn lần
const pointIconCache = new Map();

const getPointIcon = (type, unverified, selected) => {
    const key = `${type}${unverified ? 1 : 0}${selected ? 1 : 0}`;
    let icon = pointIconCache.get(key);

    if (!icon) {
        const kindClass =
            type === "S"
                ? "charging-marker"
                : type === "H"
                    ? "hybrid-marker"
                    : "fuel-marker";

        const symbol = type === "N" ? "⛽" : "⚡";

        const className = [
            "ev-marker",
            kindClass,
            unverified ? "unverified-marker" : ""
        ].join(" ");

        icon = L.divIcon({
            className: `ev-marker-wrapper${selected ? " selected-marker" : ""}`,
            html: `<div class="${className}"><span class="ev-marker-symbol">${symbol}</span></div>`,
            iconSize: [42, 42],
            iconAnchor: [21, 42]
        });

        pointIconCache.set(key, icon);
    }

    return icon;
};

const clusterIconCache = new Map();

const formatCount = (count) =>
    count >= 1000 ? `${(count / 1000).toFixed(count >= 10000 ? 0 : 1)}k` : String(count);

const getClusterIcon = (count) => {
    const label = formatCount(count);
    let icon = clusterIconCache.get(label);

    if (!icon) {
        const size = count < 10 ? 38 : count < 100 ? 44 : count < 1000 ? 52 : 60;

        icon = L.divIcon({
            className: "ev-cluster-wrapper",
            html: `<div class="ev-cluster">${label}</div>`,
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2]
        });

        clusterIconCache.set(label, icon);
    }

    return icon;
};

// Marker vị trí hiện tại
const currentLocationIcon = L.divIcon({
    className: "current-location-wrapper",
    html: '<div class="current-location-marker"><span></span></div>',
    iconSize: [24, 24],
    iconAnchor: [12, 12]
});

// ======================================================
// TIỆN ÍCH
// ======================================================

const readView = (map) => {
    const bounds = map.getBounds();

    return {
        south: bounds.getSouth(),
        west: bounds.getWest(),
        north: bounds.getNorth(),
        east: bounds.getEast(),
        zoom: map.getZoom()
    };
};

// ======================================================
// CÁC LỚP BẢN ĐỒ
// ======================================================

// Báo khung nhìn hiện tại cho Home (để tải danh sách bên phải)
function ViewReporter({ onViewChange }) {
    const map = useMap();
    const callbackRef = useRef(onViewChange);

    useEffect(() => {
        callbackRef.current = onViewChange;
    }, [onViewChange]);

    const report = () => {
        const view = readView(map);
        const center = map.getCenter();

        callbackRef.current?.({
            ...view,
            centerLat: center.lat,
            centerLng: center.lng
        });
    };

    useMapEvents({ moveend: report });

    useEffect(() => {
        report();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return null;
}

// Vẽ marker và gom cụm
function ClusterLayer({ points, selectedId, onSelectPoint }) {
    const map = useMap();
    const [view, setView] = useState(null);

    useMapEvents({
        moveend: () => setView(readView(map))
    });

    useEffect(() => {
        setView(readView(map));
    }, [map]);

    // Dựng chỉ mục gom cụm, chỉ dựng lại khi danh sách điểm đổi
    const index = useMemo(() => {
        const features = [];

        for (const point of points) {
            const lat = Number(point.lat);
            const lng = Number(point.lng);

            if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

            features.push({
                type: "Feature",
                properties: { ...point, lat, lng },
                geometry: { type: "Point", coordinates: [lng, lat] }
            });
        }

        const cluster = new Supercluster({
            radius: 60,
            maxZoom: CLUSTER_MAX_ZOOM,
            minPoints: 2
        });

        cluster.load(features);

        return cluster;
    }, [points]);

    const items = useMemo(() => {
        if (!view) return [];

        // Lấy rộng ra 25% để kéo bản đồ không bị hụt marker
        const padLat = (view.north - view.south) * 0.25;
        const padLng = (view.east - view.west) * 0.25;

        const bbox = [
            Math.max(-180, view.west - padLng),
            Math.max(-85, view.south - padLat),
            Math.min(180, view.east + padLng),
            Math.min(85, view.north + padLat)
        ];

        return index.getClusters(bbox, Math.round(view.zoom));
    }, [index, view]);

    return (
        <>
            {items.map((item) => {
                const [lng, lat] = item.geometry.coordinates;

                if (item.properties.cluster) {
                    const clusterId = item.properties.cluster_id;

                    return (
                        <Marker
                            key={`c-${clusterId}`}
                            position={[lat, lng]}
                            icon={getClusterIcon(item.properties.point_count)}
                            eventHandlers={{
                                click: () => {
                                    const zoom = Math.min(
                                        index.getClusterExpansionZoom(clusterId),
                                        18
                                    );

                                    map.flyTo([lat, lng], zoom, { duration: 0.5 });
                                }
                            }}
                        />
                    );
                }

                const point = item.properties;

                // Trạm đang chọn được vẽ riêng ở dưới
                if (String(point.id) === String(selectedId)) return null;

                return (
                    <Marker
                        key={`s-${point.id}`}
                        position={[lat, lng]}
                        icon={getPointIcon(point.t, point.u === 1, false)}
                        eventHandlers={{
                            click: () => onSelectPoint?.(point)
                        }}
                    />
                );
            })}
        </>
    );
}

// Trạm đang chọn: luôn hiện, nằm trên cùng, kể cả khi đang bị gom trong cụm
function SelectedMarker({ station }) {
    if (!station) return null;

    const latitude = Number(station.ViDo);
    const longitude = Number(station.KinhDo);

    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
        return null;
    }

    return (
        <Marker
            position={[latitude, longitude]}
            icon={getPointIcon(
                typeLetter(station.TenLoai),
                station.ChuaXacMinh === true,
                true
            )}
            zIndexOffset={1000}
        />
    );
}

// Cập nhật tâm và phạm vi bản đồ khi có vị trí tìm kiếm
function MapUpdater({ location, radiusKm, fitTick }) {
    const map = useMap();

    useEffect(() => {
        if (!location) return;

        const latitude = Number(location.latitude);
        const longitude = Number(location.longitude);

        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            return;
        }

        const bounds = L.latLng(latitude, longitude).toBounds(
            radiusKm * 2000
        );

        map.fitBounds(bounds, {
            padding: [35, 35],
            maxZoom: 14,
            animate: true
        });
    }, [location, radiusKm, fitTick, map]);

    return null;
}

// Khi bấm trạm trong danh sách: bay đến trạm
function FocusController({ focusRequest }) {
    const map = useMap();

    useEffect(() => {
        if (!focusRequest?.station) return;

        const station = focusRequest.station;
        const latitude = Number(station.ViDo);
        const longitude = Number(station.KinhDo);

        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            return;
        }

        const zoom = Math.max(map.getZoom(), FOCUS_ZOOM);
        let center = L.latLng(latitude, longitude);

        // Màn hình nhỏ: đẩy trạm lên phía trên để không bị thẻ thông tin che
        if (map.getSize().x < 500) {
            const point = map.project(center, zoom);
            center = map.unproject(
                point.add([0, map.getSize().y * 0.2]),
                zoom
            );
        }

        map.closePopup();
        map.flyTo(center, zoom, { duration: 0.8 });
    }, [focusRequest, map]);

    return null;
}

// Khi có tuyến đường mới: zoom vừa khít tuyến, chừa chỗ cho thẻ thông tin
function RouteFitter({ route }) {
    const map = useMap();

    useEffect(() => {
        if (!route?.coordinates?.length) return;

        const bounds = L.latLngBounds(route.coordinates);
        const size = map.getSize();
        const isNarrow = size.x < 500;

        map.fitBounds(bounds, {
            paddingTopLeft: [40, 40],
            paddingBottomRight: isNarrow
                ? [40, Math.round(size.y * 0.55)]
                : [size.x >= 700 ? 350 : 40, 40],
            maxZoom: 16,
            animate: true
        });
    }, [route, map]);

    return null;
}

// Viền nét đứt thể hiện bán kính tìm kiếm (không che tối phần bên ngoài)
function RadiusHighlight({ location, radiusKm, enabled }) {
    const map = useMap();

    useEffect(() => {
        if (!location || !enabled) return;

        const latitude = Number(location.latitude);
        const longitude = Number(location.longitude);

        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
            return;
        }

        const radiusCircle = L.circle([latitude, longitude], {
            radius: radiusKm * 1000,
            color: "#1687ff",
            weight: 2,
            opacity: 0.9,
            dashArray: "8 8",
            fillColor: "#1687ff",
            fillOpacity: 0.07,
            interactive: false
        });

        radiusCircle.addTo(map);

        return () => {
            map.removeLayer(radiusCircle);
        };
    }, [map, location, radiusKm, enabled]);

    return null;
}

// ======================================================
// BẢN ĐỒ
// ======================================================

function MapView({
    points = [],
    location = null,
    onSelectPoint,
    onViewChange,
    selectedStation = null,
    focusRequest = null,
    route = null,
    radiusKm = 20,
    fitTick = 0,
    showRadius = false
}) {
    return (
        <div className="map-container">
            <MapContainer
                center={DEFAULT_CENTER}
                zoom={DEFAULT_ZOOM}
                maxZoom={MAX_MAP_ZOOM}
                scrollWheelZoom={true}
                className="ev-leaflet-map"
            >
                <TileLayer
                    maxZoom={MAX_MAP_ZOOM}
                    attribution='Tiles &copy; Esri &mdash; Source: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), and the GIS User Community'
                    url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
                />

                <MapUpdater
                    location={location}
                    radiusKm={radiusKm}
                    fitTick={fitTick}
                />

                <FocusController focusRequest={focusRequest} />

                <RouteFitter route={route} />

                <ViewReporter onViewChange={onViewChange} />

                <RadiusHighlight
                    location={location}
                    radiusKm={radiusKm}
                    enabled={showRadius && !!location}
                />

                {/* Tuyến đường: viền trắng bên dưới, đường màu bên trên */}
                {route?.coordinates?.length > 1 && (
                    <>
                        <Polyline
                            positions={route.coordinates}
                            pathOptions={{
                                color: "#ffffff",
                                weight: 10,
                                opacity: 0.95,
                                lineCap: "round",
                                lineJoin: "round",
                                interactive: false
                            }}
                        />
                        <Polyline
                            positions={route.coordinates}
                            pathOptions={{
                                color: "#f97316",
                                weight: 6,
                                opacity: 1,
                                lineCap: "round",
                                lineJoin: "round",
                                interactive: false
                            }}
                        />
                    </>
                )}

                <ClusterLayer
                    points={points}
                    selectedId={selectedStation?.MaTram}
                    onSelectPoint={onSelectPoint}
                />

                <SelectedMarker station={selectedStation} />

                {location && (
                    <Marker
                        position={[location.latitude, location.longitude]}
                        icon={currentLocationIcon}
                    >
                        <Popup>Vị trí hiện tại của bạn</Popup>
                    </Marker>
                )}
            </MapContainer>

            <div className="map-legend">
                <div>
                    <span className="legend-dot charging-dot"></span>
                    Trạm sạc
                </div>

                <div>
                    <span className="legend-dot fuel-dot"></span>
                    Trạm nhiên liệu
                </div>

                <div>
                    <span className="legend-dot unverified-dot"></span>
                    Chưa xác minh
                </div>
            </div>
        </div>
    );
}

// Nếu bản đồ lỗi thì chỉ phần bản đồ báo lỗi, không làm trắng cả trang
class MapErrorBoundary extends React.Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false };
    }

    static getDerivedStateFromError() {
        return { hasError: true };
    }

    componentDidCatch(error) {
        console.error("MapView error:", error);
    }

    render() {
        if (this.state.hasError) {
            return (
                <div className="map-container map-crashed">
                    <p>Bản đồ gặp lỗi.</p>
                    <button
                        type="button"
                        onClick={() => this.setState({ hasError: false })}
                    >
                        Tải lại bản đồ
                    </button>
                </div>
            );
        }

        return this.props.children;
    }
}

function MapViewWithBoundary(props) {
    return (
        <MapErrorBoundary>
            <MapView {...props} />
        </MapErrorBoundary>
    );
}

export default MapViewWithBoundary;