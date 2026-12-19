// Ảnh lưu từ Thư viện ChatGPT (qua extension Chrome do người dùng tự bấm). Không gọi gì tới OpenAI:
// backend chỉ nhận ảnh extension gửi lên, kiểm tra, xoá metadata, chống trùng rồi lưu vào thư mục riêng.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const express = require('express');
const sharp = require('sharp');
const multer = require('multer');
const { createHash } = require('crypto');

const MAX_PIXELS = 40000000;
const MAX_IDS = 1000;
const validId = value => typeof value === 'string' && value.length > 0 && value.length <= 300 && !/[\u0000-\u001f]/.test(value);
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
function stamp(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function installChatgptImages(app, { root, imageMeta, log = console }) {
  const indexFile = path.join(root, 'index.json');
  let index = null;
  function load() {
    if (index) return index;
    try { index = JSON.parse(fs.readFileSync(indexFile, 'utf8')); if (!index || typeof index !== 'object' || Array.isArray(index)) index = {}; }
    catch (error) { if (error.code !== 'ENOENT') log.warn?.(`[CHATGPT] index.json lỗi, tạo lại: ${error.message}`); index = {}; }
    return index;
  }
  let writing = Promise.resolve();
  function persist() {
    const snapshot = JSON.stringify(load());
    writing = writing.catch(() => {}).then(async () => {
      await fsp.mkdir(root, { recursive: true });
      const temp = `${indexFile}.tmp`;
      await fsp.writeFile(temp, snapshot);
      await fsp.rename(temp, indexFile);
    });
    return writing;
  }
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024, files: 1, fields: 4 } });
  const wrap = fn => async (req, res) => {
    try { await fn(req, res); }
    catch (error) { res.status(error.status || (error.code === 'LIMIT_FILE_SIZE' ? 413 : 500)).json({ error: error.message }); }
  };

  // Extension gửi danh sách id ảnh đang thấy trên trang → trả về id nào chưa lưu, để chỉ tải ảnh mới.
  app.post('/api/chatgpt-images/missing', express.json({ limit: '200kb' }), wrap(async (req, res) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length > MAX_IDS || !ids.every(validId)) fail(`Danh sách id không hợp lệ (tối đa ${MAX_IDS}).`);
    const known = load();
    res.json({ missing: [...new Set(ids)].filter(id => !known[id]) });
  }));

  // Thứ tự trong Kho ảnh theo thời gian sửa file (mới nhất ở trên). Thư viện ChatGPT xếp mới nhất trước nên extension gửi
  // ảnh mới nhất trước; vì vậy đặt thời gian file theo vị trí: ảnh đứng sau ảnh `after` thì cũ hơn ảnh đó một chút.
  async function placeAfter(file, afterId) {
    let target = Date.now();
    const anchor = afterId && load()[afterId];
    if (anchor) {
      try { target = (await fsp.stat(path.join(root, anchor.file))).mtimeMs - 10; } catch {}
    }
    const when = new Date(target);
    await fsp.utimes(file, when, when).catch(() => {});
  }
  // Lưu một ảnh. Trùng id hoặc trùng nội dung (sha256) thì bỏ qua.
  app.post('/api/chatgpt-images', upload.single('image'), wrap(async (req, res) => {
    const id = req.body?.id;
    if (!validId(id)) fail('Thiếu id ảnh.');
    if (!req.file) fail('Thiếu ảnh.');
    const known = load();
    if (known[id]) return res.json({ skipped: true, reason: 'id', filename: known[id].file });
    const meta = await sharp(req.file.buffer, { limitInputPixels: MAX_PIXELS }).metadata().catch(() => fail('Ảnh không đọc được.'));
    if (!['png', 'jpeg', 'webp'].includes(meta.format)) fail('Chỉ nhận ảnh PNG, JPEG hoặc WebP.');
    const sha256 = createHash('sha256').update(req.file.buffer).digest('hex');
    const same = Object.values(known).find(item => item.sha256 === sha256);
    if (same) {
      known[id] = { ...same, savedAt: Date.now(), duplicateOf: same.file };
      await persist();
      return res.json({ skipped: true, reason: 'content', filename: same.file });
    }
    // Mã hoá lại (sharp mặc định bỏ toàn bộ metadata). PNG giữ nguyên chất lượng.
    const image = sharp(req.file.buffer, { limitInputPixels: MAX_PIXELS }).rotate();
    const output = meta.format === 'png' ? await image.png().toBuffer()
      : meta.format === 'jpeg' ? await image.jpeg({ quality: 95, mozjpeg: true }).toBuffer()
        : await image.webp({ quality: 95 }).toBuffer();
    const extension = meta.format === 'jpeg' ? 'jpg' : meta.format;
    const filename = `cgpt_${stamp()}_${sha256.slice(0, 10)}.${extension}`;
    await fsp.mkdir(root, { recursive: true });
    await fsp.writeFile(path.join(root, filename), output, { flag: 'wx' });
    await placeAfter(path.join(root, filename), validId(req.body?.after) ? req.body.after : null);
    known[id] = { file: filename, sha256, savedAt: Date.now() };
    await persist();
    await imageMeta?.record([filename], { kind: 'chatgpt', width: meta.width, height: meta.height });
    res.json({ saved: true, filename, width: meta.width, height: meta.height });
  }));
}

module.exports = { installChatgptImages };
