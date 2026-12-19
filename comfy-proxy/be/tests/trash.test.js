const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const express = require('express');
const { installGallery } = require('../services/gallery/gallery-service');
const { installChat } = require('../services/chat/chat-service');

test('trash survives restart, blocks chat copies, restores albums and purges at 14 days', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imagegen-trash-'));
  const root = path.join(dir, 'chats'), inputDir = path.join(dir, 'input'), outputDir = path.join(dir, 'app');
  const id = 'test-chat-0001', turn = 'test-turn-0001', second = 'test-turn-0002';
  const media = path.join(root, id), name = 'Chat_' + turn + '_00001_.png', output = turn + '-result.png';
  const archive = path.join(media, output), copy = path.join(inputDir, 'chat-' + second + '.png');
  const original = path.join(outputDir, name);
  const albums = path.join(dir, 'albums.json');
  const servers = [];
  t.after(async () => {
    for (const server of servers) await new Promise(resolve => server.close(resolve));
    fs.rmSync(dir, { recursive: true, force: true });
  });
  for (const p of [media, inputDir, outputDir]) fs.mkdirSync(p, { recursive: true });
  const png = await sharp({ create: { width: 10, height: 8, channels: 3, background: 'red' } }).png().toBuffer();
  for (const file of [archive, original, copy, path.join(media, 'input.png')]) fs.writeFileSync(file, png);
  fs.writeFileSync(path.join(root, id + '.json'), JSON.stringify({ id, turns: [
    { id: turn, status: 'completed', output, source: 'input.png' },
    { id: second, status: 'completed', source: output, output: 'other.png' },
  ] }));
  fs.writeFileSync(albums, JSON.stringify({ favorites: [name], albums: [{ id: 'test', images: [name] }] }));
  let now = Date.now(), base, trash;
  async function start() {
    const app = express();
    app.use(express.json());
    trash = installGallery(app, outputDir, albums, { now: () => now }).trash;
    const chat = installChat(app, { root, inputDir, outputDir, autoPoll: false, isTrashed: trash.hidden });
    trash.start(chat)();
    const server = app.listen(0, '127.0.0.1');
    servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    base = 'http://127.0.0.1:' + server.address().port + '/api/';
  }
  const call = (route, method = 'GET') => fetch(base + route, { method });
  const get = async route => (await call(route)).json();
  const chat = 'chats/' + id, image = chat + '/media/' + output;
  await start();
  assert.equal((await call(image + '?size=320')).status, 200);
  const first = await (await call('gallery/' + name, 'DELETE')).json();
  assert.equal(first.expiresAt, now + 14 * 86400000);
  await start();
  assert.equal((await get('trash'))[0].filename, name);
  assert.equal((await call('trash/' + first.id + '/thumbnail')).status, 200);
  assert.equal((await call('gallery/' + name)).status, 404);
  assert.equal((await call(image)).status, 404);
  assert.equal((await get(chat)).turns[0].outputDeleted, true);
  assert.equal((await get(chat)).turns[1].sourceDeleted, true);
  now = first.expiresAt - 1;
  fs.writeFileSync(original, 'collision');
  assert.equal((await call('trash/' + first.id + '/restore', 'POST')).status, 409);
  assert.equal(fs.readFileSync(original, 'utf8'), 'collision');
  fs.unlinkSync(original);
  assert.equal((await call('trash/' + first.id + '/restore', 'POST')).status, 200);
  assert.equal((await call(image)).status, 200);
  assert.equal((await get(chat)).turns[1].source, output);
  assert.deepEqual((await get('gallery')).favorites, [name]);
  assert.deepEqual((await get('gallery')).albums[0].images, [name]);
  assert.deepEqual(fs.readFileSync(original), png);
  const next = await (await call('output/' + name, 'DELETE')).json();
  now = next.expiresAt;
  assert.equal((await call('trash/' + next.id + '/restore', 'POST')).status, 404);
  assert.equal((await call('trash/' + next.id + '/thumbnail')).status, 404);
  await trash.sweep();
  await start();
  assert.deepEqual(await get('trash'), []);
  assert.equal((await get(chat)).turns[0].outputDeleted, true);
  assert.equal((await get(chat)).turns[1].source, null);
  assert.equal((await call(image)).status, 404);
  assert.equal((await call(chat + '/media/input.png')).status, 200);
  for (const p of [copy, archive, original]) assert.equal(fs.existsSync(p), false);
  assert.deepEqual(fs.readdirSync(path.join(media, '.preview')), []);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'trash')), []);
  assert.deepEqual(JSON.parse(fs.readFileSync(albums)).favorites, []);
});
