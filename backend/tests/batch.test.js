const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const express = require('express');
const { buildWorkflow } = require('../comfy/graphs/qwen');
const { createBatchQueue } = require('../modules/batch/batch-queue');
const { installBatch } = require('../modules/batch/batch-service');

const config = { prompt: 'test edit', steps: 4, denoise: 0.72, rest: 45, unetName: '' };
async function temp(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'batch-test-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}
test('FIFO, cooldown survives restart, pause while active, config applies only to next image', async t => {
  const root = await temp(t);
  let time = 1000, result = {}, busy = true;
  const sent = [], cleaned = [];
  const runner = { idle: async () => !busy, submit: async i => { sent.push(i); return i.id; },
    inspect: async () => result, cleanup: (...args) => cleaned.push(args) };
  const open = () => createBatchQueue({ root, now: () => time, runner, validateModel() {} });
  let q = open();
  assert.throws(() => q.enable(true));
  q.configure(config); q.enable(true);
  q.add([{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }]);
  await q.tick(); assert.equal(sent.length, 0);
  busy = false;
  await Promise.all([q.tick(), q.tick()]); assert.deepEqual(sent.map(i => i.id), ['a']);
  q.add([{ id: 'c', name: 'c' }]); q.enable(false);
  q.configure({ ...config, prompt: 'new', rest: 5 });
  assert.throws(() => q.manage('a', false));
  q = open();
  result = { filename: 'out.png' };
  await q.tick(); assert.deepEqual(cleaned, [['a', true]]);
  q.enable(true); q = open();
  time += 44999; await q.tick(); assert.equal(sent.length, 1);
  time++; await q.tick(); assert.equal(sent[1].id, 'b'); assert.equal(sent[1].config.prompt, 'new');
  result = { error: 'invalid input' }; await q.tick();
  assert.deepEqual(cleaned[1], ['b', false]);
  q.manage('b', true);
  assert.deepEqual(q.publicState().items.map(i => i.id), ['c', 'b']);
  q.manage('c', false); assert.deepEqual(cleaned.at(-1), ['c', true]);
  q.add([{ id: 'd', name: 'd' }]);
  q.add([{ id: 'd', name: 'd' }]);
  q.revise('d', { first: true });
  q.revise('d', { prompt: 'only d' });
  assert.deepEqual(q.publicState().items.map(i => i.id), ['d', 'b']);
  time += 5000;
  await q.tick();
  assert.equal(sent[2].config.prompt, 'only d');
  assert.equal(q.publicState().settings.prompt, 'new');
});

test('HTTP upload and gallery import, ambiguous submit, recover once, output saved before pool cleanup', async t => {
  const dir = await temp(t), galleryDir = path.join(dir, 'gallery'), inputDir = path.join(dir, 'input'), root = path.join(dir, 'pool');
  await Promise.all([fs.mkdir(galleryDir), fs.mkdir(inputDir)]);
  const original = path.join(galleryDir, 'original.png');
  const bytes = await sharp({ create: { width: 10, height: 12, channels: 3, background: '#a0aaff' } }).png().toBuffer();
  await fs.writeFile(original, bytes);
  let calls = 0, body, rows = [], history = {}, finalized = 0, offline = false;
  const options = { root, inputDir, galleryDir, resolveGallery: async n => { assert.equal(n, 'original.png'); return original; },
    validateModel() {}, buildWorkflow, clientId: 'test',
    comfy: {
      async get(url) { if (offline) throw Error('offline'); return { data: url === '/queue' ? { queue_running: rows, queue_pending: [] } : history }; },
      async post(url, sent) { calls++; body = sent; rows = [[0, 'abc', null, sent.extra_data]]; throw Error('lost response'); },
    },
    async finalize(images) { assert.equal((await fs.stat(images[0].path)).size, bytes.length); finalized++; },
  };
  const app = express(); app.use(express.json());
  const batch = installBatch(app, options);
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const url = 'http://127.0.0.1:' + server.address().port + '/api/batch';
  const json = (route, method, body) => fetch(url + route, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const snapshot = () => fetch(url).then(r => r.json());
  assert.equal((await json('/settings', 'PUT', { ...config, rest: 0 })).status, 400);
  assert.equal((await json('/settings', 'PUT', config)).status, 204);
  const form = new FormData(); form.append('image', new Blob([bytes], { type: 'image/png' }), 'test.png');
  assert.equal((await fetch(url + '/items', { method: 'POST', body: form })).status, 201);
  assert.equal((await json('/items', 'POST', { filenames: ['original.png'] })).status, 201);
  const id = (await snapshot()).items[0].id;
  assert.equal((await fetch(url + '/thumb/' + id)).headers.get('content-type'), 'image/webp');
  await json('/enabled', 'PUT', { enabled: true });
  await batch.tick();
  assert.equal(body.prompt['65'].inputs.steps, 4);
  assert.equal(body.prompt['68'].inputs.prompt, 'test edit');
  offline = true; await batch.tick(); assert.equal((await snapshot()).items[0].status, 'active');
  offline = false;
  const recovered = installBatch(express(), options);
  await recovered.tick();
  assert.equal(JSON.parse(await fs.readFile(path.join(root, 'queue.json'))).items[0].promptId, 'abc');
  const filename = path.basename(body.prompt['9'].inputs.filename_prefix) + '_00001_.png';
  await fs.writeFile(path.join(galleryDir, filename), bytes);
  rows = []; history = { abc: { outputs: { 9: { images: [{ subfolder: 'app', filename }] } } } };
  await recovered.tick(); await recovered.tick();
  const state = JSON.parse(await fs.readFile(path.join(root, 'queue.json')));
  assert.equal(state.recent[0].filename, filename); assert.equal(finalized, 1); assert.equal(calls, 1);
  assert.deepEqual(state.items.map(i => i.name), ['original.png']);
  await assert.rejects(fs.stat(path.join(root, id + '.png')), { code: 'ENOENT' });
  await assert.rejects(fs.stat(path.join(inputDir, 'batch-' + id + '.png')), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(original), bytes);
});
test('one admission across simultaneous requests and no submission while GPU is occupied', async () => {
  const { singleJob } = require('../modules/jobs/single-job');
  let count = 0;
  const gate = singleJob({
    get: async () => ({ data: { queue_running: count ? ['job'] : [], queue_pending: [] } }),
    post: async () => ++count,
  });
  const results = await Promise.allSettled([gate.post('/prompt'), gate.post('/prompt')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  await assert.rejects(gate.post('/prompt'), { status: 409 });
  assert.equal(count, 1);
});
