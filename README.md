# Điểm danh hội nghị bằng mã QR

Màn hình ở sảnh chiếu mã QR đổi mỗi 10 giây. CBNV quét, nhập email, xác nhận tên rồi thấy ghế của mình; ghế đó sáng lên trên màn chiếu theo thời gian thực. Có thể bật thêm khoanh vùng GPS. Lễ tân hỗ trợ bằng cách quét thẻ QR riêng của từng người hoặc nhập tay. Hệ thống chạy trên một máy trong mạng nội bộ hoặc trên Railway.

## Cài đặt

1. Cài [Node.js](https://nodejs.org) bản 20 trở lên.
2. Tải mã nguồn về, bấm đúp `CHAY HE THONG.bat`. Lần đầu cần internet để tự cài thư viện.
3. Tại trang Quản trị, bấm "Tải file mẫu", điền danh sách và sơ đồ, rồi "Nạp file Excel".

Trang "Thiết kế sơ đồ" cho phép kéo thả ghế, bàn tròn, sân khấu và xếp CBNV vào chỗ.

Trang này đọc được bản vẽ AutoCAD (DWG, DXF) ngay trên trình duyệt nhờ thư viện [libredwg-web](https://github.com/mlightcad/libredwg-web), giấy phép GPL-3.0, cài qua npm.

Xem `HUONG DAN.txt` để biết cách dùng trong ngày hội nghị.

## Chạy trên Railway

| Mục | Giá trị |
|---|---|
| Biến `ADMIN_PASSWORD` | Bắt buộc, tối thiểu 10 ký tự |
| Postgres | Thêm PostgreSQL vào cùng project |
| Biến `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| Networking | Generate Domain, sau đó deploy lại |
| Số bản chạy | 1 replica |

Dùng tên miền riêng khác thì đặt thêm biến `PUBLIC_URL`, ví dụ `https://diemdanh.example.com`.

Có `DATABASE_URL` thì dữ liệu lưu trong Postgres, mỗi lượt điểm danh được ghi xong mới báo thành công. Không có thì lưu vào `data/data.json`, dùng cho laptop không có internet.

## Dữ liệu riêng

Danh sách CBNV, kết quả điểm danh, mã đăng nhập (`data/`) và mọi file Excel đều nằm trong `.gitignore`, không được đưa lên GitHub.
