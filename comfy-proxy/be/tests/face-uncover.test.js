const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const sharp = require('sharp');
const { prepareFaceUncover, compositeFaceUncover, validatePlacement } = require('../services/face-uncover/face-uncover');

test('placement rejects missing, non-finite and out-of-range coordinates', () => {
  for (const value of [null, {}, { x: 0.5, y: 0.5, width: -1, height: 0.2, angle: 0 }, { x: 0.5, y: 0.5, width: 0.2, height: 0.2, angle: Infinity }]) {
    assert.throws(() => validatePlacement(value));
  }
});

test('positioned face supplies latent pixels at the chosen location, never protected hand pixels', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qwen-placement-test-'));
  try {
    const width = 640, height = 640;
    const sourcePath = path.join(dir, 'source.png'), referencePath = path.join(dir, 'ref.png');
    await sharp({ create: { width, height, channels: 3, background: '#141e28' } }).png().toFile(sourcePath);
    await sharp({ create: { width: 100, height: 100, channels: 3, background: '#c86432' } }).png().toFile(referencePath);
    const maskPath = path.join(dir, 'mask.png'), protectionPath = path.join(dir, 'protection.png');
    const mask = Buffer.alloc(width * height * 4), protect = Buffer.alloc(mask.length);
    for (let y = 220; y < 420; y++) for (let x = 220; x < 420; x++) mask.fill(255, (y * width + x) * 4, (y * width + x + 1) * 4);
    for (let y = 315; y < 325; y++) for (let x = 315; x < 325; x++) protect.fill(255, (y * width + x) * 4, (y * width + x + 1) * 4);
    await sharp(mask, { raw: { width, height, channels: 4 } }).png().toFile(maskPath);
    await sharp(protect, { raw: { width, height, channels: 4 } }).png().toFile(protectionPath);
    const args = { sourcePath, referencePath, maskPath, protectionPath, growMask: 0, inputDir: dir,
      detectFaces: async () => [{ x1: 10, y1: 10, x2: 90, y2: 90 }],
      facePlacement: { x: 0.5, y: 0.5, width: 0.2, height: 0.25, angle: 30 } };
    const prepared = await prepareFaceUncover(args);
    const data = await sharp(path.join(dir, prepared.imageFilename)).removeAlpha().raw().toBuffer();
    const pixel = (x, y) => {
      const offset = ((y - prepared.crop.top) * prepared.crop.width + x - prepared.crop.left) * 3;
      return [...data.subarray(offset, offset + 3)];
    };
    assert.deepEqual(pixel(300, 300), [200, 100, 50], 'aligned reference seeds face region');
    assert.deepEqual(pixel(320, 320), [20, 30, 40], 'protection takes precedence over face placement');
    assert.deepEqual(pixel(225, 225), [128, 128, 128], 'uncovered phone area has no old signal');
    await assert.rejects(prepareFaceUncover({ ...args, facePlacement: { ...args.facePlacement, x: 0, y: 0 } }), /chưa nằm/);
    const automatic = await prepareFaceUncover({ ...args, facePlacement: undefined,
      autoFaceBox: { x1: 250, y1: 250, x2: 390, y2: 390 } });
    assert.equal(automatic.seededFace, true, 'automatic geometry seeds the face without manual placement');
    assert.equal(automatic.effective[320 * width + 320], 0, 'automatic face expansion still protects the hand');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});

test('face repair preserves protected pixels even inside a grown mask, replaces core, and retains full resolution', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'qwen-face-test-'));
  try {
    const width = 640, height = 800;
    const sourcePath = path.join(dir, 'source.png');
    await sharp({ create: { width, height, channels: 3, background: { r: 20, g: 30, b: 40 } } }).png().toFile(sourcePath);
    async function mask(name, box) {
      const rgba = Buffer.alloc(width * height * 4);
      for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) rgba.fill(255, (y * width + x) * 4, (y * width + x + 1) * 4);
      const file = path.join(dir, name);
      await sharp(rgba, { raw: { width, height, channels: 4 } }).png().toFile(file);
      return file;
    }
    const maskPath = await mask('mask.png', { x: 240, y: 280, w: 140, h: 180 });
    const protectionPath = await mask('protect.png', { x: 320, y: 360, w: 100, h: 40 });
    const prepared = await prepareFaceUncover({ sourcePath, maskPath, protectionPath, growMask: 12, inputDir: dir });
    assert.ok(prepared.crop.height < height);
    assert.equal(prepared.effective[380 * width + 385], 0, 'protection overrides dilation');
    const conditioning = await sharp(path.join(dir, prepared.imageFilename)).removeAlpha().raw().toBuffer();
    const conditioningPixel = (x, y) => {
      const offset = ((y - prepared.crop.top) * prepared.crop.width + x - prepared.crop.left) * 3;
      return [...conditioning.subarray(offset, offset + 3)];
    };
    assert.deepEqual(conditioningPixel(280, 320), [128, 128, 128], 'old phone/face removed from conditioning');
    assert.deepEqual(conditioningPixel(350, 380), [20, 30, 40], 'protected hand remains visible to model');
    const generated = path.join(dir, 'generated.png');
    await sharp({ create: { width: 896, height: 896, channels: 3, background: { r: 220, g: 160, b: 100 } } }).png().toFile(generated);
    const [result] = await compositeFaceUncover([{ path: generated, filename: 'generated.png' }], prepared);
    const { data, info } = await sharp(result.path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.equal(info.width, width); assert.equal(info.height, height);
    const pixel = (x, y) => [...data.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];
    assert.deepEqual(pixel(280, 320), [220, 160, 100], 'core contains no original face');
    assert.deepEqual(pixel(350, 380), [20, 30, 40], 'hand pixels exactly preserved');
    for (let i = 0; i < prepared.effective.length; i++) if (!prepared.effective[i]) {
      assert.deepEqual([...data.subarray(i * 3, i * 3 + 3)], [20, 30, 40]);
    }
    await assert.rejects(fs.access(generated), 'intermediate removed only after final saved');
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
});
