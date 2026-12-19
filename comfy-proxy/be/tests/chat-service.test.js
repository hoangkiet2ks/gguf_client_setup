const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const sharp = require('sharp');
const { installChat } = require('../services/chat/chat-service');

test('Qwen 2.1 archives node 16 and recovers only matching false failures without resubmitting', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-qwen21-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const id = 'test-chat-21';
  fs.mkdirSync(path.join(root, id));
  fs.mkdirSync(path.join(root, 'app'));
  const turns = ['queued', 'failed', 'failed'].map((status, i) => ({
    id: 'test-turn-' + i, promptId: 'p' + i, status,
    error: status === 'failed' ? 'Lượt hoàn tất nhưng không có ảnh.' : undefined
  }));
  const file = path.join(root, id + '.json');
  fs.writeFileSync(file, JSON.stringify({ id, turns }));
  const history = {};
  for (const turn of turns) {
    const filename = 'Chat_' + turn.id + '_00001_.png';
    fs.writeFileSync(path.join(root, 'app', filename), turn.id);
    history[turn.promptId] = {
      prompt: [0, turn.promptId, { 9: { class_type: 'PreviewImage' }, 16: { class_type: 'SaveImage' } },
        { chatTurnId: turn === turns[2] ? 'other-turn' : turn.id }],
      status: { completed: true, status_str: 'success' },
      outputs: { 9: { images: [{ filename: 'preview.png', type: 'temp' }] },
        16: { images: [{ subfolder: 'app', filename, type: 'output' }] } }
    };
  }
  let reads = 0, posts = 0;
  const service = installChat(express(), { root, outputDir: root, autoPoll: false,
    comfy: { get: async () => { reads++; return { data: history }; }, post: () => posts++ } });
  await service.poll();
  await service.poll();
  const saved = JSON.parse(fs.readFileSync(file)).turns;
  assert.deepEqual(saved.map(t => t.status), ['completed', 'completed', 'failed']);
  for (const turn of saved.slice(0, 2)) {
    assert.equal(turn.error, undefined);
    assert.equal(fs.readFileSync(path.join(root, id, turn.output), 'utf8'), turn.id);
  }
  assert.equal(reads, 3);
  assert.equal(posts, 0);
});

test('chat pin rename and soft delete persist without removing generated images', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-manage-test-'));
  const root = path.join(dir, 'archive'), inputDir = path.join(dir, 'input'), outputDir = path.join(dir, 'output');
  for (const folder of [root, inputDir, outputDir, path.join(outputDir, 'app')]) fs.mkdirSync(folder, { recursive: true });
  const id = 'manage-chat-0001', busyId = 'manage-chat-0002';
  fs.mkdirSync(path.join(root, id));
  const pixels = Buffer.from('preserve original bytes');
  fs.writeFileSync(path.join(root, id, 'result.png'), pixels);
  fs.writeFileSync(path.join(outputDir, 'app', 'result.png'), pixels);
  fs.writeFileSync(path.join(root, id + '.json'), JSON.stringify({ id, title: 'Old name', updatedAt: 1, turns: [{ id: 'turn-0001', status: 'completed', output: 'result.png' }] }));
  fs.writeFileSync(path.join(root, busyId + '.json'), JSON.stringify({ id: busyId, title: 'Busy', updatedAt: Date.now() + 100000, turns: [{ status: 'queued' }] }));
  const servers = [], services = [];
  t.after(async () => {
    services.forEach(service => service.close());
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function start() {
    const app = express(); app.use(express.json());
    services.push(installChat(app, { root, inputDir, outputDir, comfy: {}, buildWorkflow: () => {}, autoPoll: false }));
    const server = app.listen(0, '127.0.0.1'); servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}/api/chats`;
  }
  let base = await start();
  const patch = body => fetch(`${base}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await patch({ title: ' ' })).status, 400);
  assert.equal((await patch({ pinned: 'yes' })).status, 400);
  assert.equal((await patch({ title: 'My renamed chat', pinned: true })).status, 200);
  let list = await (await fetch(base)).json();
  assert.equal(list[0].id, id); assert.equal(list[0].pinned, true);
  base = await start();
  let record = await (await fetch(`${base}/${id}`)).json();
  assert.equal(record.title, 'My renamed chat'); assert.equal(record.customTitle, true); assert.equal(record.pinned, true);
  assert.equal((await patch({ pinned: false })).status, 200);
  assert.equal((await fetch(`${base}/${busyId}`, { method: 'DELETE' })).status, 409);
  assert.equal((await fetch(`${base}/${id}`, { method: 'DELETE' })).status, 200);
  base = await start();
  list = await (await fetch(base)).json();
  assert.equal(list.some(chat => chat.id === id), false);
  assert.equal((await fetch(`${base}/${id}`)).status, 404);
  assert.equal((await fetch(`${base}/${id}/turns`, { method: 'POST' })).status, 404);
  assert.deepEqual(fs.readFileSync(path.join(root, id, 'result.png')), pixels);
  assert.deepEqual(fs.readFileSync(path.join(outputDir, 'app', 'result.png')), pixels);
  assert.equal((await fetch(`${base}/${id}/media/result.png`)).status, 200);
});

test('chat archives input/output, deduplicates submissions and resumes after restart', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'image-chat-test-'));
  const inputDir = path.join(dir, 'input'); const outputDir = path.join(dir, 'output');
  fs.mkdirSync(inputDir); fs.mkdirSync(outputDir);
  const png = await sharp({ create: { width: 8, height: 8, channels: 3, background: '#3388aa' } }).png().toBuffer();
  let posts = 0; const graphs = []; const history = {};
  const comfy = {
    post: async (url, body) => { graphs.push(body.prompt); return { data: { prompt_id: `prompt-${++posts}` } }; },
    get: async url => ({ data: url.startsWith('/history/') ? history : { queue_running: [], queue_pending: [] } })
  };
  const options = { root: path.join(dir, 'archive'), inputDir, outputDir, comfy, buildWorkflow: value => value, autoPoll: false };
  const app = express(); app.use(express.json()); const service = installChat(app, options);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => { server.close(); service.close(); });
  const base = `http://127.0.0.1:${server.address().port}/api/chats`;
  const record = await (await fetch(base, { method: 'POST' })).json();
  const form = () => { const body = new FormData(); body.append('turnId', 'test-turn-0001'); body.append('prompt', 'Change the background to blue'); body.append('image', new Blob([png]), 'test.png'); return body; };
  let response = await fetch(`${base}/${record.id}/turns`, { method: 'POST', body: form() });
  assert.equal(response.status, 202);
  response = await fetch(`${base}/${record.id}/turns`, { method: 'POST', body: form() });
  assert.equal(response.status, 202); assert.equal(posts, 1);
  const parallel = new FormData(); parallel.append('turnId', 'test-turn-0002'); parallel.append('prompt', 'Change to green');
  assert.equal((await fetch(`${base}/${record.id}/turns`, { method: 'POST', body: parallel })).status, 409);
  fs.writeFileSync(path.join(outputDir, 'result.png'), png);
  history['prompt-1'] = { status: { status_str: 'success', completed: true }, outputs: { '9': { images: [{ filename: 'result.png' }] } } };
  // A fresh service reads pending jobs from disk and archives their finished output.
  const app2 = express(); app2.use(express.json()); const resumed = installChat(app2, options);
  t.after(() => resumed.close());
  await resumed.poll();
  const saved = JSON.parse(fs.readFileSync(path.join(options.root, `${record.id}.json`)));
  assert.equal(saved.turns[0].status, 'completed');
  assert.deepEqual(fs.readFileSync(path.join(options.root, record.id, saved.turns[0].output)), png);
  assert.equal(graphs[0].steps, 4);
  const server2 = app2.listen(0, '127.0.0.1'); await new Promise(resolve => server2.once('listening', resolve));
  t.after(() => server2.close());
  const base2 = `http://127.0.0.1:${server2.address().port}/api/chats/${record.id}`;
  const next = new FormData(); next.append('turnId', 'test-turn-0002'); next.append('prompt', 'Make the background green');
  const continued = await (await fetch(`${base2}/turns`, { method: 'POST', body: next })).json();
  assert.equal(continued.turns[1].source, saved.turns[0].output);
  assert.equal(posts, 2);
  const denied = await fetch(`${base2}/media/unknown.png`);
  assert.equal(denied.status, 404);
  assert.equal((await fetch(`${base2}/media/${saved.turns[0].output}`)).status, 200);
  const media = base2 + '/media/' + saved.turns[0].output;
  for (const size of [320, 960]) {
    const preview = await fetch(media + '?size=' + size);
    assert.equal(preview.headers.get('content-type'), 'image/webp');
    assert.equal((await sharp(Buffer.from(await preview.arrayBuffer())).metadata()).width, 8);
  }
  assert.deepEqual(Buffer.from(await (await fetch(media + '?size=320&download=1')).arrayBuffer()), png);
});
