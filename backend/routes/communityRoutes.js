const express = require("express");
const router = express.Router();

const community = require("../controllers/communityController");
const { requireAuth } = require("../middleware/auth");

// Chấp nhận cả trường hợp requireAuth là hàm đơn lẻ hoặc là mảng middleware
const authGuard = [].concat(requireAuth);

// Công khai
router.get("/stations/:id", community.getStation);
router.get("/stations/:id/reviews", community.getReviews);

// Cần đăng nhập
router.post("/stations", ...authGuard, community.suggestStation);
router.get("/stations/:id/me", ...authGuard, community.getMine);
router.put("/stations/:id/review", ...authGuard, community.saveReview);
router.delete("/stations/:id/review", ...authGuard, community.deleteReview);
router.put("/stations/:id/favorite", ...authGuard, community.addFavorite);
router.delete("/stations/:id/favorite", ...authGuard, community.removeFavorite);
router.get("/favorites", ...authGuard, community.listFavorites);

module.exports = router;