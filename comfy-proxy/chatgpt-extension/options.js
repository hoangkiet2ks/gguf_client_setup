const rules = globalThis.ImageGenLibrary;
const backend = document.getElementById('backend');
const token = document.getElementById('token');
const status = document.getElementById('status');
document.getElementById('origin').textContent = `chrome-extension://${chrome.runtime.id}`;
const ready = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).then(async () => {
  const config = await chrome.storage.local.get(['backend', 'token']);
  backend.value = config.backend || rules.BACKENDS[0];
  token.value = config.token || '';
}).catch(() => { status.textContent = 'Không đọc được cấu hình. Thử tải lại trang.'; });
document.getElementById('config').addEventListener('submit', async event => {
  event.preventDefault();
  await ready;
  try {
    const config = rules.validateConfig({ backend: backend.value, token: token.value });
    await chrome.storage.local.set(config);
    status.textContent = 'Đã lưu. Tự mở Thư viện ChatGPT và bấm Lưu ảnh mới vào ImageGen.';
  } catch (error) { status.textContent = error.message || 'Không lưu được cấu hình.'; }
});
document.getElementById('clear').addEventListener('click', async () => {
  await ready;
  try { await chrome.storage.local.remove('token'); token.value = ''; status.textContent = 'Đã xoá mã khỏi cấu hình extension.'; }
  catch { status.textContent = 'Không xoá được mã. Thử tải lại trang.'; }
});
