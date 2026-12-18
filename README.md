# HoangThanh MediaHub

Stremio addon dành cho thư viện phim cá nhân trong Google Drive. Addon hỗ trợ `movie` và `series`, dùng TMDB cho metadata và proxy luồng video qua Cloudflare Worker để không lộ Google Drive file ID hoặc OAuth access token cho client.

## Bản đang chạy

- Worker: `https://hoangthanh-mediahub.hoangthanh-media-hub.workers.dev`
- Tạo link cài Stremio riêng cho từng người trong trang Admin.
- Phiên bản này đã được kiểm thử E2E với Google Drive thật, gồm HTTP Range `bytes=0-1023`.

## Kiến trúc và giới hạn

- `/stream/movie/{imdbId}.json` chỉ trả URL `/proxy/movie/{imdbId}` của chính Worker.
- `/proxy/*` chỉ đọc metadata và access token đã cache trong KV, forward nguyên `Range`, rồi pipe `ReadableStream` từ Google Drive. Endpoint này không ký JWT, không refresh OAuth và không buffer file.
- Trigger `*/15 * * * *` kiểm tra token mỗi 15 phút nhưng chỉ ký JWT khi token còn tối đa 20 phút. Biên an toàn 5 phút tránh cron bị trượt qua ranh giới hết hạn, đồng thời vẫn tạo nhịp refresh thực tế khoảng 45 phút.
- Trigger `17 2 * * *` reindex mỗi ngày lúc 02:17 UTC.
- Reindex so sánh `modifiedTime`, tên file và thư mục trong `drive:index`; chỉ nhóm mới/thay đổi tạo KV write.
- Thư mục có IMDb ID và các file `S01E001` hoặc `E001` được gom thành một mục `series`. Metadata công khai nằm ở `series:{imdbId}:meta`, ánh xạ Drive riêng tư ở `series:{imdbId}:files`.
- Do Workers Free giới hạn subrequest mỗi invocation, reindex gọi TMDB theo bộ/mùa (không gọi từng tập) và trả HTTP `202` nếu còn nhóm chờ xử lý.

Dự án nhắm tới Cloudflare Workers Free plan, catalog dưới 500 phim và dưới 10 người xem đồng thời. Việc proxy video vẫn tiêu thụ request Worker; hãy theo dõi quota request hằng ngày và chính sách/quota của Google Drive API.

## Chuẩn bị Google và TMDB

1. Tạo project trong Google Cloud Console, bật **Google Drive API**.
2. Tạo Service Account, tạo JSON key, giữ lại `client_email` và `private_key`.
3. Share thư mục Drive gốc cho email Service Account với quyền **Viewer**. Các thư mục con phải kế thừa quyền hoặc được share tương ứng.
4. Tạo TMDB API v3 key tại trang cài đặt tài khoản TMDB.
5. Đặt tên file movie ưu tiên theo dạng `tt1234567 - Ten Phim (2025).mkv`. Với series, đặt tên thư mục dạng `tt0088509 - Dragon Ball (1986)` và file dạng `S01E001 - Ten tap.mkv` hoặc `E001 - Ten tap.mkv`. Nếu thiếu IMDb ID ở thư mục, addon tìm TMDB theo tên và năm.

Không commit file JSON của Service Account, `.dev.vars`, access token hoặc bất kỳ secret nào.

## Cài đặt và kiểm tra local

```bash
npm install
copy .dev.vars.example .dev.vars
npm run cf-types
npm run check
npm run dev
```

Điền giá trị thật vào `.dev.vars`. Với `wrangler dev --test-scheduled`, có thể gọi scheduled handler local theo hướng dẫn Wrangler hiển thị.

## Tạo KV và cấu hình

```bash
npx wrangler login
npx wrangler kv namespace create MEDIAHUB_KV
npx wrangler kv namespace create MEDIAHUB_KV_preview
```

Điền hai ID thật vào `id` và `preview_id` của `wrangler.toml`. Cấu hình đã chứa đúng hai Cron Trigger:

```toml
[triggers]
crons = ["*/15 * * * *", "17 2 * * *"]
```

## Set secrets

Chạy từng lệnh và nhập giá trị tại prompt ẩn của Wrangler:

```bash
npx wrangler secret put TMDB_API_KEY
npx wrangler secret put GDRIVE_SA_CLIENT_EMAIL
npx wrangler secret put GDRIVE_SA_PRIVATE_KEY
npx wrangler secret put GDRIVE_FOLDER_ID
npx wrangler secret put REINDEX_SECRET
```

Private key phải bao gồm cả `-----BEGIN PRIVATE KEY-----` và `-----END PRIVATE KEY-----`; code chấp nhận cả newline thật và chuỗi `\n`.

`GDRIVE_FOLDER_ID` là thư viện chính. Có thể thêm nhiều thư viện bằng biến thường
`GDRIVE_FOLDER_IDS`, ngăn cách ID bằng dấu phẩy, dấu chấm phẩy hoặc xuống dòng. Scanner
gộp và khử trùng lặp file từ mọi thư viện. Nếu một thư viện tạm thời trả 403/404,
những thư viện còn lại vẫn được quét và catalog hiện có không bị xóa nhầm; kết quả
reindex trả `rootsConfigured`, `rootsScanned`, `rootsFailed` và `complete: false`.

## Deploy

```bash
npm run check
npx wrangler deploy --minify
```

Sau deploy, chờ trigger 15 phút gần nhất tạo `gdrive:access_token`. Có thể kiểm tra key mà không in token:

```bash
npx wrangler kv key get gdrive:access_token --binding MEDIAHUB_KV --remote
```

Khởi chạy reindex thủ công. Header được khuyến nghị vì query string có thể xuất hiện trong access log:

```bash
curl -H "Authorization: Bearer YOUR_REINDEX_SECRET" https://hoangthanh-mediahub.hoangthanh-media-hub.workers.dev/reindex
```

Nếu response là `202`, gọi lại đến khi `complete: true`. Có thể xem structured logs bằng:

```bash
npx wrangler tail hoangthanh-mediahub
```

Nếu không muốn dùng dòng lệnh, mở trang quản trị:

`https://hoangthanh-mediahub.hoangthanh-media-hub.workers.dev/admin`

Nhập `REINDEX_SECRET` vào ô mật khẩu rồi bấm **Reindex ngay**. Secret chỉ được gửi bằng header HTTPS và không được lưu trong trình duyệt.

Trang Admin cũng cho phép quản lý động danh sách thư viện Drive:

1. Nhập `REINDEX_SECRET` và bấm **Tải danh sách thư viện**.
2. Dán folder ID hoặc URL Google Drive để thêm thư viện; bấm **Xóa** ở dòng cần bỏ.
3. Bấm **Lưu danh sách** hoặc **Lưu và Reindex**.

Danh sách được lưu trong KV dưới cấu hình riêng và trở thành nguồn cấu hình chính
cho các lần reindex sau. Trước lần lưu đầu tiên, Worker vẫn dùng
`GDRIVE_FOLDER_ID` và `GDRIVE_FOLDER_IDS` hiện có. Hệ thống yêu cầu giữ ít nhất
một thư viện và hỗ trợ tối đa 20 thư viện. Xóa một thư viện khỏi danh sách chỉ có
hiệu lực sau khi bấm lưu; lần reindex kế tiếp sẽ loại nội dung không còn nằm trong
bất kỳ thư viện đang cấu hình nào.

Để kiểm tra các file đã quét nhưng chưa ghép được TMDB, nhập `REINDEX_SECRET` rồi bấm
**Xem file chưa ghép TMDB**. Trang sẽ hiển thị tên file, loại movie/series, lý do thất bại
và mẫu tên nên đổi sang. Endpoint tương ứng là `GET /admin/unmatched` và chỉ yêu cầu
Bearer `REINDEX_SECRET`; dữ liệu này không được Stremio truy cập.

## Tự động deploy từ GitHub

Repository có sẵn workflow `.github/workflows/deploy.yml`. Mỗi lần push lên `main`, GitHub sẽ chạy `npm run check` trước; nếu pass thì chạy `wrangler deploy --minify`.

Trong GitHub repository, tạo hai **Actions secrets**:

- `CLOUDFLARE_API_TOKEN`: API Token chỉ có quyền deploy Workers (Workers Scripts Edit).
- `CLOUDFLARE_ACCOUNT_ID`: Account ID của tài khoản Cloudflare.

Các secret runtime của addon (`TMDB_API_KEY`, Google Service Account và `REINDEX_SECRET`) vẫn giữ ở Cloudflare Worker, không đưa lên GitHub. Có thể thay workflow này bằng Workers Builds trong Cloudflare Dashboard nếu muốn Cloudflare quản lý CI/CD trực tiếp.

## Endpoint

Stremio gửi phân trang và tìm kiếm trong đường dẫn theo giao thức addon:
`/catalog/movie/hoangthanh-mediahub/skip=100.json` hoặc
`/catalog/movie/hoangthanh-mediahub/search=Big%20Hero&skip=0.json`.
Worker hỗ trợ cách này cho cả movie và series, cùng URL query cũ bên dưới.
Mỗi trang có tối đa 100 mục; ở màn hình Khám phá (Discover), chọn catalog
MediaHub và cuộn tiếp để tải trang sau. Hàng gợi ý trên trang chủ có thể chỉ
hiển thị một phần catalog tùy ứng dụng Stremio; addon không điều khiển giao diện đó.

`complete: true` trong Reindex nghĩa là lượt xử lý không còn công việc chờ hoặc
lỗi, không đảm bảo tất cả file đã ghép được TMDB. `indexed`, `unmatched`,
`moviesIndexed`, `seriesIndexed` và `episodesIndexed` chỉ là số liệu của lượt này.
Các trường `catalogMoviesTotal` và `catalogSeriesTotal` cho biết tổng số mục
trong catalog. `matchedFilesTotal`, `unmatchedFilesTotal`, `unprocessedFilesTotal`
phân loại toàn bộ file video của lần quét; tổng ba trường bằng `scanned`.
File trùng IMDb và các tập trong cùng bộ không tạo thêm thẻ catalog.
Nếu thư mục quét lỗi, các tổng file chỉ tính phần quét được, còn catalog có thể
giữ dữ liệu cũ để tránh xóa nhầm. Dùng nút **Xem file chưa ghép TMDB** để sửa tên.

Các đường dẫn Stremio dưới đây có tiền tố `/v/{token}` riêng cho mỗi người xem.

- `GET /manifest.json`
- `GET /catalog/movie/hoangthanh-mediahub.json?skip=0&search=...`
- `GET /catalog/series/hoangthanh-mediahub-series.json?skip=0&search=...`
- `GET /meta/movie/{imdbId}.json`
- `GET /meta/series/{imdbId}.json` (trả danh sách tập)
- `GET /stream/movie/{imdbId}.json`
- `GET /stream/series/{imdbId}:{season}:{episode}.json`
- `GET|HEAD /proxy/movie/{imdbId}`
- `GET|HEAD /proxy/series/{imdbId}/{season}/{episode}`
- `GET|POST /reindex` (Bearer token hoặc `?secret=...`)
- `GET /admin` (trang nút Reindex thủ công)
- `GET /admin/unmatched` (danh sách file chưa ghép TMDB, yêu cầu Bearer token)
- `/internal/refresh-token` luôn trả 404 từ HTTP công khai; chỉ scheduled handler gọi logic refresh nội bộ.

## Cài vào Stremio

Trong trang Admin, nhập REINDEX_SECRET, đặt tên người xem và bấm **Tạo link addon**. Sao chép link vừa tạo vào **Stremio → Addons → Install via URL**.

Để khóa một link đã gửi, mở **Danh sách người xem**, chọn **Thu hồi** rồi xác nhận. Mỗi yêu cầu mới dùng link đó sẽ bị chặn.

Các catalog **HoangThanh MediaHub - Movies** và **HoangThanh MediaHub - Series** sẽ xuất hiện sau khi reindex hoàn tất. Mở Dragon Ball để chọn từng tập; proxy vẫn hỗ trợ seek bằng HTTP Range.

## Checklist E2E

1. `GET /v/{token}/manifest.json` trả JSON đúng schema.
2. Gọi `/reindex` đến `complete: true`, rồi đọc `catalog:index` từ KV.
3. Catalog trả phim thật; lấy một `imdbId`.
4. Stream response chỉ chứa URL proxy của Worker.
5. Proxy không Range trả `200` và `Content-Length`.
6. Proxy với `Range: bytes=0-1023` trả `206`, `Content-Range` và đúng 1024 byte.
7. `gdrive:access_token` có `expiresAt` trong tương lai.

Không coi deploy hoàn tất nếu một bước trên chưa pass.
