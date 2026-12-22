require("dotenv").config();

const express = require("express");
const cors = require("cors");

const { poolPromise } = require("./config/db");
const tramSacRoutes = require("./routes/tramSacRoutes");
const authRoutes = require("./routes/authRoutes");
const adminRoutes = require("./routes/adminRoutes");
const communityRoutes = require("./routes/communityRoutes");

const app = express();
const PORT = process.env.PORT || 5000;

// CORS: local thì cho tất cả, khi deploy đặt CORS_ORIGIN=https://ten-web.vercel.app
const corsOrigin = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(",").map((item) => item.trim())
  : true;

// Middleware
app.use(cors({ origin: corsOrigin }));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Trang kiểm tra Backend
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "EVConnect Backend đang hoạt động!",
  });
});

// Kiểm tra kết nối SQL Server
app.get("/api/health", async (req, res) => {
  try {
    const pool = await poolPromise;

    const result = await pool.request().query(`
      SELECT
        DB_NAME() AS databaseName,
        GETDATE() AS serverTime
    `);

    res.json({
      success: true,
      message: "Kết nối Backend và SQL Server thành công!",
      database: result.recordset[0].databaseName,
      serverTime: result.recordset[0].serverTime,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: "Không thể kết nối cơ sở dữ liệu!",
      error: error.message,
    });
  }
});

// Nhóm API
app.use("/api/tramsac", tramSacRoutes);
app.use("/api/auth", authRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/community", communityRoutes);

// API không tồn tại (phải nằm sau tất cả route)
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Không tìm thấy API!",
  });
});

// Xử lý lỗi chung
app.use((error, req, res, next) => {
  console.error("Backend error:", error);

  res.status(500).json({
    success: false,
    message: "Đã xảy ra lỗi máy chủ.",
  });
});

// Chỉ khởi chạy khi kết nối database thành công
async function startServer() {
  try {
    await poolPromise;

    app.listen(PORT, () => {
      console.log("-----------------------------------");
      console.log("EVConnect Backend đang chạy!");
      console.log(`Server: http://localhost:${PORT}`);
      console.log(`Health: http://localhost:${PORT}/api/health`);
      console.log(`Stations: http://localhost:${PORT}/api/tramsac`);
      console.log(`Admin: http://localhost:${PORT}/api/admin/stats`);
      console.log("-----------------------------------");
    });
  } catch (error) {
    console.error("Không thể khởi động Backend:", error.message);
    process.exit(1);
  }
}

startServer();

// Đóng kết nối khi tắt server
async function shutdown() {
  console.log("\nĐang đóng kết nối SQL Server...");

  try {
    const pool = await poolPromise;
    await pool.close();
  } catch (error) {
    console.error("Lỗi đóng kết nối:", error.message);
  }

  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);