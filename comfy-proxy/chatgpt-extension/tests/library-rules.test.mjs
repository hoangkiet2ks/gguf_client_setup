import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import '../library-rules.js';
const r = globalThis.ImageGenLibrary;

test('library route accepts only exact library on HTTPS ChatGPT', () => {
  for (const url of ['https://chatgpt.com/library', 'https://chatgpt.com/library/', 'https://chatgpt.com/library?tab=images']) assert.equal(r.isLibraryUrl(url), true);
  for (const url of ['https://chatgpt.com/images', 'https://chatgpt.com/library-fake', 'https://chatgpt.com/library/nested', 'http://chatgpt.com/library', 'https://chatgpt.com.evil.test/library', 'https://user:pass@chatgpt.com/library', 'javascript:alert(1)', '']) assert.equal(r.isLibraryUrl(url), false);
});
test('image URL extraction preserves opaque ID, canonicalizes relative URL', () => {
  assert.deepEqual(r.parseImageUrl('/api/library/files/file_Ab-123'), { id: 'file_Ab-123', url: 'https://chatgpt.com/api/library/files/file_Ab-123' });
  assert.equal(r.parseImageUrl('https://chatgpt.com/api/library/files/Ab_C-d').id, 'Ab_C-d');
  // Dạng thật trên trang Thư viện (23/10/2026): /files/<id>/content
  assert.deepEqual(r.parseImageUrl('/api/library/files/a1B2c3/content'), { id: 'a1B2c3', url: 'https://chatgpt.com/api/library/files/a1B2c3/content' });
});
const invalidUrls = [
  'https://cdn.oaistatic.com/images-app/sample.png',
  'https://chatgpt.com/backend-api/files/abc',
  'https://chatgpt.com/api/library/files/',
  'https://chatgpt.com/api/library/files/a/other',
  'https://chatgpt.com/api/library/files/a/content/x',
  'https://chatgpt.com/api/library/files/a/content?token=secret',
  'https://chatgpt.com/api/library/files/a?token=secret',
  'https://chatgpt.com/api/library/files/a#fragment',
  'https://chatgpt.com/api/library/files/%2e%2e',
  'https://chatgpt.com/api/library/files/a%2Fb',
  'https://chatgpt.com/api/library/files/../other',
  'https://chatgpt.com/api/library/files/' + 'a'.repeat(201),
  'https://evil.test/api/library/files/a',
  'https://chatgpt.com.evil.test/api/library/files/a',
  'https://user:secret@chatgpt.com/api/library/files/a',
  'http://chatgpt.com/api/library/files/a',
  'https://chatgpt.com:444/api/library/files/a',
  'data:image/png;base64,abc', 'blob:https://chatgpt.com/a', 'javascript:alert(1)', '', null, {},
];
for (const [index, url] of invalidUrls.entries()) test(`reject unapproved image URL #${index + 1}`, () => assert.equal(r.parseImageUrl(url), null));
test('collect excludes samples and deduplicates by ID, preserving first-seen order', () => {
  const images = r.collectImages(['/api/library/files/a', 'https://cdn.oaistatic.com/images-app/a.png', '/api/library/files/b', 'https://chatgpt.com/api/library/files/a']);
  assert.deepEqual(images.map(item => item.id), ['a', 'b']);
});
test('collection has bounded memory / list size', () => {
  const images = r.collectImages(Array.from({ length: 5100 }, (_, i) => `/api/library/files/file_${i}`));
  assert.equal(images.length, 5000);
});
test('only the two explicit backend origins can receive a token', () => {
  for (const origin of r.BACKENDS) assert.equal(r.backendOrigin(`${origin}/`), origin);
  for (const url of ['https://evil.test', 'http://localhost:5174', 'http://127.0.0.1:5175', 'https://imagegen.example.ts.net.evil.test', 'https://user:pass@imagegen.example.ts.net', 'http://127.0.0.1:5174/api', 'http://127.0.0.1:5174/?token=secret', 'http://127.0.0.1:5174/#a']) assert.throws(() => r.backendOrigin(url));
});
test('config validates token without including it in errors', () => {
  assert.deepEqual(r.validateConfig({ token: ' test-token-12345 ' }), { backend: r.BACKENDS[0], token: 'test-token-12345' });
  for (const token of ['', 'short', 'private\nheader-injection', 'a'.repeat(513)]) assert.throws(() => r.validateConfig({ token }), error => !error.message.includes(token || 'secret'));
});
test('bounded missing-ID batches and response cannot inject extra image IDs', () => {
  assert.deepEqual(r.validateIds(['a', 'b', 'a']), ['a', 'b']);
  for (const ids of [[], ['a/b'], null, Array(101).fill('a')]) assert.throws(() => r.validateIds(ids));
  assert.deepEqual(r.missingIds(['a', 'b'], { missing: ['b', 'b'] }), ['b']);
  assert.deepEqual(r.missingIds(['a'], { missing: [] }), []);
  for (const response of [{}, { missing: ['attacker'] }, { missing: 'a' }, { missing: [null] }]) assert.throws(() => r.missingIds(['a'], response));
});
test('manifest is MV3 with minimum permissions and library-only isolated content script', async () => {
  const manifest = JSON.parse(await readFile(new URL('../manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.deepEqual(manifest.host_permissions, ['https://chatgpt.com/*', 'http://127.0.0.1:5174/*', 'https://imagegen.example.ts.net/*']);
  assert.deepEqual(manifest.content_scripts[0].matches, ['https://chatgpt.com/library*']);
  assert.equal(manifest.content_scripts[0].all_frames, false);
  assert.notEqual(manifest.content_scripts[0].world, 'MAIN');
  assert.equal(manifest.background.type, 'module');
  assert.equal(manifest.externally_connectable, undefined);
  assert.equal(manifest.web_accessible_resources, undefined);
});
