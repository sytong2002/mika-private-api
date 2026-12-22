# MIKA Private API — bản nền tảng

Backend Node.js + Express + PostgreSQL + Socket.IO, thiết kế theo các endpoint mà source Flutter `mika_managed` đang gọi.

## Có trong bản này
- Đăng ký/đăng nhập theo đúng response Flutter đang đọc: `status`, `token`, `data.user`.
- Mã hóa mật khẩu bcrypt, JWT 30 ngày, hồ sơ `/users/me`, cập nhật hồ sơ/mật khẩu.
- Tìm người dùng, danh sách followers/following, categories.
- API đọc danh sách phòng, sự kiện và podcast ở mức nền tảng.
- Super Admin bootstrap bằng biến môi trường; API xem tổng quan, danh sách user, khóa/mở khóa, đổi role và nhật ký.
- Socket.IO xác thực JWT ở bước kết nối.

## Triển khai nhanh trên Render
1. Tạo repository GitHub mới và upload toàn bộ thư mục này.
2. Tạo PostgreSQL database trên Render.
3. Tạo Web Service từ repo (Dockerfile) hoặc dùng `render.yaml`.
4. Thiết lập `SUPERADMIN_EMAIL` và `SUPERADMIN_PASSWORD` (tối thiểu 14 ký tự), `JWT_SECRET` dài/ngẫu nhiên, `DATABASE_URL`.
5. Sau khi deploy, kiểm tra `https://TEN-MIEN/health`.

## Kết nối Flutter
Build APK với:
- `--dart-define=MIKA_API_URL=https://TEN-MIEN/api/`
- `--dart-define=MIKA_SOCKET_URL=https://TEN-MIEN/`

Source Flutter đã có `String.fromEnvironment` cho hai biến này. Không nhập dấu `/` thiếu ở cuối.

## Lưu ý rất quan trọng
Đây là **backend nền tảng**, chưa phải bản thay thế hoàn chỉnh backend cũ. Source Flutter còn gọi nhiều nghiệp vụ chưa được tái tạo đầy đủ:
- tạo phòng, cấp quyền speaker, kết thúc phòng và luồng Socket.IO realtime;
- upload ảnh/avatar, audio podcast, Cloudinary/media signing;
- like podcast, event edit/delete, follow/unfollow, quên mật khẩu qua email;
- Agora token/server-side RTC credential.
Các endpoint liên quan hiện chưa triển khai đầy đủ hoặc trả 501. Không build APK production trỏ sang API này cho đến khi hoàn tất các nghiệp vụ đó và kiểm thử end-to-end.

## Tạo Super Admin
Lần khởi động đầu, nếu email chưa tồn tại, backend tạo tài khoản từ `SUPERADMIN_EMAIL` và `SUPERADMIN_PASSWORD`. Không có mật khẩu mặc định. Đổi mật khẩu/secret trước khi public repo. Không commit `.env`.

## Kiểm thử tối thiểu
```bash
npm install
cp .env.example .env
# Điền DATABASE_URL và các secret
npm start
```
`POST /api/v1/users/signup` JSON:
```json
{"name":"Test User","email":"test@example.com","password":"StrongPass123!","passwordConfirm":"StrongPass123!","country":"vn","language":"vi","userType":"podcaster"}
```
Sau đó dùng token trả về trong `Authorization: Bearer <token>` để gọi `/api/v1/users/me`.
