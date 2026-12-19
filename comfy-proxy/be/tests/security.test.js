const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const { installSecurity, loadOrCreateToken, deriveMediaKey, generateToken } = require('../security/security');
const { createModelCatalog } = require('../services/models/model-catalog');

const TOKEN = generateToken();

async function withServer(setup, run) {
  const app = express();
  installSecurity(app, { token: TOKEN, extraOrigins: ['https://may-ai.example.ts.net'], log: { warn() {} } });
  app.use(express.json());
  setup(app);
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await run(base); } finally { server.close(); }
}

const routes = app => {
  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  app.get('/api/gallery', (req, res) => res.json({ images: [] }));
  app.get('/api/gallery/:name', (req, res) => res.send('img'));
  app.get('/api/trash', (req, res) => res.json([]));
  app.get('/api/trash/:id/thumbnail', (req, res) => res.send('img'));
  app.post('/api/trash/:id/restore', (req, res) => res.json({ ok: true }));
  app.delete('/api/gallery/:name', (req, res) => res.json({ deleted: true }));
  app.get('/api/chats/:id/media/:name', (req, res) => res.send('img'));
  app.post('/api/shutdown', (req, res) => res.json({ ok: true }));
};
const auth = { Authorization: `Bearer ${TOKEN}` };

test('không có mã truy cập thì mọi /api bị chặn, /health vẫn mở', () => withServer(routes, async base => {
  assert.equal((await fetch(`${base}/health`)).status, 200);
  assert.equal((await fetch(`${base}/api/gallery`)).status, 401);
  assert.equal((await fetch(`${base}/api/shutdown`, { method: 'POST' })).status, 401);
  assert.equal((await fetch(`${base}/api/gallery`, { headers: { Authorization: 'Bearer sai-ma' } })).status, 401);
}));

test('đúng mã truy cập thì dùng được', () => withServer(routes, async base => {
  assert.equal((await fetch(`${base}/api/gallery`, { headers: auth })).status, 200);
  assert.equal((await fetch(`${base}/api/shutdown`, { method: 'POST', headers: auth })).status, 200);
  const status = await (await fetch(`${base}/api/auth/status`, { headers: auth })).json();
  assert.equal(status.authenticated, true);
  assert.equal(status.mediaKey, deriveMediaKey(TOKEN));
  assert.equal((await fetch(`${base}/api/auth/status`)).status, 401);
}));

test('media key chỉ mở được ảnh (GET), không xóa hay xem danh sách', () => withServer(routes, async base => {
  const k = deriveMediaKey(TOKEN);
  const trashItem = base + '/api/trash/1790000000000_12345678-1111-2222-3333-123456789012';
  assert.equal((await fetch(trashItem + '/thumbnail?k=' + k)).status, 200);
  assert.equal((await fetch(base + '/api/trash?k=' + k)).status, 401);
  assert.equal((await fetch(trashItem + '/restore?k=' + k, { method: 'POST' })).status, 401);
  assert.equal((await fetch(`${base}/api/gallery/a.png?k=${k}`)).status, 200);
  assert.equal((await fetch(`${base}/api/gallery/a.png?thumbnail=1&k=${k}`)).status, 200);
  assert.equal((await fetch(`${base}/api/chats/abc12345/media/x.png?k=${k}`)).status, 200);
  assert.equal((await fetch(`${base}/api/gallery?k=${k}`)).status, 401);
  assert.equal((await fetch(`${base}/api/gallery/a.png?k=${k}`, { method: 'DELETE' })).status, 401);
  assert.equal((await fetch(`${base}/api/gallery/a.png?k=sai`)).status, 401);
}));

test('origin lạ: không được CORS, yêu cầu thay đổi dữ liệu bị chặn kể cả có mã', () => withServer(routes, async base => {
  const evil = { Origin: 'https://evil.example' };
  const read = await fetch(`${base}/api/gallery`, { headers: { ...auth, ...evil } });
  assert.equal(read.headers.get('access-control-allow-origin'), null);
  assert.equal((await fetch(`${base}/api/shutdown`, { method: 'POST', headers: { ...auth, ...evil } })).status, 403);
  assert.equal((await fetch(`${base}/api/gallery`, { method: 'OPTIONS', headers: evil })).status, 403);
}));

test('origin của app được CORS', () => withServer(routes, async base => {
  for (const origin of ['http://localhost', 'https://localhost', 'https://may-ai.example.ts.net']) {
    const response = await fetch(`${base}/api/gallery`, { headers: { ...auth, Origin: origin } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    const preflight = await fetch(`${base}/api/gallery/a.png`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'DELETE' } });
    assert.equal(preflight.status, 204);
  }
}));

test('không lộ X-Powered-By, có header bảo vệ', () => withServer(routes, async base => {
  const response = await fetch(`${base}/health`);
  assert.equal(response.headers.get('x-powered-by'), null);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
}));

test('tự tạo APP_TOKEN khi .env chưa có và tái sử dụng khi đã có', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, 'PORT=3000');
  const previous = process.env.APP_TOKEN;
  delete process.env.APP_TOKEN;
  try {
    const token = loadOrCreateToken(envFile, { warn() {} });
    assert.ok(token.length >= 32);
    assert.match(fs.readFileSync(envFile, 'utf8'), new RegExp(`^PORT=3000\\n[\\s\\S]*APP_TOKEN=${token}\\n$`));
    assert.equal(loadOrCreateToken(envFile, { warn() {} }), token);
  } finally {
    if (previous === undefined) delete process.env.APP_TOKEN; else process.env.APP_TOKEN = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('chặn đoán mã: 10 mã sai khác nhau thì khóa, lặp lại một mã cũ không bị khóa', () => withServer(routes, async base => {
  for (let i = 0; i < 30; i++) {
    assert.equal((await fetch(`${base}/api/gallery`, { headers: { Authorization: 'Bearer ma-cu-da-doi-0001' } })).status, 401);
  }
  assert.equal((await fetch(`${base}/api/gallery`, { headers: auth })).status, 200); // mã cũ lặp lại không gây khóa
  for (let i = 0; i < 9; i++) {
    assert.equal((await fetch(`${base}/api/auth/status`, { headers: { Authorization: `Bearer doan-ma-${i}` } })).status, 401);
  }
  const locked = await fetch(`${base}/api/gallery`, { headers: auth });
  assert.equal(locked.status, 429); // đủ 10 mã sai khác nhau → khóa cả mã đúng trong 15 phút
  assert.equal((await locked.json()).code, 'AUTH_LOCKED');
  assert.equal((await fetch(`${base}/health`)).status, 200);
}));

test('mã ngắn: chấp nhận từ 12 ký tự, báo lỗi rõ ràng nếu ngắn hơn (không tự thay mã)', () => {
  const app = express();
  assert.doesNotThrow(() => installSecurity(app, { token: 'Abc@12345678', log: { warn() {} } }));
  assert.throws(() => installSecurity(express(), { token: 'Abc@1234567', log: { warn() {} } }), /quá ngắn/);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-'));
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, 'APP_TOKEN=ngan\n');
  const previous = process.env.APP_TOKEN;
  process.env.APP_TOKEN = 'ngan';
  try {
    assert.throws(() => loadOrCreateToken(envFile, { warn() {} }), /quá ngắn/);
    assert.equal(fs.readFileSync(envFile, 'utf8'), 'APP_TOKEN=ngan\n');
  } finally {
    if (previous === undefined) delete process.env.APP_TOKEN; else process.env.APP_TOKEN = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('model mới thả vào thư mục dùng được ngay; tên lạ bị từ chối', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'models-'));
  for (const sub of ['unet', 'clip', 'vae']) fs.mkdirSync(path.join(root, 'models', sub), { recursive: true });
  fs.writeFileSync(path.join(root, 'models', 'unet', 'a.gguf'), '');
  try {
    const catalog = createModelCatalog(root, { ttlMs: 60000 });
    assert.deepEqual(catalog.list().unet, ['a.gguf']);
    assert.equal(catalog.resolve('unet', 'a.gguf'), 'a.gguf');
    assert.equal(catalog.resolve('unet', ''), undefined);
    fs.writeFileSync(path.join(root, 'models', 'unet', 'b-moi.gguf'), '');
    assert.equal(catalog.resolve('unet', 'b-moi.gguf'), 'b-moi.gguf'); // không cần chờ hết cache
    assert.throws(() => catalog.resolve('unet', '../../secret.gguf'), /Không tìm thấy model/);
    assert.throws(() => catalog.resolve('vae', 'a.gguf'), error => error.status === 400);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
