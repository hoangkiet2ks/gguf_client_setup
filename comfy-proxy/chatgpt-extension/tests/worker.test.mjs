// In-memory message-routing tests only: no browser, credentials or real network.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import '../library-rules.js';
const source = (await readFile(new URL('../service-worker.mjs', import.meta.url), 'utf8')).replace("import './library-rules.js';", '');
async function harness(fetcher) {
  const listeners = {}, calls = [];
  const token = 'unit-test-token-123456';
  const chrome = {
    runtime: { id: 'test-extension', openOptionsPage: async () => {}, onMessage: { addListener: fn => { listeners.message = fn; } } },
    action: { onClicked: { addListener() {} } },
    tabs: { onRemoved: { addListener: fn => { listeners.removed = fn; } } },
    storage: {
      local: { setAccessLevel: async value => { listeners.access = value.accessLevel; }, get: async () => ({ backend: 'http://127.0.0.1:5174', token }) },
      onChanged: { addListener: fn => { listeners.changed = fn; } },
    },
  };
  vm.runInNewContext(source, { chrome, ImageGenLibrary: globalThis.ImageGenLibrary, crypto: { randomUUID }, AbortController, setTimeout, clearTimeout, Blob, FormData, Uint8Array, atob, fetch: async (url, options) => {
    calls.push({ url, options });
    return fetcher ? fetcher(url, options) : Response.json(url.endsWith('/missing') ? { missing: ['file_1'] } : { duplicate: false });
  } });
  const sender = { id: 'test-extension', frameId: 0, tab: { id: 7 }, url: 'https://chatgpt.com/library?tab=images' };
  const send = (message, from = sender) => new Promise(resolve => listeners.message(message, from, resolve));
  return { send, sender, listeners, calls, token };
}
test('SW has no automatic network; private token only goes to two configured backend routes', async () => {
  const h = await harness();
  assert.equal(h.calls.length, 0);
  assert.equal(h.listeners.access, 'TRUSTED_CONTEXTS');
  const check = await h.send({ type: 'CHECK' });
  assert.equal(check.ok, true);
  const start = await h.send({ type: 'START' });
  assert.equal(start.ok, true);
  assert.equal(h.calls.length, 0);
  assert.ok(!JSON.stringify(start).includes(h.token));
  const missing = await h.send({ type: 'MISSING', runId: start.runId, ids: ['file_1'] });
  assert.equal(missing.ok, true);
  const upload = await h.send({ type: 'UPLOAD', runId: start.runId, id: 'file_1', mime: 'image/png', base64: 'dGVzdA==' });
  assert.equal(upload.ok, true);
  assert.equal(h.calls.length, 2);
  for (const call of h.calls) {
    assert.ok(call.url.startsWith('http://127.0.0.1:5174/api/chatgpt-images'));
    assert.equal(call.options.headers.Authorization, `Bearer ${h.token}`);
    assert.equal(call.options.redirect, 'error');
    assert.equal(call.options.credentials, 'omit');
  }
  assert.equal(h.calls[1].options.body.get('id'), 'file_1');
  assert.equal(await h.calls[1].options.body.get('image').text(), 'test');
  const duplicateAttempt = await h.send({ type: 'UPLOAD', runId: start.runId, id: 'file_1', mime: 'image/png', base64: 'dGVzdA==' });
  assert.equal(duplicateAttempt.ok, false);
  assert.equal(h.calls.length, 2);
});
test('SW rejects other pages, subframes and unknown extension senders before network', async () => {
  const h = await harness();
  for (const patch of [{ id: 'other-extension' }, { frameId: 1 }, { url: 'https://evil.test/library' }, { url: 'https://chatgpt.com/images' }, { tab: undefined }]) {
    assert.equal((await h.send({ type: 'START' }, { ...h.sender, ...patch })).ok, false);
  }
  assert.equal(h.calls.length, 0);
});
test('STOP after SPA navigation aborts in-flight request and does not retry', async () => {
  const h = await harness((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })));
  const { runId } = await h.send({ type: 'START' });
  const waiting = h.send({ type: 'MISSING', runId, ids: ['file_1'] });
  assert.equal((await h.send({ type: 'STOP', runId }, { ...h.sender, url: 'https://chatgpt.com/' })).ok, true);
  assert.equal((await waiting).ok, false);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0].options.signal.aborted, true);
  assert.equal((await h.send({ type: 'MISSING', runId, ids: ['file_1'] })).ok, false);
  assert.equal(h.calls.length, 1);
});
test('backend errors are sanitized, end the session and never retry', async () => {
  const h = await harness(() => new Response('secret-server-error', { status: 401 }));
  const { runId } = await h.send({ type: 'START' });
  const result = await h.send({ type: 'MISSING', runId, ids: ['file_1'] });
  assert.equal(result.ok, false);
  assert.ok(!JSON.stringify(result).includes(h.token));
  assert.ok(!JSON.stringify(result).includes('secret-server-error'));
  assert.equal((await h.send({ type: 'MISSING', runId, ids: ['file_1'] })).ok, false);
  assert.equal(h.calls.length, 1);
});
test('removing tab or changing credentials revokes active session', async () => {
  const h = await harness();
  let { runId } = await h.send({ type: 'START' });
  h.listeners.removed(7);
  assert.equal((await h.send({ type: 'MISSING', runId, ids: ['file_1'] })).ok, false);
  ({ runId } = await h.send({ type: 'START' }));
  h.listeners.changed({ token: { newValue: undefined } }, 'local');
  assert.equal((await h.send({ type: 'MISSING', runId, ids: ['file_1'] })).ok, false);
  assert.equal(h.calls.length, 0);
});
test('aborting an older request cannot cancel a newer manual run in the same tab', async () => {
  const h = await harness((_url, options) => new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })));
  const old = await h.send({ type: 'START' });
  const pending = h.send({ type: 'MISSING', runId: old.runId, ids: ['file_1'] });
  const newer = await h.send({ type: 'START' });
  assert.equal((await pending).ok, false);
  assert.equal(newer.ok, true);
  assert.equal((await h.send({ type: 'END', runId: newer.runId })).ok, true);
});
