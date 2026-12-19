const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const sharp = require('sharp');
const { createImageMetaStore, stripPngMetadata } = require('../services/gallery/image-meta');

function crc32(buffer) {
  if (zlib.crc32) return zlib.crc32(buffer) >>> 0;
  let crc = ~0;
  for (const byte of buffer) { crc ^= byte; for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xEDB88320 & -(crc & 1)); }
  return ~crc >>> 0;
}
// Chèn một chunk tEXt "prompt" giống cách ComfyUI SaveImage làm.
function withTextChunk(png, keyword, text) {
  const body = Buffer.concat([Buffer.from('tEXt'), Buffer.from(keyword, 'latin1'), Buffer.from([0]), Buffer.from(text, 'latin1')]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(body.length - 4, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(crc32(body), body.length + 4);
  const iend = png.length - 12;
  return Buffer.concat([png.subarray(0, iend), chunk, png.subarray(iend)]);
}

test('xóa chunk prompt/workflow khỏi PNG, ảnh vẫn đọc được', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-'));
  try {
    const base = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#336699' } }).png().toBuffer();
    const file = path.join(dir, 'ComfyUI_Proxy_test_00001_.png');
    fs.writeFileSync(file, withTextChunk(base, 'prompt', '{"secret":"noi dung rieng tu"}'));
    assert.ok(fs.readFileSync(file).includes('tEXtprompt'));
    await stripPngMetadata(file);
    const cleaned = fs.readFileSync(file);
    assert.ok(!cleaned.includes('tEXtprompt'));
    assert.ok(!cleaned.includes('noi dung rieng tu'));
    assert.equal((await sharp(file).metadata()).width, 8);
    assert.deepEqual(fs.readdirSync(dir), ['ComfyUI_Proxy_test_00001_.png']); // không để lại file tạm
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('lưu và đọc thông tin model của ảnh', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'meta-'));
  try {
    const file = path.join(dir, 'image-meta.json');
    const store = createImageMetaStore(file);
    await store.record(['a.png', 'b.png'], { unet: 'model-x.gguf', seed: 42 });
    assert.equal(store.get('a.png').unet, 'model-x.gguf');
    await store.remove('a.png');
    assert.equal(store.get('a.png'), null);
    const reloaded = createImageMetaStore(file);
    assert.equal(reloaded.get('b.png').seed, 42);
    assert.equal(reloaded.get('a.png'), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
