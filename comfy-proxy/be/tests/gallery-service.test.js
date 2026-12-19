const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const express = require('express');
const sharp = require('sharp');
const { installGallery } = require('../services/gallery/gallery-service');

test('favorites preserve legacy albums, persist, deduplicate, and validate image targets', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-favorites-test-'));
  const metadata = path.join(root, 'albums.json');
  const original = { albums: [{ id: 'legacy', name: 'My album', images: ['one.png'] }] };
  await fs.writeFile(metadata, JSON.stringify(original));
  await fs.writeFile(path.join(root, 'one.png'), 'test');
  await fs.writeFile(path.join(root, 'two.png'), 'test');
  const servers = [];
  t.after(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
    await fs.rm(root, { recursive: true, force: true });
  });
  async function start() {
    const app = express(); app.use(express.json()); installGallery(app, root, metadata);
    const server = app.listen(0, '127.0.0.1'); servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}/api/gallery`;
  }
  const base = await start();
  const put = (body, endpoint = base) => fetch(`${endpoint}/favorites`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.deepEqual((await (await fetch(base)).json()).favorites, []);
  assert.ok((await Promise.all(['one.png', 'two.png'].map(filename => put({ filename, included: true })))).every(response => response.ok));
  assert.equal((await put({ filename: 'one.png', included: true })).status, 200);
  assert.equal((await put({ filename: '../outside.png', included: true })).status, 400);
  assert.equal((await put({ filename: 'absent.png', included: true })).status, 404);
  assert.equal((await put({ filename: 'one.png', included: 'yes' })).status, 400);
  const restarted = await start();
  const listing = await (await fetch(restarted)).json();
  assert.deepEqual(listing.favorites.sort(), ['one.png', 'two.png']);
  assert.deepEqual(listing.albums, original.albums);
  assert.equal((await put({ filename: 'one.png', included: false }, restarted)).status, 200);
  assert.deepEqual((await (await fetch(restarted)).json()).favorites, ['two.png']);
  assert.equal((await fetch(`${restarted}/two.png`, { method: 'DELETE' })).status, 200);
  assert.deepEqual((await (await fetch(restarted)).json()).favorites, []);
  assert.equal(await fs.readFile(path.join(root, 'one.png'), 'utf8'), 'test');
});
test('gallery lists app images, generates thumbnails and deletes only the selected file', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-test-'));
  const appDir = path.join(root, 'app'); await fs.mkdir(appDir);
  const png = await sharp({ create: { width: 10, height: 10, channels: 3, background: '#234567' } }).png().toBuffer();
  await fs.writeFile(path.join(appDir, 'one.png'), png);
  await fs.writeFile(path.join(root, 'outside.png'), png);
  await fs.writeFile(path.join(appDir, 'notes.txt'), 'not an image');
  const app = express(); installGallery(app, appDir);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}/api/gallery`;
  const list = await (await fetch(base)).json(); assert.equal(list.images.length, 1);
  assert.equal((await fetch(`${base}/one.png?thumbnail=1`)).headers.get('content-type'), 'image/webp');
  assert.equal((await fetch(`${base}/notes.txt`, { method: 'DELETE' })).status, 400);
  assert.equal((await fetch(`${base}/..%5Coutside.png`, { method: 'DELETE' })).status, 400);
  assert.equal((await fetch(`${base}/one.png`, { method: 'DELETE' })).status, 200);
  await assert.rejects(fs.stat(path.join(appDir, 'one.png')), { code: 'ENOENT' });
  assert.deepEqual(await fs.readFile(path.join(root, 'outside.png')), png);
  assert.equal((await fetch(`${base}/one.png`, { method: 'DELETE' })).status, 404);
});

test('user albums persist, handle concurrent additions, and deleting an album keeps images', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gallery-albums-test-'));
  const metadata = path.join(root, 'data', 'albums.json');
  await fs.writeFile(path.join(root, 'one.png'), 'test');
  await fs.writeFile(path.join(root, 'two.png'), 'test');
  const servers = [];
  t.after(async () => {
    await Promise.all(servers.map(server => new Promise(resolve => server.close(resolve))));
    await fs.rm(root, { recursive: true, force: true });
  });
  async function start() {
    const app = express(); app.use(express.json()); installGallery(app, root, metadata);
    const server = app.listen(0, '127.0.0.1'); servers.push(server);
    await new Promise(resolve => server.once('listening', resolve));
    return `http://127.0.0.1:${server.address().port}/api/gallery`;
  }
  const base = await start();
  const send = (url, method, body) => fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await send(`${base}/albums`, 'POST', { name: '  ' })).status, 400);
  const created = await send(`${base}/albums`, 'POST', { name: '  Ảnh yêu thích  ' });
  assert.equal(created.status, 201);
  const album = await created.json();
  assert.equal(album.name, 'Ảnh yêu thích');
  assert.equal((await send(`${base}/albums`, 'POST', { name: album.name })).status, 409);
  const added = await Promise.all(['one.png', 'two.png'].map(filename => send(`${base}/albums/${album.id}/images`, 'PUT', { filename, included: true })));
  assert.ok(added.every(response => response.ok));
  assert.equal((await send(`${base}/albums/${album.id}/images`, 'PUT', { filename: '../outside.png', included: true })).status, 400);
  await send(`${base}/albums/${album.id}`, 'PATCH', { name: 'Ảnh đã chọn' });
  const restarted = await start();
  let listing = await (await fetch(restarted)).json();
  assert.equal(listing.albums[0].name, 'Ảnh đã chọn');
  assert.deepEqual(listing.albums[0].images.sort(), ['one.png', 'two.png']);
  await send(`${restarted}/albums/${album.id}/images`, 'PUT', { filename: 'one.png', included: false });
  listing = await (await fetch(restarted)).json();
  assert.deepEqual(listing.albums[0].images, ['two.png']);
  assert.equal((await fetch(`${restarted}/albums/${album.id}`, { method: 'DELETE' })).status, 200);
  assert.equal((await (await fetch(restarted)).json()).albums.length, 0);
  assert.equal(await fs.readFile(path.join(root, 'one.png'), 'utf8'), 'test');
  assert.equal(await fs.readFile(path.join(root, 'two.png'), 'utf8'), 'test');
});
