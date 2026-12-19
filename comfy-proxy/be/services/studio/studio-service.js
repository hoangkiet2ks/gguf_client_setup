// Studio cắt ghép: lưu ảnh cắt đôi vào thư mục riêng (mục "Ảnh cắt" trong Kho ảnh) và ảnh ghép vào Kho ảnh chính.
// Việc cắt/ghép làm trên trình duyệt (cùng một bộ giải mã ảnh nên ghép lại khớp từng pixel); server chỉ kiểm tra và lưu.
const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');
const multer = require('multer');
const { randomBytes } = require('crypto');

const PARTS = { tb: [['top', 'tren'], ['bottom', 'duoi']], lr: [['left', 'trai'], ['right', 'phai']] };
const MAX_PIXELS = 40000000;

const MIN_PART = 8;
// Hai phần của ảnh W×H cắt tại vị trí `position` (px, mặc định giữa ảnh): số nguyên, phủ kín ảnh, không chồng nhau
// (giống cropGeometry.mjs ở giao diện). Mỗi phần tối thiểu 8 px.
function splitPosition(mode, width, height, position) {
  const size = mode === 'lr' ? width : height;
  const value = position === undefined || position === '' ? Math.floor(size / 2) : Number(position);
  if (!Number.isInteger(value) || value < MIN_PART || value > size - MIN_PART) return null;
  return value;
}
function splitRects(mode, width, height, position) {
  const at = splitPosition(mode, width, height, position);
  if (at === null) return null;
  if (mode === 'tb') return [{ x: 0, y: 0, width, height: at }, { x: 0, y: at, width, height: height - at }];
  if (mode === 'lr') return [{ x: 0, y: 0, width: at, height }, { x: at, y: 0, width: width - at, height }];
  return null;
}
function baseName(value) {
  return String(value || 'anh').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 50) || 'anh';
}
function stamp(date = new Date()) {
  const pad = value => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}
const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

async function readPng(file, expected) {
  if (!file) fail('Thiếu ảnh.');
  const image = sharp(file.buffer, { limitInputPixels: MAX_PIXELS });
  const meta = await image.metadata().catch(() => fail('Ảnh không đọc được.'));
  if (meta.format !== 'png') fail('Ảnh phải là PNG.');
  if (expected && (meta.width !== expected.width || meta.height !== expected.height)) {
    fail(`Kích thước nửa ảnh không khớp (${meta.width}×${meta.height}, cần ${expected.width}×${expected.height}).`);
  }
  // Mã hoá lại PNG (không mất dữ liệu): bỏ mọi metadata đi kèm.
  return { buffer: await image.png().toBuffer(), width: meta.width, height: meta.height };
}

function installStudio(app, { galleryRoot, cropsRoot, imageMeta }) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 80 * 1024 * 1024, files: 2, fields: 8 } });
  const wrap = fn => async (req, res) => {
    try { await fn(req, res); }
    catch (error) { res.status(error.status || (error.code === 'LIMIT_FILE_SIZE' ? 413 : 500)).json({ error: error.message }); }
  };

  app.post('/api/studio/split', upload.fields([{ name: 'first', maxCount: 1 }, { name: 'second', maxCount: 1 }]), wrap(async (req, res) => {
    const mode = req.body.mode;
    const width = Number(req.body.width), height = Number(req.body.height);
    if (!PARTS[mode]) fail('Cách cắt không hợp lệ.');
    if (!Number.isInteger(width) || !Number.isInteger(height) || width < 16 || height < 16 || width * height > MAX_PIXELS) fail('Kích thước ảnh gốc không hợp lệ.');
    const rects = splitRects(mode, width, height, req.body.position);
    if (!rects) fail('Vị trí cắt không hợp lệ.');
    const files = [req.files?.first?.[0], req.files?.second?.[0]];
    const pieces = await Promise.all(files.map((file, index) => readPng(file, rects[index])));
    const base = baseName(req.body.source);
    const group = `${stamp()}-${randomBytes(2).toString('hex')}`;
    await fs.mkdir(cropsRoot, { recursive: true });
    const saved = [];
    for (const [index, [part, label]] of PARTS[mode].entries()) {
      const filename = `cat_${base}_${group}_${label}.png`;
      await fs.writeFile(path.join(cropsRoot, filename), pieces[index].buffer, { flag: 'wx' });
      saved.push({ filename, part, rect: rects[index] });
    }
    for (const item of saved) {
      await imageMeta?.record([item.filename], { kind: 'crop', part: item.part, group, source: String(req.body.source || '').slice(0, 200), rect: item.rect, original: { width, height } });
    }
    res.json({ group, mode, parts: saved });
  }));

  app.post('/api/studio/merge', upload.single('image'), wrap(async (req, res) => {
    const piece = await readPng(req.file);
    const filename = `ghep_${baseName(req.body.source)}_${stamp()}-${randomBytes(2).toString('hex')}.png`;
    await fs.mkdir(galleryRoot, { recursive: true });
    await fs.writeFile(path.join(galleryRoot, filename), piece.buffer, { flag: 'wx' });
    await imageMeta?.record([filename], { kind: 'merge', source: String(req.body.source || '').slice(0, 200), width: piece.width, height: piece.height });
    res.json({ filename, width: piece.width, height: piece.height });
  }));
}

module.exports = { installStudio, splitRects, baseName };
