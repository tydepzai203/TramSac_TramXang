/*
    CHI TIẾT MỘT TRẠM
    -----------------
    File này chỉ chứa phần truy vấn dữ liệu, nhận vào một pool mssql đã kết nối.

    CÁCH GẮN VÀO ROUTE (trong file route /api/tramsac của bạn):

        const { getTramDetail } = require("./tramDetail");

        // QUAN TRỌNG: đặt route này SAU route "/categories",
        // nếu không "/categories" sẽ bị hiểu nhầm là một :id
        router.get("/:id", async (req, res) => {
            try {
                const pool = await getPool();   // <-- dùng đúng cách lấy pool hiện có của bạn
                const data = await getTramDetail(pool, req.params.id);

                if (!data) {
                    return res.status(404).json({
                        success: false,
                        message: "Không tìm thấy trạm."
                    });
                }

                res.json({
                    success: true,
                    message: "Lấy chi tiết trạm thành công!",
                    data
                });
            } catch (error) {
                console.error("Lỗi lấy chi tiết trạm:", error);
                res.status(500).json({
                    success: false,
                    message: "Không thể lấy chi tiết trạm."
                });
            }
        });
*/

const sql = require("mssql");

async function getTramDetail(pool, rawId) {
    // MaTram là BIGINT: chỉ nhận chuỗi toàn chữ số
    if (!/^\d{1,18}$/.test(String(rawId))) {
        return null;
    }

    const id = String(rawId);
    const query = (text) =>
        pool.request().input("id", sql.BigInt, id).query(text);

    const [tram, anh, trusac, cotbom, giaHienHanh, dichvu] =
        await Promise.all([
            // 1. Thông tin chung (giờ TIME đổi thành chuỗi HH:mm để khỏi lệch múi giờ)
            query(`
                SELECT
                    t.MaTram, t.Ten, t.DiaChi, t.TinhThanh, t.QuanHuyen, t.PhuongXa,
                    t.ViDo, t.KinhDo,
                    CONVERT(VARCHAR(5), t.GioMoCua, 108)  AS GioMoCua,
                    CONVERT(VARCHAR(5), t.GioDongCua, 108) AS GioDongCua,
                    t.MoCua24Gio, t.SoDienThoai, t.MoTa,
                    t.DiemTrungBinh, t.TongLuotDanhGia,
                    t.TrangThai, t.NguonTao,
                    lt.MaLoaiTram, lt.TenLoai, lt.HoTroSac, lt.HoTroNhienLieu
                FROM dbo.Tram t
                JOIN dbo.LoaiTram lt ON lt.MaLoaiTram = t.MaLoaiTram
                WHERE t.MaTram = @id AND t.DaXoa = 0
            `),

            // 2. Ảnh
            query(`
                SELECT MaAnh, DuongDan, ChuThich, LaAnhDaiDien
                FROM dbo.AnhTram
                WHERE MaTram = @id
                ORDER BY LaAnhDaiDien DESC, MaAnh
            `),

            // 3. Trụ sạc và cổng sạc
            query(`
                SELECT
                    ts.MaTru, ts.MaSo, ts.CongSuatKW, ts.TrangThai AS TrangThaiTru,
                    cs.MaCong, cs.CongSuatToiDaKW, cs.TrangThai AS TrangThaiCong,
                    lc.TenLoai AS TenLoaiCong, lc.TieuChuan, lc.LoaiDong
                FROM dbo.TruSac ts
                LEFT JOIN dbo.CongSac cs ON cs.MaTru = ts.MaTru
                LEFT JOIN dbo.LoaiCongSac lc ON lc.MaLoaiCongSac = cs.MaLoaiCongSac
                WHERE ts.MaTram = @id
                ORDER BY ts.MaSo, cs.MaCong
            `),

            // 4. Cột bơm và loại nhiên liệu
            query(`
                SELECT
                    cb.MaCotBom, cb.MaSo, cb.TrangThai,
                    nl.MaLoaiNhienLieu, nl.TenLoai AS TenNhienLieu, nl.DonVi
                FROM dbo.CotBom cb
                JOIN dbo.LoaiNhienLieu nl ON nl.MaLoaiNhienLieu = cb.MaLoaiNhienLieu
                WHERE cb.MaTram = @id
                ORDER BY cb.MaSo
            `),

            // 5. Giá đang có hiệu lực hôm nay
            query(`
                SELECT
                    mg.MaGia, mg.DonGia, mg.DonVi, mg.HieuLucTu, mg.NgayCapNhat,
                    mg.MaLoaiCongSac,   lc.TenLoai AS TenLoaiCong,
                    mg.MaLoaiNhienLieu, nl.TenLoai AS TenNhienLieu
                FROM dbo.MucGia mg
                LEFT JOIN dbo.LoaiCongSac lc   ON lc.MaLoaiCongSac   = mg.MaLoaiCongSac
                LEFT JOIN dbo.LoaiNhienLieu nl ON nl.MaLoaiNhienLieu = mg.MaLoaiNhienLieu
                WHERE mg.MaTram = @id
                  AND mg.HieuLucTu <= CAST(SYSDATETIME() AS DATE)
                  AND (mg.HieuLucDen IS NULL OR mg.HieuLucDen >= CAST(SYSDATETIME() AS DATE))
                ORDER BY mg.MaGia
            `),

            // 6. Dịch vụ, tiện ích
            query(`
                SELECT dv.MaDichVu, dv.Ten, dv.MoTa, dv.DuongDanBieuTuong, td.GhiChu
                FROM dbo.Tram_DichVu td
                JOIN dbo.DichVuTienIch dv ON dv.MaDichVu = td.MaDichVu
                WHERE td.MaTram = @id AND dv.DangHoatDong = 1
                ORDER BY dv.Ten
            `)
        ]);

    if (tram.recordset.length === 0) {
        return null;
    }

    // Gom các dòng (trụ × cổng) thành: trụ -> danh sách cổng
    const truMap = new Map();

    for (const row of trusac.recordset) {
        if (!truMap.has(row.MaTru)) {
            truMap.set(row.MaTru, {
                MaTru: row.MaTru,
                MaSo: row.MaSo,
                CongSuatKW: row.CongSuatKW,
                TrangThai: row.TrangThaiTru,
                Cong: []
            });
        }

        if (row.MaCong != null) {
            truMap.get(row.MaTru).Cong.push({
                MaCong: row.MaCong,
                TenLoaiCong: row.TenLoaiCong,
                TieuChuan: row.TieuChuan,
                LoaiDong: row.LoaiDong,
                CongSuatToiDaKW: row.CongSuatToiDaKW,
                TrangThaiCong: row.TrangThaiCong
            });
        }
    }

    return {
        ...tram.recordset[0],
        Anh: anh.recordset,
        TruSac: [...truMap.values()],
        CotBom: cotbom.recordset,
        MucGia: giaHienHanh.recordset,
        DichVu: dichvu.recordset
    };
}

module.exports = { getTramDetail };