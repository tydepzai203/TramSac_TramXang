// Cách dùng:
//   node scripts/createAdmin.js <email> <tenDangNhap> <matKhau> [Họ tên]
// Nếu tài khoản đã tồn tại thì chỉ cấp thêm vai trò quản trị viên.

const bcrypt = require("bcryptjs");
const { sql, poolPromise } = require("../config/db");

async function main() {
  const [rawEmail, rawUsername, password, ...nameParts] =
    process.argv.slice(2);

  if (!rawEmail || !rawUsername || !password) {
    console.log(
      "Cách dùng: node scripts/createAdmin.js <email> <tenDangNhap> <matKhau> [Họ tên]"
    );
    process.exit(1);
  }

  const email = rawEmail.trim().toLowerCase();
  const username = rawUsername.trim();
  const fullName = nameParts.join(" ").trim() || "Quản trị viên";

  if (password.length < 8) {
    console.log("Mật khẩu phải có ít nhất 8 ký tự.");
    process.exit(1);
  }

  const pool = await poolPromise;

  const existing = await pool.request()
    .input("email", sql.NVarChar(254), email)
    .input("username", sql.NVarChar(60), username)
    .query(`
      SELECT TOP 1 MaTaiKhoan
      FROM dbo.TaiKhoan
      WHERE Email = @email OR TenDangNhap = @username;
    `);

  let accountId;

  if (existing.recordset.length > 0) {
    accountId = existing.recordset[0].MaTaiKhoan;
    console.log(`Tài khoản đã tồn tại (ID ${accountId}), chỉ cấp thêm vai trò admin.`);
  } else {
    const hash = await bcrypt.hash(password, 12);

    const created = await pool.request()
      .input("email", sql.NVarChar(254), email)
      .input("username", sql.NVarChar(60), username)
      .input("hash", sql.NVarChar(255), hash)
      .query(`
        INSERT INTO dbo.TaiKhoan (Email, TenDangNhap, MatKhauHash)
        OUTPUT INSERTED.MaTaiKhoan
        VALUES (@email, @username, @hash);
      `);

    accountId = created.recordset[0].MaTaiKhoan;

    await pool.request()
      .input("id", sql.BigInt, accountId)
      .input("name", sql.NVarChar(120), fullName)
      .query(`
        INSERT INTO dbo.HoSoCaNhan (MaTaiKhoan, HoTen)
        VALUES (@id, @name);
      `);

    console.log(`Đã tạo tài khoản mới (ID ${accountId}).`);
  }

  await pool.request()
    .input("id", sql.BigInt, accountId)
    .query(`
      INSERT INTO dbo.TaiKhoan_VaiTro (MaTaiKhoan, MaVaiTro)
      SELECT @id, vt.MaVaiTro
      FROM dbo.VaiTro vt
      WHERE vt.TenVaiTro IN (N'QUAN_TRI_VIEN', N'NGUOI_DUNG')
        AND NOT EXISTS (
          SELECT 1
          FROM dbo.TaiKhoan_VaiTro x
          WHERE x.MaTaiKhoan = @id
            AND x.MaVaiTro = vt.MaVaiTro
        );
    `);

  console.log(`Xong. ${username} đã có vai trò QUAN_TRI_VIEN.`);

  await pool.close();
  process.exit(0);
}

main().catch((error) => {
  console.error("Lỗi:", error.message);
  process.exit(1);
});