const fs = require('fs/promises');
const path = require('path');
const sharp = require('sharp');
const { randomUUID, createHash } = require('crypto');
const { albumStore } = require('./album-store');
const { createTrash } = require('./trash');

function installGallery(app, root, metadataFile = path.join(root, '.albums.json'), { imageMeta, thumbDir, cropsRoot, chatgptRoot, now } = {}) {
  const albums = albumStore(metadataFile);
  const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };
  const albumName = value => {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > 80) fail('Tên album cần từ 1 đến 80 ký tự.');
    return value.trim();
  };
  const extension = /\.(png|jpe?g|webp|bmp)$/i;
  const wrap = fn => async (req, res) => {
    try { await fn(req, res); }
    catch (error) { res.status(error.code === 'ENOENT' ? 404 : error.status || 500).json({ error: error.code === 'ENOENT' ? 'Ảnh không còn tồn tại.' : error.message }); }
  };
  function destination(name) {
    if (!extension.test(name) || name !== path.basename(name) || /[\\/:]/.test(name)) {
      throw Object.assign(new Error('Tên ảnh không hợp lệ.'), { status: 400 });
    }
    // Ảnh cắt từ Studio (tên bắt đầu bằng cat_) nằm ở thư mục riêng, hiện trong mục "Ảnh cắt".
    // Ảnh lưu từ Thư viện ChatGPT (cgpt_) cũng ở thư mục riêng, mục "Ảnh ChatGPT".
    const folder = cropsRoot && name.startsWith('cat_') ? cropsRoot : chatgptRoot && name.startsWith('cgpt_') ? chatgptRoot : root;
    return path.join(folder, name);
  }
  async function resolveImage(name) {
    const file = destination(name);
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink()) throw Object.assign(new Error('Không phải file ảnh.'), { status: 400 });
    return file;
  }
  // Ảnh thu nhỏ: tạo một lần rồi lưu trên đĩa (thumbDir); lần sau chỉ đọc file. Tên cache gắn với kích thước + thời gian sửa
  // của ảnh gốc nên ảnh đổi là cache tự đổi. ETag giúp trình duyệt nhận 304 thay vì tải lại.
  const thumbPrefix = name => createHash('sha1').update(name).digest('hex').slice(0, 16);
  async function thumbnail(file, name) {
    const stat = await fs.stat(file);
    const etag = createHash('sha1').update(`${name}|${stat.size}|${stat.mtimeMs}`).digest('hex').slice(0, 20);
    const make = () => sharp(file).rotate().resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 75 }).toBuffer();
    if (!thumbDir) return { etag, data: await make() };
    const cached = path.join(thumbDir, `${thumbPrefix(name)}-${etag}.webp`);
    try { return { etag, data: await fs.readFile(cached) }; } catch {}
    const data = await make();
    try {
      await fs.mkdir(thumbDir, { recursive: true });
      await removeThumbs(name);
      await fs.writeFile(cached, data);
    } catch {}
    return { etag, data };
  }
  async function removeThumbs(name) {
    if (!thumbDir) return;
    const prefix = `${thumbPrefix(name)}-`;
    const files = await fs.readdir(thumbDir).catch(() => []);
    await Promise.all(files.filter(file => file.startsWith(prefix)).map(file => fs.unlink(path.join(thumbDir, file)).catch(() => {})));
  }
  async function listImages(directory, accept = () => true) {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
    return (await Promise.all(entries.filter(entry => entry.isFile() && extension.test(entry.name) && accept(entry.name)).map(async entry => {
      try {
        const stat = await fs.stat(path.join(directory, entry.name));
        return { filename: entry.name, bytes: stat.size, modifiedAt: stat.mtimeMs, meta: imageMeta?.get(entry.name) || undefined };
      } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    }))).filter(Boolean).sort((a, b) => b.modifiedAt - a.modifiedAt);
  }
  const trash = createTrash({
    root: path.join(path.dirname(metadataFile), 'trash'), destination, now,
    async cleanup(name) {
      await removeThumbs(name);
      await imageMeta?.remove(name);
      await albums.update(data => {
        data.favorites = data.favorites.filter(n => n !== name);
        for (const album of data.albums) album.images = album.images.filter(n => n !== name);
      });
    }
  });
  app.get('/api/trash', wrap(async (req, res) => {
    res.set('Cache-Control', 'no-store').json(trash.list());
  }));
  app.get('/api/trash/:id/thumbnail', wrap(async (req, res) => {
    const bytes = await sharp(trash.preview(req.params.id)).rotate()
      .resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp().toBuffer();
    res.set('Cache-Control', 'no-store').type('webp').send(bytes);
  }));
  app.post('/api/trash/:id/restore', wrap(async (req, res) => {
    res.json(trash.restore(req.params.id));
  }));
  app.get('/api/gallery', wrap(async (req, res) => {
    const images = await listImages(root, name => !(cropsRoot && name.startsWith('cat_')) && !(chatgptRoot && name.startsWith('cgpt_')));
    const crops = cropsRoot ? await listImages(cropsRoot, name => name.startsWith('cat_')) : [];
    const chatgpt = chatgptRoot ? await listImages(chatgptRoot, name => name.startsWith('cgpt_')) : [];
    const existing = new Set([...images, ...crops, ...chatgpt].map(image => image.filename));
    const saved = await albums.read();
    res.set('Cache-Control', 'no-store').json({ images, crops, chatgpt, favorites: saved.favorites.filter(name => existing.has(name)), albums: saved.albums.map(album => ({ ...album, images: album.images.filter(name => existing.has(name)) })) });
  }));
  app.put('/api/gallery/favorites', wrap(async (req, res) => {
    const { filename, included } = req.body || {};
    if (typeof filename !== 'string' || typeof included !== 'boolean') fail('Yêu cầu yêu thích không hợp lệ.');
    await resolveImage(filename);
    await albums.update(data => {
      data.favorites = data.favorites.filter(name => name !== filename);
      if (included) data.favorites.push(filename);
    });
    res.json({ filename, included });
  }));
  app.post('/api/gallery/albums', wrap(async (req, res) => {
    const name = albumName(req.body?.name);
    const album = await albums.update(data => {
      if (data.albums.some(item => item.name.toLocaleLowerCase() === name.toLocaleLowerCase())) fail('Tên album đã tồn tại.', 409);
      const item = { id: randomUUID(), name, images: [] };
      data.albums.push(item);
      return item;
    });
    res.status(201).json(album);
  }));
  app.patch('/api/gallery/albums/:id', wrap(async (req, res) => {
    const name = albumName(req.body?.name);
    res.json(await albums.update(data => {
      const item = data.albums.find(item => item.id === req.params.id);
      if (!item) fail('Album không còn tồn tại.', 404);
      if (data.albums.some(other => other.id !== item.id && other.name.toLocaleLowerCase() === name.toLocaleLowerCase())) fail('Tên album đã tồn tại.', 409);
      item.name = name;
      return item;
    }));
  }));
  app.delete('/api/gallery/albums/:id', wrap(async (req, res) => {
    await albums.update(data => { data.albums = data.albums.filter(item => item.id !== req.params.id); });
    res.json({ deleted: req.params.id });
  }));
  app.put('/api/gallery/albums/:id/images', wrap(async (req, res) => {
    const { filename, filenames, included } = req.body || {};
    const names = filenames === undefined ? [filename] : filenames;
    if (!Array.isArray(names) || !names.length || names.length > 5000 || names.some(name => typeof name !== 'string') || typeof included !== 'boolean') fail('Yêu cầu album không hợp lệ.');
    const uniqueNames = [...new Set(names)];
    await Promise.all(uniqueNames.map(resolveImage));
    res.json(await albums.update(data => {
      const item = data.albums.find(item => item.id === req.params.id);
      if (!item) fail('Album không còn tồn tại.', 404);
      item.images = item.images.filter(name => !uniqueNames.includes(name));
      if (included) item.images.push(...uniqueNames);
      return item;
    }));
  }));
  app.get('/api/gallery/:name', wrap(async (req, res) => {
    const file = await resolveImage(req.params.name);
    res.set('Cache-Control', 'no-store');
    if (req.query.thumbnail === '1') {
      const { etag, data } = await thumbnail(file, req.params.name);
      res.set({ 'Cache-Control': 'private, no-cache', ETag: `"${etag}"` });
      if (req.get('if-none-match') === `"${etag}"`) return res.status(304).end();
      return res.type('webp').send(data);
    }
    res.sendFile(path.resolve(file));
  }));
  app.delete(['/api/gallery/:name', '/api/output/:name'], wrap(async (req, res) => {
    const file = await resolveImage(req.params.name);
    // Windows accepts alternate casing and short names. Only accept the canonical gallery key.
    if (!(await fs.readdir(path.dirname(file))).includes(req.params.name)) fail('Sai tên ảnh.', 404);
    const item = trash.move(req.params.name, file);
    res.json({ success: true, deleted: item.filename, ...item });
  }));
  return { resolveImage, trash };
}
module.exports = { installGallery };
