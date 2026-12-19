const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const sharp = require('sharp');
const { installStudio, splitRects } = require('../services/studio/studio-service');
const { installGallery } = require('../services/gallery/gallery-service');

test('split rects cover odd sizes without overlap', () => {
  assert.deepEqual(splitRects('tb', 51, 71), [{ x: 0, y: 0, width: 51, height: 35 }, { x: 0, y: 35, width: 51, height: 36 }]);
  assert.deepEqual(splitRects('lr', 51, 71), [{ x: 0, y: 0, width: 25, height: 71 }, { x: 25, y: 0, width: 26, height: 71 }]);
  assert.deepEqual(splitRects('tb', 100, 200, '120'), [{ x: 0, y: 0, width: 100, height: 120 }, { x: 0, y: 120, width: 100, height: 80 }]);
  assert.equal(splitRects('tb', 100, 200, 3), null);
  assert.equal(splitRects('tb', 100, 200, 12.5), null);
});

test('studio saves both halves into the crops folder and the merge into the gallery', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-'));
  const galleryRoot = path.join(dir, 'gallery'), cropsRoot = path.join(dir, 'crops');
  fs.mkdirSync(galleryRoot);
  const recorded = {};
  const imageMeta = { record: async (names, meta) => { for (const name of names) recorded[name] = meta; }, get: name => recorded[name], remove: async () => {} };
  const app = express();
  installStudio(app, { galleryRoot, cropsRoot, imageMeta });
  installGallery(app, galleryRoot, path.join(dir, 'albums.json'), { imageMeta, cropsRoot });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const png = (width, height) => sharp({ create: { width, height, channels: 4, background: '#f00' } }).png().toBuffer();
  try {
    const form = new FormData();
    form.append('mode', 'tb'); form.append('width', '20'); form.append('height', '31'); form.append('source', 'ảnh gốc.png');
    form.append('first', new Blob([await png(20, 15)], { type: 'image/png' }), 'a.png');
    form.append('second', new Blob([await png(20, 16)], { type: 'image/png' }), 'b.png');
    const split = await (await fetch(`${base}/api/studio/split`, { method: 'POST', body: form })).json();
    assert.equal(split.parts.length, 2);
    assert.match(split.parts[0].filename, /^cat_ảnh-gốc_.*_tren\.png$/);
    assert.match(split.parts[1].filename, /_duoi\.png$/);
    assert.equal(recorded[split.parts[1].filename].part, 'bottom');
    const listing = await (await fetch(`${base}/api/gallery`)).json();
    assert.equal(listing.images.length, 0);
    assert.equal(listing.crops.length, 2);
    assert.equal((await fetch(`${base}/api/gallery/${encodeURIComponent(split.parts[0].filename)}`)).status, 200);

    const wrong = new FormData();
    wrong.append('mode', 'tb'); wrong.append('width', '20'); wrong.append('height', '31');
    wrong.append('first', new Blob([await png(20, 16)], { type: 'image/png' }), 'a.png');
    wrong.append('second', new Blob([await png(20, 15)], { type: 'image/png' }), 'b.png');
    assert.equal((await fetch(`${base}/api/studio/split`, { method: 'POST', body: wrong })).status, 400);

    const merge = new FormData();
    merge.append('source', 'ảnh gốc.png');
    merge.append('image', new Blob([await png(20, 31)], { type: 'image/png' }), 'm.png');
    const merged = await (await fetch(`${base}/api/studio/merge`, { method: 'POST', body: merge })).json();
    assert.match(merged.filename, /^ghep_ảnh-gốc_/);
    assert.ok(fs.existsSync(path.join(galleryRoot, merged.filename)));
  } finally {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
