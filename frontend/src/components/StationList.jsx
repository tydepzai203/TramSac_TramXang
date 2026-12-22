import React, { useEffect, useRef } from "react";
import "../styles/StationList.css";

function StationList({
    stations = [],
    total = null,
    selectedStation,
    onSelectStation,
    loading = false
}) {
    const listRef = useRef(null);
    const itemRefs = useRef({});

    // Khi chọn trạm (từ danh sách hoặc từ bản đồ), cuộn trạm đó vào giữa danh sách
    useEffect(() => {
        if (!selectedStation) {
            return;
        }

        const container = listRef.current;
        const item = itemRefs.current[selectedStation.MaTram];

        if (!container || !item) {
            return;
        }

        const containerRect = container.getBoundingClientRect();
        const itemRect = item.getBoundingClientRect();

        container.scrollTo({
            top:
                container.scrollTop +
                (itemRect.top - containerRect.top) -
                (container.clientHeight - item.clientHeight) / 2,
            behavior: "smooth"
        });
    }, [selectedStation]);

    const getStationType = (type) => {
        if (type === "TRAM_SAC") return "⚡ Trạm sạc điện";
        if (type === "TRAM_HON_HOP") return "⚡⛽ Trạm hỗn hợp";
        return "⛽ Trạm nhiên liệu";
    };

    if (loading) {
        return (
            <div className="station-list-panel">
                <div className="station-list-heading">
                    <h3>Danh sách trạm</h3>
                </div>
                <div className="station-list-empty">
                    Đang tải dữ liệu trạm...
                </div>
            </div>
        );
    }

    const countLabel =
        total != null && total > stations.length
            ? `${stations.length}/${total}`
            : stations.length;

    return (
        <div className="station-list-panel">
            <div className="station-list-heading">
                <div>
                    <h3>Danh sách trạm</h3>
                    <p>Các trạm trong khung nhìn bản đồ</p>
                </div>
                <span className="station-list-count">{countLabel}</span>
            </div>

            {stations.length === 0 ? (
                <div className="station-list-empty">
                    Không có trạm nào trong khung nhìn này. Hãy kéo hoặc
                    thu nhỏ bản đồ.
                </div>
            ) : (
                <div className="station-list-items" ref={listRef}>
                    {stations.map((station) => {
                        const isSelected =
                            String(selectedStation?.MaTram) ===
                            String(station.MaTram);

                        return (
                            <button
                                type="button"
                                key={station.MaTram}
                                ref={(element) => {
                                    if (element) {
                                        itemRefs.current[station.MaTram] =
                                            element;
                                    } else {
                                        delete itemRefs.current[
                                            station.MaTram
                                        ];
                                    }
                                }}
                                className={`station-list-item ${
                                    isSelected ? "selected" : ""
                                }`}
                                onClick={() => onSelectStation(station)}
                            >
                                <div className="station-item-top">
                                    <span className="station-item-icon">
                                        {station.TenLoai === "TRAM_SAC"
                                            ? "⚡"
                                            : station.TenLoai === "TRAM_HON_HOP"
                                                ? "⚡⛽"
                                                : "⛽"}
                                    </span>

                                    <span
                                        className={`station-verify ${
                                            station.ChuaXacMinh
                                                ? "unverified"
                                                : "verified"
                                        }`}
                                    >
                                        {station.ChuaXacMinh
                                            ? "Chưa xác minh"
                                            : "Đã xác minh"}
                                    </span>
                                </div>

                                <strong className="station-item-name">
                                    {station.Ten || "Trạm chưa có tên"}
                                </strong>

                                <span className="station-item-type">
                                    {getStationType(station.TenLoai)}
                                </span>

                                <span className="station-item-address">
                                    <span>⌖</span>
                                    {station.DiaChi || "Chưa có địa chỉ"}
                                </span>

                                {station.KhoangCachKm != null && (
                                    <span className="station-item-distance">
                                        Cách vị trí tìm kiếm{" "}
                                        <strong>
                                            {Number(
                                                station.KhoangCachKm
                                            ).toFixed(2)} km
                                        </strong>
                                    </span>
                                )}

                                <span className="station-item-action">
                                    Xem trên bản đồ <span>→</span>
                                </span>
                            </button>
                        );
                    })}
                </div>
            )}
        </div>
    );
}

export default StationList;