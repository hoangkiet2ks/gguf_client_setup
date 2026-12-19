// One place for selectors/URL rules if ChatGPT changes its library markup.
// Classic script shared by the isolated content world, options, SW and Node tests.
(() => {
  const BACKENDS = ['http://127.0.0.1:5174', 'https://imagegen.example.ts.net'];
  const SELECTORS = Object.freeze({ images: 'button img[src]' });
  const MAX_IMAGES = 5000;
  const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
  const MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
  const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(id);
  function isLibraryUrl(value) {
    try { const url = new URL(value); return url.origin === 'https://chatgpt.com' && !url.username && !url.password && /^\/library\/?$/.test(url.pathname); }
    catch { return false; }
  }
  function parseImageUrl(value) {
    if (typeof value !== 'string' || !value.trim()) return null;
    try {
      const url = new URL(value, 'https://chatgpt.com');
      if (url.origin !== 'https://chatgpt.com' || url.username || url.password || url.search || url.hash) return null;
      const prefix = '/api/library/files/';
      if (!url.pathname.startsWith(prefix)) return null;
      // Thực tế (khảo sát 23/10/2026): src = /api/library/files/<id 40 ký tự>/content, chuyển hướng cùng origin tới ảnh.
      const rest = url.pathname.slice(prefix.length);
      const match = rest.match(/^([^/]+)(?:\/content)?$/);
      const id = match?.[1];
      return validId(id) ? { id, url: url.href } : null;
    } catch { return null; }
  }
  function collectImages(urls) {
    const found = new Map();
    for (const url of urls) {
      const item = parseImageUrl(url);
      if (item && !found.has(item.id)) found.set(item.id, item);
      if (found.size >= MAX_IMAGES) break;
    }
    return [...found.values()];
  }
  function backendOrigin(value) {
    try {
      const url = new URL(String(value).trim());
      if (url.username || url.password || url.search || url.hash || url.pathname !== '/' || !BACKENDS.includes(url.origin)) throw new Error();
      return url.origin;
    } catch { throw new Error('Chỉ dùng http://127.0.0.1:5174 hoặc https://imagegen.example.ts.net (không có đường dẫn/query).'); }
  }
  function validateConfig(config) {
    const backend = backendOrigin(config?.backend || BACKENDS[0]);
    const token = String(config?.token || '').trim();
    if (token.length < 12 || token.length > 512 || !/^[\x21-\x7E]+$/.test(token)) throw new Error('Nhập mã truy cập APP_TOKEN hợp lệ (12–512 ký tự, không có khoảng trắng).');
    return { backend, token };
  }
  function validateIds(ids, limit = 100) {
    if (!Array.isArray(ids) || !ids.length || ids.length > limit || !ids.every(validId)) throw new Error('Danh sách mã ảnh không hợp lệ.');
    return [...new Set(ids)];
  }
  function missingIds(requested, response) {
    if (!Array.isArray(response?.missing) || !response.missing.every(id => validId(id) && requested.includes(id))) throw new Error('Backend trả danh sách ảnh thiếu không hợp lệ.');
    return [...new Set(response.missing)];
  }
  globalThis.ImageGenLibrary = Object.freeze({ BACKENDS, SELECTORS, MAX_IMAGES, MAX_IMAGE_BYTES, MIME_TYPES, validId, isLibraryUrl, parseImageUrl, collectImages, backendOrigin, validateConfig, validateIds, missingIds });
})();
