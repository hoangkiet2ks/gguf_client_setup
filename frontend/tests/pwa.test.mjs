import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import shellPlugin from '../pwa/shellPlugin.mjs';

async function harness() {
  const handlers = {}, stored = new Map(), deleted = [];
  const files = ['/', '/index.html', '/assets/app-123.js', '/app-icon-192.png'];
  const code = (await readFile(new URL('../pwa/shell-worker.js', import.meta.url), 'utf8'))
    .replace('__SHELL_FILES__', JSON.stringify(files)).replace('__SHELL_CACHE__', 'imagegen-shell-test');
  const cache = { addAll: async requests => { for (const req of requests) stored.set(new URL(req.url).pathname, new Response('cached-shell')); }, match: async key => stored.get(key)?.clone() };
  const self = { location: { origin: 'https://app.example' }, clients: { claim: async () => {} }, addEventListener: (name, handler) => { handlers[name] = handler; } };
  vm.runInNewContext(code, { self, URL, Set, Request: class extends Request { constructor(url, options) { super(new URL(url, self.location.origin), options); } }, caches: { open: async () => cache, delete: async name => deleted.push(name), keys: async () => ['imagegen-shell-old', 'unrelated-cache'] }, fetch: async () => { throw new Error('offline'); } });
  return { handlers, stored, deleted, files };
}
test('SW only precaches shell; API/images/auth/query/remote requests bypass handler completely', async () => {
  const { handlers, stored, files, deleted } = await harness();
  let task;
  handlers.install({ waitUntil(promise) { task = promise; } }); await task;
  assert.deepEqual([...stored.keys()], files);
  handlers.activate({ waitUntil(promise) { task = promise; } }); await task;
  assert.deepEqual(deleted, ['imagegen-shell-old']);
  for (const url of ['/api', '/api/jobs/events', '/api/gallery/test.png', '/api/chats/a/media/b?k=secret', '/api/output/a.png', '/photo.png', '/assets/photo.png', '/assets/app-123.js?k=secret', 'https://remote.example/assets/app-123.js']) {
    handlers.fetch({ request: new Request(new URL(url, 'https://app.example')), respondWith() { assert.fail(`SW intercepted ${url}`); } });
  }
  for (const options of [{ headers: { Authorization: 'Bearer secret' } }, { method: 'POST' }]) {
    handlers.fetch({ request: new Request('https://app.example/assets/app-123.js', options), respondWith() { assert.fail('SW intercepted private/non-GET'); } });
  }
  handlers.fetch({ request: { url: 'https://app.example/', method: 'GET', mode: 'navigate', headers: new Headers() }, respondWith(promise) { task = promise; } });
  assert.equal(await (await task).text(), 'cached-shell');
});
test('build plugin allowlist includes lazy JS/CSS only, excludes generated image assets', async () => {
  let emitted;
  await shellPlugin().generateBundle.call({ emitFile(asset) { emitted = asset; } }, {}, {
    'assets/chat-abc.js': { code: 'chat-code' }, 'assets/chat-def.css': { source: 'css' }, 'assets/private.png': { source: 'image' }, 'index.html': { source: 'html' },
  });
  assert.equal(emitted.fileName, 'sw.js');
  assert.ok(emitted.source.includes('/assets/chat-abc.js'));
  assert.ok(emitted.source.includes('/assets/chat-def.css'));
  assert.ok(!emitted.source.includes('private.png'));
  assert.ok(!emitted.source.includes('__SHELL_'));
});
