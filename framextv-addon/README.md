# HoangThanh FrameXTV

Addon độc lập cho Stremio và ứng dụng Nuvio hỗ trợ giao thức addon Stremio.
Nguồn dữ liệu là API được giao diện công khai của https://framextv.xyz sử dụng.
Không cần Google Drive, TMDB API key, KV hoặc secret runtime.

## Chức năng

- Catalog phim lẻ và phim bộ, tìm kiếm, poster và mô tả.
- Phân trang chuẩn Stremio: 100 mục/trang, gộp các trang 20 mục từ FrameXTV.
  Có xử lý trang upstream bị lọc còn 19 mục; cache vị trí tiếp nối để cuộn tiếp
  mà không lặp hoặc bỏ qua phim. Khi cache mất và nhảy thẳng tới trang quá xa,
  addon có thể yêu cầu tải lại từ các trang trước thay vì vượt ngân sách request.
- Metadata phim bộ theo mùa/tập; tập không lấy được tên dùng nhãn `Tập N`.
- Nguồn HTTPS từ Giant, Titan và Valkyrie, kèm phụ đề mà API cung cấp.
- Từ 1.2.0, Valkyrie còn lấy nguồn từ API metadata mà web player gọi trực tiếp
  (Miami/Boise, dự phòng Atlanta/Phoenix), trước backend FrameXTV.
  Backend có thể trả rỗng trong khi web vẫn có nguồn; không chỉ gọi backend nữa.
  Không chạy trùng hai extractor Valkyrie để tránh xin seed lặp; backend chỉ dự phòng.
  Kết quả thành công cache 30 giây; lỗi không cache. Nguồn độ phân giải cao đứng trước.
- Giữ nguyên các lựa chọn chất lượng của nguồn, gồm Auto và 4K nếu phim có sẵn.
  Auto là chất lượng tự động, không bảo đảm luôn chọn 4K; chọn dòng `4K` riêng
  nếu muốn yêu cầu bản chất lượng cao. Không tự nâng độ phân giải hoặc gán HDR.
- Dùng namespace `framex:` để không nhầm mã TMDB thành IMDb hay trộn metadata
  với MediaHub Google Drive. Nguồn này xuất hiện khi mở phim trong catalog FrameXTV;
  phiên bản đầu chưa bổ sung nguồn cho trang phim IMDb từ catalog của addon khác.
- Cache JSON ở edge bằng Cache API, không ghi KV. Không cache lỗi/no-source.
- Worker chỉ xử lý dữ liệu/link; URL video do FrameXTV trả được đưa cho player.
  Một số URL do nguồn cung cấp đã đi qua proxy của chính FrameXTV. Addon không
  tự tải phim, lưu phim hoặc proxy dữ liệu video.

## Giới hạn thực tế

API FrameXTV có phim trong catalog nhưng không phải phim nào cũng có nguồn phát.
Addon không hứa phát được toàn bộ catalog. Nguồn có thể hết hạn, giới hạn IP hoặc
thay đổi; mở lại danh sách nguồn để lấy link mới. HLS/header support tùy player;
ưu tiên Stremio Android TV hoặc Nuvio native. Không có nguồn thì trả `streams: []`.
Phụ đề tiếng Việt chỉ xuất hiện khi nguồn có sẵn, addon không tự dịch.

Mùa đặc biệt số 0 không được đưa vào danh sách mặc định. Tối đa 20 mùa được lấy
metadata tập chi tiết; mùa sau vẫn có danh sách tập từ `episode_count`, tránh mất
mùa trên những bộ rất dài. Đây là ngân sách request, không giới hạn số phim.

Đây là addon không chính thức. Adapter Valkyrie gọi các dịch vụ metadata công khai
`api.wecollege.net` và `enc-dec.app/api/dec-videasy` giống web player; không sao chép
thuật toán giải mã frontend, không giải mã video/DRM, không vượt đăng nhập/CAPTCHA.
Không trả seed tạm cho player, không lưu seed trong KV hay log. Chỉ sử dụng các nội
dung anh có quyền truy cập. Các dịch vụ upstream này có thể thay đổi hoặc ngừng hoạt động.

## Phát triển

```sh
npm ci
npm run check
npm run dev
```

Worker là dự án riêng ở thư mục này, không đọc thư viện Drive hay secrets của
HoangThanh MediaHub. Tài khoản deploy do GitHub Actions secrets cấp, không ghi
account ID hoặc token vào source.

## Deploy

Workflow `.github/workflows/framextv.yml` ở repository gốc kiểm thử, đóng gói và
deploy Worker `hoangthanh-framextv` khi thư mục này thay đổi trên `main`.
Worker chạy trên Workers Free; không yêu cầu dịch vụ trả phí hoặc cron.
Nếu deploy thủ công, đăng nhập tài khoản cần dùng, chạy `npm run build`, rồi
`npm run deploy`. Luôn lấy hostname thật từ kết quả deploy.

## Cài đặt

Manifest đang chạy:
https://hoangthanh-framextv.hoangthanh-media-hub.workers.dev/manifest.json

Kết quả kiểm thử live và thông tin deploy: xem `DEPLOYMENT.md`.

- Stremio: Addons → Install via URL → dán URL manifest.
- Nuvio: Addons → Add/Install from URL → dán cùng URL manifest.
- Mở catalog **FrameXTV · Phim lẻ** hoặc **FrameXTV · Phim bộ**, chọn phim/tập,
  sau đó chọn nguồn Giant, Titan hoặc Valkyrie. Nếu một nguồn lỗi, thử nguồn khác.
  Ví dụ Interstellar có thể có dòng `Valkyrie (Miami 4K)`; không phải phim nào
  cũng có bản 4K và khả năng phát còn tùy đường truyền, codec/player của thiết bị.
- Dùng Khám phá/Discover và cuộn tiếp để tải thêm 100 mục; hàng trang chủ có thể
  chỉ hiển thị một phần tùy giao diện ứng dụng.

## API đã kiểm tra

- `GET /api/discover?type=movie|tv&page=N`
- `GET /api/search?q=...&type=movie|tv&page=N`
- `GET /api/details?id=TMDB_ID&type=movie|tv`
- `GET /api/season?id=TMDB_ID&season=N`
- `GET /api/stream?id=TMDB_ID&type=movie|tv&provider=giant|titan|valkyrie`
  (thêm `season`, `episode` cho TV)

Backend chính `https://api.framextv.tech`, dự phòng `.xyz` và `.cc`, đúng danh
sách trong module cấu hình công khai của FrameXTV ngày 19/10/2026. API này không
có cam kết ổn định; thay đổi upstream có thể cần cập nhật adapter.

Giao thức: https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md
