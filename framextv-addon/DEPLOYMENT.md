# FrameXTV deployment

## 20/10/2026 — 1.2.0 đang khắc phục, CHƯA đạt kiểm thử 2160p trên Cloudflare

- Đã deploy adapter nguồn web Valkyrie, ưu tiên trước backend; source `7125907`.
- TypeScript + 31/31 unit/regression tests pass. Không đồng nghĩa live 4K pass.
- Phim tái hiện chính xác: Spider-Man: Brand New Day, TMDB `969681`.
- Trước và sau bản sửa: Worker vẫn chỉ trả 3 nguồn Giant/Titan cho phim này.
- Backend FrameXTV `/api/stream?...provider=valkyrie` trả success=false, sources=[];
  web player còn gọi metadata service trực tiếp nên không tương đương backend API.
- Gọi metadata service cùng quy trình web từ máy local: seed HTTP 200; Miami/Boise
  đều trả các nhãn 1080p/720p/480p/2160p. Chưa xác minh dữ liệu video 2160p của phim này.
- Cùng bước seed từ Worker live: HTTP 429; sau khi bỏ gọi extractor trùng vẫn 429.
  Không kết luận chắc chắn cơ chế giới hạn/IP của upstream chỉ từ HTTP status này.
- Chẩn đoán an toàn: `/stream/movie/framex:movie:969681.json?diagnostics=1` chỉ trả
  tên bước, HTTP status hoặc tên loại lỗi, không seed, raw metadata hay URL nguồn trong diagnostics.
- Smoke suite live dừng ở kiểm tra catalog có mục trùng giữa hai trang; đây là lỗi
  bổ sung cần theo dõi, không được báo cả suite pass. Kiểm tra 2160p riêng vẫn FAIL.
- Cần lựa chọn kiến trúc tiếp theo: Nuvio provider chạy trên thiết bị, hoặc resolver
  ở máy tính/NAS/server được người dùng chấp thuận; không tự tạo dịch vụ ngoài phạm vi.
- Không xoay proxy/IP để né rate limit, không gán nhãn 4K giả, không tuyên bố đã hoàn thành.

## Lịch sử 19/10/2026: 1.1.0 — bổ sung Valkyrie

- Source được kiểm thử live: commit `4b0b9d9`.
- GitHub Actions: https://github.com/hoangtt20020/hoangthanh-mediahub/actions/runs/39211807136
  (**Success**, FrameXTV run #4; kiểm thử, build và deploy đều thành công).
- TypeScript + **25/25** kiểm thử pass; đóng gói Worker dry-run pass.
- Manifest live trả **1.1.0**. Giữ nguyên Giant/Titan, bổ sung Valkyrie cho movie/series;
  giữ nhãn Auto/4K của nguồn, không tự nâng độ phân giải hay gán HDR.
- Chạy `node scripts/smoke.mjs https://hoangthanh-framextv.hoangthanh-media-hub.workers.dev`:
  **12 PASS, 0 FAIL** sau deploy.

| Kiểm tra | Kết quả thực tế bản 1.1.0 |
|---|---|
| Manifest | HTTP 200, 1.1.0, CORS đúng |
| Movie trang đầu / trang 2 | 100 / 100 phim, không trùng |
| Series catalog | 100 bộ |
| Search Fight Club | 66 kết quả, có `framex:movie:550` |
| Metadata movie / series | Fight Club / Game of Thrones đủ 73 tập |
| Nguồn movie / tập mẫu | 3 / 3 nguồn HTTPS |
| Phụ đề mẫu | 160 mục |
| HLS mẫu thông thường | Playlist hợp lệ, HTTP 206, đọc 1024 byte video |
| Valkyrie — Interstellar (`157336`) | 5 nguồn, gồm Auto và 4K |
| Master Valkyrie | 2584×1080, **3832×1600**, 852×480, 1724×720 |
| Bản 4K Valkyrie | Playlist HTTP 200; đoạn video HTTP 206, đọc 1024 byte |

Độ phân giải 3832×1600 là biến thể trên 1080p của phim có khung hình điện ảnh.
Không đồng nghĩa mọi phim có 4K. Auto có thể tự chọn chất lượng thấp hơn;
muốn yêu cầu bản cao chọn `FrameXTV · valkyrie` → `Valkyrie (Miami 4K)` khi có.
Chưa kiểm thử phát hết phim trên TV; các kiểm tra trên xác nhận API, playlist và
dữ liệu video thật. Chỉ đọc mẫu nhỏ, không tải toàn bộ phim.

URL cài đặt không đổi:
https://hoangthanh-framextv.hoangthanh-media-hub.workers.dev/manifest.json

## Lịch sử: lần triển khai 1.0.0

- Addon version: **1.0.0**.
- Worker: https://hoangthanh-framextv.hoangthanh-media-hub.workers.dev
- Manifest: https://hoangthanh-framextv.hoangthanh-media-hub.workers.dev/manifest.json
- Worker riêng, cùng tài khoản deploy HoangThanh; không dùng KV hoặc secrets
  Google Drive, không thay đổi catalog MediaHub.
- Source được kiểm thử live: commit `2efcf69`.
- GitHub Actions: https://github.com/hoangtt20020/hoangthanh-mediahub/actions/runs/39201333157
  (**Success**, FrameXTV run #2).
- TypeScript + **22/22** kiểm thử pass; build Worker dry-run pass.
- `npm audit`: **0** vulnerabilities ở dependency của dự án FrameXTV.

## E2E thật sau deploy

Chạy bằng `node scripts/smoke.mjs https://hoangthanh-framextv.hoangthanh-media-hub.workers.dev`.
Kết quả: **11 PASS, 0 FAIL**.

| Kiểm tra | Kết quả thực tế |
|---|---|
| Manifest | 200; version 1.0.0; CORS đúng |
| Catalog movie trang đầu | 100 phim |
| Catalog movie `skip=100` | 100 phim; không trùng trang đầu |
| Catalog series | 100 bộ |
| Search Fight Club | 67 kết quả; có đúng `framex:movie:550` |
| Metadata movie | Fight Club |
| Metadata series | Game of Thrones; 73 tập, đủ từ S01E01 tới S08E06 |
| Nguồn movie mẫu | 3 nguồn HTTPS |
| Nguồn series mẫu | 3 nguồn HTTPS |
| Phụ đề phim mẫu | 160 mục từ upstream |
| Playlist và dữ liệu HLS | playlist hợp lệ; đọc 1024 byte media; HTTP 206 |

Các số lượng trên là ảnh chụp dữ liệu lúc test, không phải cam kết upstream
luôn trả cùng số lượng. Script chỉ đọc một phần nhỏ video, không tải phim.
Đã kiểm tra giao thức và dữ liệu thực trên Worker; chưa thao tác phát hết phim
trên TV hoặc từng phiên bản ứng dụng Nuvio/Stremio của người dùng.

## Cài đặt

1. Stremio: **Addons → Install via URL**, dán URL manifest phía trên.
2. Nuvio có hỗ trợ addon Stremio: **Addons → Add/Install from URL**, dán cùng URL.
3. Mở catalog **FrameXTV · Phim lẻ** hoặc **FrameXTV · Phim bộ**.
4. Chọn phim/tập rồi chọn nguồn Giant/Titan/Valkyrie. Để duyệt thêm, dùng màn hình
   **Khám phá/Discover** và cuộn tiếp; hàng trang chủ tùy giao diện có thể ngắn hơn.

Không cần REINDEX_SECRET, tài khoản Google Drive, TMDB API key hay Reindex.
Nguồn phát/phụ đề tiếng Việt tùy khả năng FrameXTV cung cấp. Một số nguồn có
proxy của chính FrameXTV trong URL; addon Worker không proxy video thêm lần nữa.
