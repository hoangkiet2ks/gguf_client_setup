import test from 'node:test';
import assert from 'node:assert/strict';
import { gridWindow } from '../src/features/gallery/gridWindow.mjs';
import { thumbnailCache, requestThumbnail, clearThumbnails, forgetThumbnail } from '../src/shared/storage/thumbnailCache.mjs';

test('grid keeps scroll extent constant and renders only nearby rows', () => {
  for (const columns of [2, 3, 5, 7]) {
    const count = 5003, pitch = 186, viewport = 780;
    const height = Math.ceil(count / columns) * pitch - 10;
    for (const offset of [-500, 0, 600, 10000, height - viewport, height]) {
      const { start, end, top, bottom } = gridWindow(count, columns, 176, 10, offset, viewport);
      assert.equal(start % columns, 0);
      assert.ok(start >= 0 && start < end && end <= count);
      assert.ok(end - start <= 10 * columns);
      assert.equal(top + bottom + Math.ceil((end - start) / columns) * pitch - 10, height);
      if (offset === height - viewport) assert.equal(end, count);
    }
  }
  assert.deepEqual(gridWindow(0, 2, 120, 8, 0, 900), { start: 0, end: 0, top: 0, bottom: 0 });
});

test('thumbnail LRU bounds both bytes and image count', () => {
  const cache = thumbnailCache(10, 2);
  const small = new Blob(['123']);
  cache.put('a', small); cache.put('b', small);
  assert.equal(cache.get('a'), small);
  cache.put('c', small);
  assert.equal(cache.get('b'), undefined);
  cache.put('d', new Blob(['12345678']));
  assert.equal(cache.get('c'), undefined);
  cache.put('large', new Blob(['12345678901']));
  assert.equal(cache.get('large'), undefined);
  cache.clear();
  assert.equal(cache.get('d'), undefined);
});

test('thumbnail requests are shared, bounded, versioned and invalidated after deletion', async t => {
  const original = globalThis.fetch;
  t.after(() => { clearThumbnails(); globalThis.fetch = original; });
  let calls = 0, inFlight = 0, peak = 0;
  globalThis.fetch = async (src, { signal, cache }) => {
    calls++;
    assert.equal(cache, 'no-store');
    peak = Math.max(peak, ++inFlight);
    await new Promise(resolve => setImmediate(resolve));
    inFlight--;
    signal.throwIfAborted();
    return new Response(src, {headers:{'content-type':'image/webp'}});
  };
  const request = (src, v = 1) => new Promise(resolve => requestThumbnail(src, v, resolve));
  const results = await Promise.all(['a','a','b','c','d','e'].map(src => request(src)));
  assert.equal(results[0], results[1]);
  assert.equal(calls, 5);
  assert.equal(peak, 3);
  await request('a');
  assert.equal(calls, 5);
  await request('a', 2);
  forgetThumbnail('a', 2);
  await request('a', 2);
  assert.equal(calls, 7);
  let delivered = false;
  const cancel = requestThumbnail('offscreen', 1, () => { delivered = true; });
  cancel();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(delivered, false);
});
