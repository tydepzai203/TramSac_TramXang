const express = require("express");
const router = express.Router();

const tramSacController = require("../controllers/tramSacController");
const osmController = require("../controllers/osmController");

// Danh sách và tìm kiếm
router.get("/", tramSacController.getAllStations);
router.get("/search", tramSacController.searchStations);
router.get("/nearby", tramSacController.getNearbyStations);

// Dữ liệu cho bản đồ
router.get("/map", tramSacController.getMapPoints);
router.get("/in-bounds", tramSacController.getStationsInBounds);

// Danh mục loại trạm
router.get("/categories", tramSacController.getStationCategories);

// Đồng bộ dữ liệu OpenStreetMap
router.post("/sync/osm/vietnam", osmController.startVietnamSync);
router.get("/sync/osm/vietnam/:id", osmController.getVietnamSyncStatus);

// Chi tiết trạm
// Đặt cuối cùng để không bắt nhầm các đường dẫn phía trên.
router.get("/:id", tramSacController.getStationById);

module.exports = router;