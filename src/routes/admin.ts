const ADMIN_HTML = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>HoangThanh MediaHub - Quản trị</title>
  <style>
    :root { color-scheme: dark; font-family: system-ui, sans-serif; }
    body { max-width: 680px; margin: 3rem auto; padding: 0 1rem; background: #111827; color: #f9fafb; }
    main { background: #1f2937; border: 1px solid #374151; border-radius: 14px; padding: 1.5rem; }
    h1 { margin-top: 0; font-size: 1.35rem; }
    p { color: #d1d5db; line-height: 1.5; }
    label { display: block; margin: 1.2rem 0 .4rem; font-weight: 600; }
    input { box-sizing: border-box; width: 100%; padding: .75rem; border: 1px solid #4b5563; border-radius: 8px; background: #111827; color: #fff; }
    button { margin-top: 1rem; padding: .75rem; border: 0; border-radius: 8px; background: #7c3aed; color: #fff; font-weight: 700; cursor: pointer; }
    button:disabled { cursor: wait; opacity: .65; }
    .full { width: 100%; }
    .secondary { background: #374151; }
    .danger { background: #991b1b; margin: 0; white-space: nowrap; }
    .actions { display: grid; grid-template-columns: 1fr 1fr; gap: .75rem; }
    .root { display: flex; gap: .5rem; margin-top: .6rem; }
    .root input { flex: 1; }
    pre { white-space: pre-wrap; word-break: break-word; background: #111827; padding: .75rem; border-radius: 8px; min-height: 1.5rem; }
    .hint { font-size: .9rem; }
  </style>
</head>
<body>
  <main>
    <h1>HoangThanh MediaHub</h1>
    <p>Quản lý các thư viện Google Drive và cập nhật catalog.</p>
    <form id="reindex-form">
      <label for="secret">REINDEX_SECRET</label>
      <input id="secret" type="password" autocomplete="off" required>
      <button id="load" class="full secondary" type="button">Tải danh sách thư viện</button>
      <div id="libraries" hidden>
        <label>Thư viện Google Drive</label>
        <div id="roots"></div>
        <button id="add" class="full secondary" type="button">+ Thêm thư viện</button>
        <div class="actions">
          <button id="save" type="button">Lưu danh sách</button>
          <button id="save-reindex" type="button">Lưu và Reindex</button>
        </div>
      </div>
      <button id="submit" class="full" type="submit">Chỉ Reindex ngay</button>
      <button id="unmatched" class="full secondary" type="button">Xem file chưa ghép TMDB</button>
    </form>
    <p class="hint">Secret chỉ được gửi qua HTTPS trong header Authorization và không lưu trên trình duyệt. Có thể dán folder ID hoặc URL thư mục Drive.</p>
    <pre id="result" role="status"></pre>
    <h2>Link xem riêng</h2>
    <label for="viewer-name">Tên người xem</label>
    <input id="viewer-name" maxlength="80" placeholder="Ví dụ: TV nhà anh">
    <button id="issue">Tạo link addon</button>
    <button id="list-viewers" class="secondary">Danh sách người xem</button>
    <p id="share-status" role="status"></p>
    <input id="share-url" aria-label="Link cài addon riêng" readonly hidden>
    <button id="copy-share" hidden>Sao chép link</button>
    <div id="viewers"></div>
  </main>
  <script>
    const form = document.getElementById('reindex-form');
    const secret = document.getElementById('secret');
    const submit = document.getElementById('submit');
    const load = document.getElementById('load');
    const libraries = document.getElementById('libraries');
    const roots = document.getElementById('roots');
    const add = document.getElementById('add');
    const save = document.getElementById('save');
    const saveReindex = document.getElementById('save-reindex');
    const unmatched = document.getElementById('unmatched');
    const result = document.getElementById('result');
    const shareUrl = document.getElementById('share-url');
    const copyShare = document.getElementById('copy-share');
    const shareStatus = document.getElementById('share-status');
    async function viewerApi(path = '', method = 'GET', body) {
      const r = await fetch('/admin/viewers' + path, { method, headers:authHeaders(true), body });
      if (!r.ok) throw new Error((await r.json()).error || 'Yêu cầu thất bại');
      return r.status === 204 ? null : r.json();
    }
    async function listViewers() {
      const list = await viewerApi();
      const rows = document.getElementById('viewers');
      rows.replaceChildren();
      for (const viewer of list) {
        const row = document.createElement('p');
        row.textContent = viewer.name + ' · ' + new Date(viewer.created).toLocaleString('vi') + ' ';
        const revoke = document.createElement('button');
        revoke.className = 'danger'; revoke.textContent = 'Thu hồi';
        revoke.onclick = async () => {
          if (!confirm('Thu hồi link của ' + viewer.name + '?')) return;
          try { await viewerApi('/' + viewer.id, 'DELETE'); shareUrl.value = ''; shareUrl.hidden = copyShare.hidden = true;
            shareStatus.textContent = 'Đã thu hồi link của ' + viewer.name; await listViewers(); }
          catch (e) { shareStatus.textContent = e.message; }
        };
        row.append(revoke); rows.append(row);
      }
    }
    document.getElementById('list-viewers').onclick = () => listViewers().catch(e => shareStatus.textContent = e.message);
    document.getElementById('issue').onclick = async (event) => {
      const button = event.currentTarget; button.disabled = true;
      try {
        const name = document.getElementById('viewer-name').value.trim();
        const data = await viewerApi('', 'POST', JSON.stringify({name}));
        shareUrl.value = data.url; shareUrl.hidden = copyShare.hidden = false;
        shareStatus.textContent = 'Đã tạo link cho ' + name + '. Hãy sao chép ngay. Link chỉ hiển thị một lần.';
        await listViewers();
      } catch (e) { shareStatus.textContent = e.message; } finally { button.disabled = false; }
    };
    copyShare.onclick = async () => {
      try { await navigator.clipboard.writeText(shareUrl.value); shareStatus.textContent = 'Đã sao chép link'; }
      catch { shareUrl.select(); shareStatus.textContent = 'Hãy sao chép link đã chọn'; }
    };
    const buttons = [load, add, save, saveReindex, submit, unmatched];
    function setBusy(busy) { buttons.forEach((button) => button.disabled = busy); }
    function authHeaders(json = false) {
      const headers = { Authorization: 'Bearer ' + secret.value, Accept: 'application/json' };
      if (json) headers['Content-Type'] = 'application/json';
      return headers;
    }
    function addRoot(value = '') {
      const row = document.createElement('div');
      row.className = 'root';
      const input = document.createElement('input');
      input.className = 'folder-id'; input.type = 'text';
      input.placeholder = 'Folder ID hoặc URL Google Drive'; input.value = value;
      const remove = document.createElement('button');
      remove.type = 'button'; remove.className = 'danger'; remove.textContent = 'Xóa';
      remove.addEventListener('click', () => row.remove());
      row.append(input, remove); roots.append(row);
    }
    function folderIds() {
      return [...document.querySelectorAll('.folder-id')].map((input) => input.value.trim()).filter(Boolean);
    }
    async function loadLibraries() {
      if (!secret.value) throw new Error('Hãy nhập REINDEX_SECRET trước');
      const response = await fetch('/admin/libraries', { headers: authHeaders() });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Không tải được danh sách');
      roots.textContent = ''; payload.folderIds.forEach(addRoot); libraries.hidden = false;
      result.textContent = 'Đã tải ' + payload.folderIds.length + ' thư viện.';
    }
    async function saveLibraries() {
      const response = await fetch('/admin/libraries', {
        method: 'PUT', headers: authHeaders(true), body: JSON.stringify({ folderIds: folderIds() })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Không lưu được danh sách');
      result.textContent = 'Đã lưu ' + payload.folderIds.length + ' thư viện.';
    }
    async function reindex() {
      const response = await fetch('/reindex', { method: 'POST', headers: authHeaders() });
      const payload = await response.json();
      const totals = 'Catalog: ' + payload.catalogMoviesTotal + ' phim lẻ, ' + payload.catalogSeriesTotal + ' bộ phim.' +
        '\\nFile đã ghép: ' + payload.matchedFilesTotal + '; chưa ghép TMDB: ' + payload.unmatchedFilesTotal +
        '; chưa xử lý: ' + payload.unprocessedFilesTotal + '.\\n';
      result.textContent = response.ok
        ? (payload.complete ? 'Đã xử lý xong lượt quét.\\n' : 'Đã xử lý một phần, hãy bấm lại nếu còn chờ.\\n') + totals +
          (payload.unmatchedFilesTotal > 0 ? 'Bấm "Xem file chưa ghép TMDB" để xem tên file và cách sửa.\\n' : '') +
          JSON.stringify(payload, null, 2)
        : 'Lỗi ' + response.status + ': ' + (payload.error || 'Không thể reindex');
    }
    async function loadUnmatched() {
      if (!secret.value) throw new Error('Hãy nhập REINDEX_SECRET trước');
      const response = await fetch('/admin/unmatched?limit=500', { headers: authHeaders() });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Không đọc được danh sách unmatched');
      const lines = payload.items.map((item, index) =>
        (index + 1) + '. ' + item.fileName + '\\n   Loại: ' + item.category + '\\n   Lý do: ' + item.reason + '\\n   Gợi ý: ' + item.suggestion
      );
      result.textContent = 'Tổng file chưa ghép TMDB: ' + payload.total +
        '\\nHiển thị: ' + payload.returned + '\\n\\n' + (lines.join('\\n\\n') || 'Không còn file unmatched.');
    }
    load.addEventListener('click', async () => {
      setBusy(true); result.textContent = 'Đang tải danh sách...';
      try { await loadLibraries(); } catch (error) { result.textContent = 'Lỗi: ' + error.message; }
      finally { setBusy(false); }
    });
    add.addEventListener('click', () => addRoot());
    save.addEventListener('click', async () => {
      setBusy(true); result.textContent = 'Đang lưu...';
      try { await saveLibraries(); } catch (error) { result.textContent = 'Lỗi: ' + error.message; }
      finally { setBusy(false); }
    });
    saveReindex.addEventListener('click', async () => {
      setBusy(true); result.textContent = 'Đang lưu và quét Google Drive...';
      try { await saveLibraries(); await reindex(); } catch (error) { result.textContent = 'Lỗi: ' + error.message; }
      finally { secret.value = ''; setBusy(false); }
    });
    form.addEventListener('submit', async (event) => {
      event.preventDefault(); setBusy(true); result.textContent = 'Đang quét Google Drive...';
      try { await reindex(); }
      catch (error) { result.textContent = 'Không kết nối được Worker: ' + error.message; }
      finally { secret.value = ''; setBusy(false); }
    });
    unmatched.addEventListener('click', async () => {
      setBusy(true); result.textContent = 'Đang đọc danh sách file chưa ghép TMDB...';
      try { await loadUnmatched(); } catch (error) { result.textContent = 'Lỗi: ' + error.message; }
      finally { setBusy(false); }
    });
  </script>
</body>
</html>`;

export function adminPage(): Response {
  return new Response(ADMIN_HTML, {
    status: 200,
    headers: {
      "content-type": "text/html; charset=UTF-8",
      "cache-control": "no-store",
      "content-security-policy":
        "default-src 'none'; connect-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
    },
  });
}
