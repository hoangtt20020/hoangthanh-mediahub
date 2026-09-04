const ADMIN_HTML = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>HoangThanh MediaHub - Reindex</title>
  <style>
    :root { color-scheme: dark; font-family: system-ui, sans-serif; }
    body { max-width: 560px; margin: 3rem auto; padding: 0 1rem; background: #111827; color: #f9fafb; }
    main { background: #1f2937; border: 1px solid #374151; border-radius: 14px; padding: 1.5rem; }
    h1 { margin-top: 0; font-size: 1.35rem; }
    p { color: #d1d5db; line-height: 1.5; }
    label { display: block; margin: 1.2rem 0 .4rem; font-weight: 600; }
    input { box-sizing: border-box; width: 100%; padding: .75rem; border: 1px solid #4b5563; border-radius: 8px; background: #111827; color: #fff; }
    button { margin-top: 1rem; width: 100%; padding: .75rem; border: 0; border-radius: 8px; background: #7c3aed; color: #fff; font-weight: 700; cursor: pointer; }
    button:disabled { cursor: wait; opacity: .65; }
    pre { white-space: pre-wrap; word-break: break-word; background: #111827; padding: .75rem; border-radius: 8px; min-height: 1.5rem; }
    .hint { font-size: .9rem; }
  </style>
</head>
<body>
  <main>
    <h1>HoangThanh MediaHub</h1>
    <p>Reindex Google Drive để cập nhật phim và series mới.</p>
    <form id="reindex-form">
      <label for="secret">REINDEX_SECRET</label>
      <input id="secret" type="password" autocomplete="off" required>
      <button id="submit" type="submit">Reindex ngay</button>
    </form>
    <p class="hint">Secret chỉ được gửi qua HTTPS trong header Authorization và không lưu trên trình duyệt.</p>
    <pre id="result" role="status"></pre>
  </main>
  <script>
    const form = document.getElementById('reindex-form');
    const secret = document.getElementById('secret');
    const submit = document.getElementById('submit');
    const result = document.getElementById('result');
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      submit.disabled = true;
      result.textContent = 'Đang quét Google Drive...';
      try {
        const response = await fetch('/reindex', {
          method: 'POST',
          headers: { Authorization: 'Bearer ' + secret.value, Accept: 'application/json' }
        });
        const payload = await response.json();
        result.textContent = response.ok
          ? (payload.complete ? 'Hoàn tất:\\n' : 'Đã xử lý một phần, hãy bấm lại nếu còn chờ:\\n') + JSON.stringify(payload, null, 2)
          : 'Lỗi ' + response.status + ': ' + (payload.error || 'Không thể reindex');
      } catch (error) {
        result.textContent = 'Không kết nối được Worker: ' + error.message;
      } finally {
        secret.value = '';
        submit.disabled = false;
      }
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
