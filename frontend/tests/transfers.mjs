import test from 'node:test';
import assert from 'node:assert/strict';
import { batchInterval, startTransfer, currentTransfer, subscribeTransfer, readDownload, uploadForm, hasFile } from '../src/shared/transfers/transfers.mjs';

test('gallery and chat references skip upload tracking', () => {
  const form = new FormData();
  form.append('galleryName', 'example.png');
  assert.equal(hasFile(form), false);
  form.append('image', new Blob(['test']), 'example.png');
  assert.equal(hasFile(form), true);
});

test('pool checks frequently only while busy or waiting to run', () => {
  const interval = (enabled, status) => batchInterval({ enabled, items: status ? [{ status }] : [] });
  assert.equal(interval(true), 15000);
  assert.equal(interval(false, 'waiting'), 15000);
  assert.equal(interval(true, 'waiting'), 2500);
  assert.equal(interval(false, 'active'), 2500);
});

test('unknown totals, duplicate updates and overlapping transfers', () => {
  const a = startTransfer('a');
  a.update(1, 0);
  assert.equal(currentTransfer().percent, null);
  const b = startTransfer('b');
  b.update(8, 10);
  a.update(1, 3);
  assert.equal(currentTransfer().percent, 33);
  a.finish();
  a.update(3, 3);
  assert.equal(currentTransfer().percent, 80);
  b.finish();
  assert.equal(currentTransfer(), null);
});

test('download preserves bytes, validates length and releases progress', async () => {
  const values = [];
  const off = subscribeTransfer(() => values.push(currentTransfer()?.percent));
  const blob = await readDownload(new Response('abc', {headers: {'content-length':'3'}}));
  off();
  assert.equal(await blob.text(), 'abc');
  assert.deepEqual(values, [null, 100, undefined]);
  await assert.rejects(readDownload(new Response('ab', {headers: {'content-length':'3'}})), /không đầy đủ/);
  assert.equal(currentTransfer(), null);
});

test('file upload sends headers once, keeps server errors and cancels cleanly', async t => {
  let sent = 0;
  class RequestStub {
    upload = {};
    open(method) { assert.equal(method,'POST'); }
    setRequestHeader(k,v) { assert.equal(k, 'authorization'); assert.equal(v,'Bearer example'); }
    getAllResponseHeaders() { return 'content-type: application/json'; }
    send() {
      sent++;
      this.upload.onprogress({loaded: 2, total: 4});
      assert.equal(currentTransfer().percent, 50);
      if (sent === 1) {
        this.status = 401;
        this.responseText = '{}';
        this.onload();
      }
    }
    abort() { this.onabort(); }
  }
  const original = globalThis.XMLHttpRequest;
  globalThis.XMLHttpRequest = RequestStub;
  t.after(() => { globalThis.XMLHttpRequest = original; });
  const controller = new AbortController();
  const options = {method:'POST',headers:{Authorization:'Bearer example'},signal:controller.signal};
  assert.equal((await uploadForm('/api/edit',options)).status,401);
  const pending = uploadForm('/api/edit',options);
  controller.abort();
  await assert.rejects(pending, {name:'AbortError'});
  assert.equal(sent, 2);
  assert.equal(currentTransfer(),null);
});
