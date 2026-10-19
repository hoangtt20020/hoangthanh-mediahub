# FrameXTV deployment — 19/10/2026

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
4. Chọn phim/tập rồi chọn nguồn Giant/Titan. Để duyệt thêm, dùng màn hình
   **Khám phá/Discover** và cuộn tiếp; hàng trang chủ tùy giao diện có thể ngắn hơn.

Không cần REINDEX_SECRET, tài khoản Google Drive, TMDB API key hay Reindex.
Nguồn phát/phụ đề tiếng Việt tùy khả năng FrameXTV cung cấp. Một số nguồn có
proxy của chính FrameXTV trong URL; addon Worker không proxy video thêm lần nữa.
