
const express = require("express");
const router = express.Router();

const tramSacController = require("../controllers/tramSacController");

// Danh sách và tìm kiếm
router.get("/", tramSacController.getAllStations);
router.get("/search", tramSacController.searchStations);
router.get("/nearby", tramSacController.getNearbyStations);

// Danh mục loại trạm
router.get("/categories", tramSacController.getStationCategories);

// Chi tiết trạm
router.get("/:id", tramSacController.getStationById);

module.exports = router;
