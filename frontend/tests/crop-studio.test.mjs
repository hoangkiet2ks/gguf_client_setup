import test from 'node:test';
import assert from 'node:assert/strict';
import { presetCrop, boundCrop, dragCrop, placement, sameRatio, exportName } from '../src/features/studio/cropGeometry.mjs';

test('odd-sized halves cover every original pixel without overlap', () => {
  const top = presetCrop('top', 1279, 1707), bottom = presetCrop('bottom', 1279, 1707);
  assert.equal(top.height, bottom.y); assert.equal(top.height + bottom.height, 1707);
  const left = presetCrop('left', 1279, 1707), right = presetCrop('right', 1279, 1707);
  assert.equal(left.width, right.x); assert.equal(left.width + right.width, 1279);
});
test('crop stays inside original image with integer dimensions', () => {
  assert.deepEqual(boundCrop({ x: -20, y: 99.7, width: 900, height: 0 }, 100, 100), { x: 0, y: 99, width: 100, height: 1 });
});
test('moving crop preserves dimensions and respects bounds', () => {
  const rect = { x: 10, y: 20, width: 40, height: 30 };
  assert.deepEqual(dragCrop(rect, 'move', 999, -999, 100, 100), { x: 60, y: 0, width: 40, height: 30 });
});
test('resizing corners cannot invert or leave source bounds', () => {
  const rect = { x: 10, y: 20, width: 40, height: 30 };
  assert.deepEqual(dragCrop(rect, 'nw', 999, 999, 100, 100), { x: 49, y: 49, width: 1, height: 1 });
  assert.deepEqual(dragCrop(rect, 'se', 999, 999, 100, 100), { x: 10, y: 20, width: 90, height: 80 });
});
test('matching aspect ratio maps edited image exactly to crop coordinates', () => {
  const crop = { x: 25, y: 37, width: 200, height: 400 };
  assert.deepEqual(placement(100, 200, crop, 'contain'), crop);
  assert.equal(sameRatio(100, 200, crop), true);
  assert.equal(sameRatio(200, 200, crop), false);
});
test('contain and cover preserve aspect without stretching', () => {
  const crop = { x: 20, y: 30, width: 200, height: 400 };
  assert.deepEqual(placement(100, 100, crop, 'contain'), { x: 20, y: 130, width: 200, height: 200 });
  assert.deepEqual(placement(100, 100, crop, 'cover'), { x: -80, y: 30, width: 400, height: 400 });
});
test('keep-size placement centres the edited image at 1:1 pixels', () => {
  const crop = { x: 20, y: 30, width: 200, height: 400 };
  assert.deepEqual(placement(100, 100, crop, 'none'), { x: 70, y: 180, width: 100, height: 100 });
});
test('export names carry the crop position and never reuse the original name', () => {
  assert.equal(exportName('crop', 'ảnh gốc (1).PNG', { x: 0, y: 96, width: 192, height: 96 }), 'crop_ảnh-gốc-1_0_96_192x96.png');
  assert.equal(exportName('merge', 'a.png', null, new Date(2026, 9, 22, 21, 5, 9)), 'ghep_a_20261022-210509.png');
  assert.equal(exportName('crop', '', { x: 1, y: 2, width: 3, height: 4 }), 'crop_anh_1_2_3x4.png');
  assert.equal(exportName('crop', 'Chat_00001_.png', { x: 0, y: 0, width: 8, height: 8 }), 'crop_Chat_00001_0_0_8x8.png');
});
test('split halves for both modes cover the image with integer rects', async () => {
  const { splitRects } = await import('../src/features/studio/cropGeometry.mjs');
  assert.deepEqual(splitRects('tb', 1279, 1707), { top: { x: 0, y: 0, width: 1279, height: 853 }, bottom: { x: 0, y: 853, width: 1279, height: 854 } });
  assert.deepEqual(splitRects('lr', 1279, 1707), { left: { x: 0, y: 0, width: 639, height: 1707 }, right: { x: 639, y: 0, width: 640, height: 1707 } });
  assert.deepEqual(splitRects('tb', 100, 200, 120.4), { top: { x: 0, y: 0, width: 100, height: 120 }, bottom: { x: 0, y: 120, width: 100, height: 80 } });
  assert.deepEqual(splitRects('tb', 100, 200, 199).bottom, { x: 0, y: 192, width: 100, height: 8 });
});
