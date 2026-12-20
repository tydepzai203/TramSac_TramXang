import React, { useEffect, useMemo, useRef } from "react";
import {
    MapContainer,
    TileLayer,
    Marker,
    Popup,
    Polyline,
    useMap
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

const DEFAULT_CENTER = [10.46, 105.63];

// Mức zoom khi bay đến một trạm
const FOCUS_ZOOM = 16;

// Tạo biểu tượng marker theo loại trạm
const createStationIcon = (station) => {
    const isCharging = station.TenLoai === "TRAM_SAC";
    const isUnverified = station.ChuaXacMinh === true;

    const symbol = isCharging ? "⚡" : "⛽";

    const className = [
        "ev-marker",
        isCharging ? "charging-marker" : "fuel-marker",
        isUnverified ? "unverified-marker" : ""
    ].join(" ");

    return L.divIcon({
        className: "ev-marker-wrapper",
        html: `<div class="${className}"><span class="ev-marker-symbol">${symbol}</span></div>`,
        iconSize: [42, 42],
        iconAnchor: [21, 42],
        popupAnchor: [0, -40]
    });
};

// Marker vị trí hiện tại
const currentLocationIcon = L.divIcon({
    className: "current-location-wrapper",
    html: '<div class="current-location-marker"><span></span></div>',
    iconSize: [24, 24],
    iconAnchor: [12, 12]
});

// Tính tọa độ các điểm nằm trên đường tròn
const getCirclePoints = (latitude, longitude, radiusKm) => {
    const points = [];
    const earthRadius = 6371;
    const distance = radiusKm / earthRadius;
    const lat1 = latitude * Math.PI / 180;
    const lon1 = longitude * Math.PI / 180;

    for (let i = 0; i < 120; i++) {
        const bearing = (i * 360 / 120) * Math.PI / 180;

        const lat2 = Math.asin(
            Math.sin(lat1) * Math.cos(distance) +
            Math.cos(lat1) * Math.sin(distance) * Math.cos(bearing)
        );

        const lon2 = lon1 + Math.atan2(
            Math.sin(bearing) * Math.sin(distance) * Math.cos(lat1),
            Math.cos(distance) - Math.sin(lat1) * Math.sin(lat2)
        );

        points.push([
            lat2 * 180 / Math.PI,
            lon2 * 180 / Math.PI
        ]);
    }

    return points;
};

// Cập nhật tâm và phạm vi bản đồ
function MapUpdater({ location, stations, radiusKm }) {
    const map = useMap();

    useEffect(() => {
        // Có vị trí: zoom vừa khít vòng tròn bán kính đang chọn
        if (location) {
            const latitude = Number(location.latitude);
            const longitude = Number(location.longitude);

            if (
                !Number.isFinite(latitude) ||
                !Number.isFinite(longitude)
            ) {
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

            return;
        }

        // Chưa có vị trí: zoom theo các trạm
        const validStations = stations.filter(
            (station) =>
                Number.isFinite(Number(station.ViDo)) &&
                Number.isFinite(Number(station.KinhDo))
        );

        if (validStations.length > 0) {
            const bounds = L.latLngBounds(
                validStations.map((station) => [
                    Number(station.ViDo),
                    Number(station.KinhDo)
                ])
            );

            map.fitBounds(bounds, {
                padding: [35, 35],
                maxZoom: 14
            });
        }
    }, [location, stations, radiusKm, map]);

    return null;
}

// Khi bấm trạm trong danh sách: bay đến trạm rồi mở popup
function FocusController({ focusRequest, markerRefs }) {
    const map = useMap();

    useEffect(() => {
        if (!focusRequest?.station) {
            return;
        }

        const station = focusRequest.station;
        const latitude = Number(station.ViDo);
        const longitude = Number(station.KinhDo);

        if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude)
        ) {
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

        // Đóng popup đang mở trước khi bay để tránh xung đột animation
        map.closePopup();

        const openPopup = () => {
            markerRefs.current[station.MaTram]?.openPopup();
        };

        const alreadyThere =
            map.getZoom() === zoom &&
            map.getCenter().distanceTo(center) < 1;

        if (alreadyThere) {
            openPopup();
            return;
        }

        map.once("moveend", openPopup);
        map.flyTo(center, zoom, { duration: 0.8 });

        return () => {
            map.off("moveend", openPopup);
        };
    }, [focusRequest, map, markerRefs]);

    return null;
}

// Khi có tuyến đường mới: zoom vừa khít tuyến, chừa chỗ cho thẻ thông tin
function RouteFitter({ route }) {
    const map = useMap();

    useEffect(() => {
        if (!route?.coordinates?.length) {
            return;
        }

        const bounds = L.latLngBounds(route.coordinates);
        const size = map.getSize();
        const isNarrow = size.x < 500;

        map.fitBounds(bounds, {
            paddingTopLeft: [40, 40],
            // Thẻ thông tin nổi ở góc dưới bên phải (desktop) hoặc phía dưới (điện thoại)
            paddingBottomRight: isNarrow
                ? [40, Math.round(size.y * 0.55)]
                : [size.x >= 700 ? 350 : 40, 40],
            maxZoom: 16,
            animate: true
        });
    }, [route, map]);

    return null;
}

// Tạo vùng sáng bên trong, vùng tối bên ngoài bán kính
function RadiusHighlight({ location, radiusKm, enabled }) {
    const map = useMap();

    useEffect(() => {
        if (!location || !enabled) {
            return;
        }

        const latitude = Number(location.latitude);
        const longitude = Number(location.longitude);

        if (
            !Number.isFinite(latitude) ||
            !Number.isFinite(longitude)
        ) {
            return;
        }

        const circlePoints = getCirclePoints(
            latitude,
            longitude,
            radiusKm
        );

        const outerBounds = [
            [-85, -180],
            [-85, 180],
            [85, 180],
            [85, -180]
        ];

        const darkOverlay = L.polygon(
            [outerBounds, circlePoints],
            {
                stroke: false,
                fillColor: "#101828",
                fillOpacity: 0.58,
                fillRule: "evenodd",
                interactive: false
            }
        );

        darkOverlay.addTo(map);

        const radiusCircle = L.circle(
            [latitude, longitude],
            {
                radius: radiusKm * 1000,
                color: "#1687ff",
                weight: 3,
                opacity: 1,
                fillColor: "#1687ff",
                fillOpacity: 0.06,
                interactive: false
            }
        );

        radiusCircle.addTo(map);

        return () => {
            map.removeLayer(darkOverlay);
            map.removeLayer(radiusCircle);
        };
    }, [map, location, radiusKm, enabled]);

    return null;
}

// Một marker trạm: icon chỉ tạo lại khi đổi trạng thái chọn
function StationMarker({
    station,
    onSelectStation,
    registerMarker
}) {
    const isCharging = station.TenLoai === "TRAM_SAC";

    // Icon giữ nguyên, không đổi khi chọn trạm (tránh setIcon lúc đang mở popup)
    const icon = useMemo(() => createStationIcon(station), [station]);

    return (
        <Marker
            ref={(marker) => registerMarker(station.MaTram, marker)}
            position={[
                Number(station.ViDo),
                Number(station.KinhDo)
            ]}
            icon={icon}
            eventHandlers={{
                click: () => {
                    onSelectStation?.(station);
                }
            }}
        >
            <Popup>
                <div className="station-popup">
                    <strong>{station.Ten}</strong>

                    <p>{station.DiaChi || "Chưa có địa chỉ"}</p>

                    <div className="popup-type">
                        {isCharging
                            ? "⚡ Trạm sạc điện"
                            : "⛽ Trạm nhiên liệu"}
                    </div>

                    {station.ChuaXacMinh && (
                        <span className="popup-unverified">
                            Chưa xác minh
                        </span>
                    )}

                    {station.KhoangCachKm != null && (
                        <p className="popup-distance">
                            Cách bạn:{" "}
                            {Number(station.KhoangCachKm).toFixed(2)} km
                        </p>
                    )}

                    <button
                        type="button"
                        onClick={() => onSelectStation?.(station)}
                    >
                        Xem thông tin trạm
                    </button>
                </div>
            </Popup>
        </Marker>
    );
}

function MapView({
    stations = [],
    location = null,
    onSelectStation,
    selectedStation = null,
    focusRequest = null,
    route = null,
    radiusKm = 20,
    searchMode = "all"
}) {
    // Lưu marker theo mã trạm để mở popup bằng code
    const markerRefs = useRef({});

    const registerMarker = (id, marker) => {
        if (marker) {
            markerRefs.current[id] = marker;
        } else {
            delete markerRefs.current[id];
        }
    };

    // Làm nổi marker được chọn bằng class CSS, không đụng đến icon của Leaflet
    useEffect(() => {
        Object.values(markerRefs.current).forEach((marker) => {
            marker.getElement()?.classList.remove("selected-marker");
        });

        if (selectedStation) {
            markerRefs.current[selectedStation.MaTram]
                ?.getElement()
                ?.classList.add("selected-marker");
        }
    }, [selectedStation, stations]);

    // useMemo để mảng không đổi qua mỗi lần render,
    // nếu không MapUpdater sẽ zoom lại vòng tròn mỗi khi Home render
    const validStations = useMemo(
        () =>
            stations.filter(
                (station) =>
                    Number.isFinite(Number(station.ViDo)) &&
                    Number.isFinite(Number(station.KinhDo))
            ),
        [stations]
    );

    return (
        <div className="map-container">
            <MapContainer
                center={DEFAULT_CENTER}
                zoom={13}
                scrollWheelZoom={true}
                className="ev-leaflet-map"
            >
                <TileLayer
                    attribution='Tiles &copy; Esri &mdash; Source: Esri, HERE, Garmin, USGS, Intermap, INCREMENT P, NRCan, Esri Japan, METI, Esri China (Hong Kong), and the GIS User Community'
                    url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}"
                />

                <MapUpdater
                    location={location}
                    stations={validStations}
                    radiusKm={radiusKm}
                />

                <FocusController
                    focusRequest={focusRequest}
                    markerRefs={markerRefs}
                />

                <RouteFitter route={route} />

                <RadiusHighlight
                    location={location}
                    radiusKm={radiusKm}
                    enabled={!!location}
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

                {validStations.map((station) => (
                    <StationMarker
                        key={station.MaTram}
                        station={station}
                        onSelectStation={onSelectStation}
                        registerMarker={registerMarker}
                    />
                ))}

                {location && (
                    <Marker
                        position={[
                            location.latitude,
                            location.longitude
                        ]}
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