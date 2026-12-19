// Thông tin tạo ảnh (model, seed, prompt…) lưu ở data/image-meta.json của app,
// thay vì nhúng trong file PNG. Gửi ảnh cho người khác sẽ không lộ prompt.
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const MAX_ENTRIES = 5000;

function createImageMetaStore(file, { log = console } = {}) {
  let data = null;
  let writing = Promise.resolve();

  function load() {
    if (data) return data;
    try { data = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch { data = {}; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
    return data;
  }

  function persist() {
    const snapshot = JSON.stringify(load());
    writing = writing.then(async () => {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const temporary = `${file}.${process.pid}.tmp`;
      await fs.promises.writeFile(temporary, snapshot);
      await fs.promises.rename(temporary, file);
    }).catch(error => log.warn(`[META] Không lưu được thông tin ảnh: ${error.message}`));
    return writing;
  }

  function record(filenames, meta) {
    const store = load();
    const createdAt = Date.now();
    for (const filename of filenames) if (filename) store[filename] = { ...meta, createdAt };
    const names = Object.keys(store);
    if (names.length > MAX_ENTRIES) {
      names.sort((a, b) => (store[a].createdAt || 0) - (store[b].createdAt || 0))
        .slice(0, names.length - MAX_ENTRIES).forEach(name => delete store[name]);
    }
    return persist();
  }

  function get(filename) { return load()[filename] || null; }

  function remove(filename) {
    const store = load();
    if (!store[filename]) return Promise.resolve();
    delete store[filename];
    return persist();
  }

  return { record, get, remove };
}

// Ghi lại PNG không kèm metadata (prompt/workflow mà ComfyUI nhúng vào chunk tEXt).
// Chỉ áp dụng cho ảnh do app tạo ra; ảnh tạo trực tiếp trong ComfyUI không bị đụng tới.
async function stripPngMetadata(filePath) {
  const buffer = await sharp(filePath).png().toBuffer(); // sharp bỏ metadata theo mặc định
  const temporary = `${filePath}.strip.tmp`;
  try {
    await fs.promises.writeFile(temporary, buffer);
    await fs.promises.rename(temporary, filePath);
  } finally {
    await fs.promises.unlink(temporary).catch(() => {});
  }
}

async function stripImagesMetadata(images, log = console) {
  for (const image of images) {
    try { await stripPngMetadata(image.path); }
    catch (error) { log.warn(`[META] Không xóa được metadata của ${image.filename}: ${error.message}`); }
  }
  return images;
}

module.exports = { createImageMetaStore, stripPngMetadata, stripImagesMetadata };
