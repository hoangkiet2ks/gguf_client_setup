import './library-rules.js';
const rules = globalThis.ImageGenLibrary;
// Prevent content scripts (including our isolated library script) from reading the token.
const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
const sessions = new Map();
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
chrome.tabs.onRemoved.addListener(tabId => stopSession(tabId));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.token || changes.backend)) {
    for (const tabId of sessions.keys()) stopSession(tabId);
  }
});

function stopSession(tabId, expected) {
  const session = sessions.get(tabId);
  if (expected && session !== expected) { expected.controller.abort(); return; }
  session?.controller.abort();
  sessions.delete(tabId);
}
function errorText(error) {
  // Never echo a server response, URL, token or browser exception back into ChatGPT DOM.
  return error.safeMessage || 'Không kết nối được ImageGen hoặc lượt chạy đã hết hạn. Kiểm tra cấu hình/Tailscale rồi tự bấm lại; ảnh đã lưu sẽ được bỏ qua.';
}
const fail = text => Object.assign(new Error('Extension operation failed'), { safeMessage: text });
async function backendRequest(session, path, options) {
  const timer = setTimeout(() => session.controller.abort(), 44000);
  try {
    const response = await fetch(`${session.config.backend}${path}`, {
      ...options,
      headers: { ...options.headers, Authorization: `Bearer ${session.config.token}` },
      credentials: 'omit', cache: 'no-store', redirect: 'error', signal: session.controller.signal,
    });
    if (response.status === 401) throw fail('Mã truy cập không đúng. Mở Cấu hình để nhập lại.');
    if (response.status === 403) throw fail('Backend từ chối extension. Kiểm tra ALLOWED_ORIGINS với đúng ID extension.');
    if (response.status === 404) throw fail('Backend chưa có chức năng nhập ảnh ChatGPT. Chờ Claude hoàn tất/cập nhật backend.');
    if (response.status === 429) throw fail('Đang bị giới hạn yêu cầu. Đã dừng; hãy thử lại sau.');
    if (!response.ok) throw fail(`Backend báo lỗi ${response.status}. Đã dừng để không gửi lặp.`);
    return await response.json();
  } finally { clearTimeout(timer); }
}
async function dispatch(message, sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) throw fail('Chỉ chạy từ tab Thư viện ChatGPT.');
  const tabId = sender.tab.id;
  if (!['STOP', 'END'].includes(message?.type) && !rules.isLibraryUrl(sender.url)) throw fail('Chỉ chạy từ tab Thư viện ChatGPT.');
  if (message?.type === 'OPEN_OPTIONS') { await chrome.runtime.openOptionsPage(); return {}; }
  if (message?.type === 'START' || message?.type === 'CHECK') {
    await storageReady;
    let config;
    try { config = rules.validateConfig(await chrome.storage.local.get(['backend', 'token'])); }
    catch { throw fail('Mở Cấu hình và lưu địa chỉ backend + mã truy cập hợp lệ trước.'); }
    if (message.type === 'CHECK') return {};
    if (sessions.size >= 10 && !sessions.has(tabId)) throw fail('Quá nhiều tab đang chạy. Hãy dừng các tab khác.');
    stopSession(tabId);
    const runId = crypto.randomUUID();
    sessions.set(tabId, { runId, config, controller: new AbortController(), allowed: new Set(), busy: false, lastUpload: 0 });
    return { runId };
  }
  const session = sessions.get(tabId);
  if (!session || session.runId !== message?.runId) throw fail('Lượt chạy đã dừng/hết hạn. Bấm lại để tiếp tục; ảnh trùng sẽ được bỏ qua.');
  if (message.type === 'STOP' || message.type === 'END') { stopSession(tabId); return {}; }
  if (session.busy || session.controller.signal.aborted) throw fail('Lượt chạy đang bận hoặc đã dừng.');
  session.busy = true;
  try {
    if (message.type === 'MISSING') {
      const ids = rules.validateIds(message.ids);
      const result = await backendRequest(session, '/api/chatgpt-images/missing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
      const missing = rules.missingIds(ids, result);
      session.allowed = new Set(missing);
      return { missing };
    }
    if (message.type === 'UPLOAD') {
      if (!session.allowed.has(message.id) || !rules.MIME_TYPES.includes(message.mime)) throw fail('Ảnh chưa được kiểm tra trùng hoặc định dạng không hỗ trợ.');
      if (typeof message.base64 !== 'string' || !message.base64.length || message.base64.length > Math.ceil(rules.MAX_IMAGE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(message.base64)) throw fail('Ảnh không hợp lệ hoặc vượt 20 MB.');
      const bytes = Uint8Array.from(atob(message.base64), char => char.charCodeAt(0));
      if (bytes.length > rules.MAX_IMAGE_BYTES) throw fail('Ảnh vượt 20 MB.');
      const wait = Math.max(0, 615 - (Date.now() - session.lastUpload));
      if (wait) await new Promise(resolve => setTimeout(resolve, wait));
      if (session.controller.signal.aborted) throw fail('Đã dừng.');
      const form = new FormData();
      const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[message.mime];
      form.append('image', new Blob([bytes], { type: message.mime }), `${message.id}.${ext}`);
      form.append('id', message.id);
      if (message.after != null) {
        if (!rules.validId(message.after)) throw fail('Thứ tự ảnh không hợp lệ.');
        form.append('after', message.after);
      }
      const result = await backendRequest(session, '/api/chatgpt-images', { method: 'POST', body: form });
      session.lastUpload = Date.now();
      session.allowed.delete(message.id);
      return { duplicate: result.duplicate === true || result.skipped === true };
    }
    throw fail('Lệnh không được hỗ trợ.');
  } catch (error) {
    stopSession(tabId, session); // An old request must not cancel a newer manual run.
    throw error;
  } finally { session.busy = false; }
}
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  dispatch(message, sender).then(data => sendResponse({ ok: true, ...data }), error => sendResponse({ ok: false, error: errorText(error) }));
  return true;
});
