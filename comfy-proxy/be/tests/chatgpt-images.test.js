const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const sharp = require('sharp');
const { installSecurity, generateToken } = require('../security/security');
const { installChatgptImages } = require('../services/chatgpt/chatgpt-images');
const { installGallery } = require('../services/gallery/gallery-service');

test('chatgpt images: cần mã, chỉ lưu ảnh mới, chống trùng id và nội dung, hiện trong kho', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cgpt-'));
  const galleryRoot = path.join(dir, 'gallery'), root = path.join(dir, 'chatgpt');
  fs.mkdirSync(galleryRoot);
  const token = generateToken();
  const recorded = {};
  const imageMeta = { record: async (names, meta) => { for (const name of names) recorded[name] = meta; }, get: name => recorded[name], remove: async () => {} };
  const app = express();
  installSecurity(app, { token, extraOrigins: ['chrome-extension://abcdefghijklmnop'], log: { warn() {} } });
  installChatgptImages(app, { root, imageMeta });
  installGallery(app, galleryRoot, path.join(dir, 'albums.json'), { imageMeta, chatgptRoot: root });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { Authorization: `Bearer ${token}`, Origin: 'chrome-extension://abcdefghijklmnop' };
  const png = color => sharp({ create: { width: 64, height: 96, channels: 3, background: color } }).png().toBuffer();
  const send = async (id, buffer, headers = auth) => {
    const form = new FormData();
    form.append('id', id);
    form.append('image', new Blob([buffer], { type: 'image/png' }), 'a.png');
    return fetch(`${base}/api/chatgpt-images`, { method: 'POST', body: form, headers });
  };
  const missing = async ids => (await fetch(`${base}/api/chatgpt-images/missing`, { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) })).json();
  try {
    assert.equal((await fetch(`${base}/api/chatgpt-images/missing`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"ids":[]}' })).status, 401);
    assert.equal((await send('a', await png('#f00'), {})).status, 401);
    assert.equal((await send('a', await png('#f00'), { Authorization: `Bearer ${token}`, Origin: 'chrome-extension://khac' })).status, 403);

    assert.deepEqual((await missing(['a', 'b'])).missing, ['a', 'b']);
    const first = await (await send('a', await png('#f00'))).json();
    assert.equal(first.saved, true);
    assert.match(first.filename, /^cgpt_\d{8}-\d{6}_[0-9a-f]{10}\.png$/);
    assert.deepEqual((await missing(['a', 'b'])).missing, ['b']);
    assert.equal((await (await send('a', await png('#0f0'))).json()).reason, 'id');
    assert.equal((await (await send('b', await png('#f00'))).json()).reason, 'content');
    assert.deepEqual((await missing(['a', 'b'])).missing, []);
    assert.equal((await send('c', Buffer.from('khong phai anh'))).status, 400);

    // Thứ tự: ảnh gửi sau (đứng sau `after` trong Thư viện ChatGPT) phải cũ hơn, nằm dưới trong kho.
    const sendAfter = async (id, buffer, after) => {
      const form = new FormData();
      form.append('id', id); form.append('after', after);
      form.append('image', new Blob([buffer], { type: 'image/png' }), 'a.png');
      return (await fetch(`${base}/api/chatgpt-images`, { method: 'POST', body: form, headers: auth })).json();
    };
    const second = await sendAfter('d', await png('#00f'), 'a');
    const third = await sendAfter('e', await png('#ff0'), 'd');
    const listing = await (await fetch(`${base}/api/gallery`, { headers: auth })).json();
    assert.equal(listing.images.length, 0);
    assert.deepEqual(listing.chatgpt.map(item => item.filename), [first.filename, second.filename, third.filename]);
    assert.equal((await fetch(`${base}/api/gallery/${first.filename}`, { headers: auth })).status, 200);
    const index = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8'));
    assert.equal(index.b.duplicateOf, first.filename);
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
