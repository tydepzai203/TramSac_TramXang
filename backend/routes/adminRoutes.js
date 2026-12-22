const express = require("express");
const router = express.Router();

const adminController = require("../controllers/adminController");
const { requirePermission } = require("../middleware/auth");

// Mọi route trong file này yêu cầu quyền KIEM_DUYET (vai trò quản trị viên có sẵn)
const guard = requirePermission("KIEM_DUYET");

router.get("/stats", ...guard, adminController.getStats);
router.get("/provinces", ...guard, adminController.listProvinces);

router.get("/stations", ...guard, adminController.listStations);
router.post("/stations/review", ...guard, adminController.reviewStations);
router.patch("/stations/:id", ...guard, adminController.updateStation);

router.get("/syncs", ...guard, adminController.listSyncs);
router.post("/syncs", ...guard, adminController.startSync);

router.get("/roles", ...guard, adminController.listRoles);
router.get("/accounts", ...guard, adminController.listAccounts);
router.patch("/accounts/:id/status", ...guard, adminController.setAccountStatus);
router.put("/accounts/:id/roles", ...guard, adminController.setAccountRoles);

module.exports = router;