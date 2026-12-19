const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const multer = require('multer');
const sharp = require('sharp');
const { createBatchQueue, invalid } = require('./batch-queue');
const { savedImages } = require('../jobs/saved-images');

const MAX_BYTES = 50 * 1024 * 1024;
function createRunner({ root, inputDir, galleryDir, comfy, clientId, buildWorkflow, finalize }) {
  const inputName = id => 'batch-' + id + '.png';
  const prefix = item => 'Batch_' + item.attempt;
  async function jobs() {
    const { data } = await comfy.get('/queue');
    if (!Array.isArray(data.queue_running) || !Array.isArray(data.queue_pending)) throw Error('Invalid queue response');
    return [...data.queue_running, ...data.queue_pending];
  }
  async function submit(item) {
    const imageFilename = inputName(item.id);
    try {
      await fs.promises.copyFile(path.join(root, item.id + '.png'), path.join(inputDir, imageFilename));
      await fs.promises.mkdir(galleryDir, { recursive: true });
    } catch { throw Object.assign(Error('Không chuẩn bị được ảnh đầu vào.'), { definite: true }); }
    const workflow = buildWorkflow({ ...item.config, imageFilename, seed: item.seed, cfg: 1, filenamePrefix: 'app/' + prefix(item) });
    try {
      const { data } = await comfy.post('/prompt', { client_id: clientId, prompt: workflow, extra_data: { batchAttempt: item.attempt } });
      if (!data.prompt_id) throw Error('Missing prompt ID');
      return data.prompt_id;
    } catch (err) {
      if (err.response?.status === 400 || err.response?.status === 422) {
        throw Object.assign(Error('ComfyUI từ chối workflow. Kiểm tra model và cấu hình.'), { definite: true });
      }
      throw err;
    }
  }
  async function inspect(item) {
    const expected = new RegExp('^' + prefix(item) + '_[0-9]+_?\\.png$', 'i');
    let filename;
    if (item.promptId) {
      const { data } = await comfy.get('/history/' + encodeURIComponent(item.promptId));
      const record = data[item.promptId];
      if (record?.status?.status_str === 'error') return { error: 'ComfyUI báo lỗi hoặc lượt chạy bị ngắt.' };
      filename = savedImages(record).find(i => i.subfolder === 'app' && expected.test(i.filename))?.filename;
    }
    if (!filename) {
      const queue = await jobs();
      const found = queue.find(row => row[3]?.batchAttempt === item.attempt || (item.promptId && row[1] === item.promptId));
      if (found) return { promptId: found[1] };
      // A response/history entry may have been lost across a restart. SaveImage uses a unique attempt prefix.
      const files = await fs.promises.readdir(galleryDir).catch(err => { if (err.code === 'ENOENT') return []; throw err; });
      filename = files.find(name => expected.test(name));
      if (!filename) return Date.now() - item.started < 60000 ? {} : { error: 'Không tìm thấy lượt chạy hoặc kết quả. Hãy kiểm tra rồi bấm Thử lại.' };
    }
    const outputPath = path.join(galleryDir, filename);
    const stat = await fs.promises.lstat(outputPath).catch(err => { if (err.code !== 'ENOENT') throw err; });
    if (!stat?.isFile() || !stat.size) return { error: 'Kết quả không còn trong kho. Ảnh đầu vào vẫn được giữ.' };
    await finalize([{ filename, path: outputPath }], item);
    return { filename };
  }
  function cleanup(id, removeSource) {
    const paths = [path.join(inputDir, inputName(id))];
    if (removeSource) paths.push(path.join(root, id + '.png'), path.join(root, id + '.webp'));
    for (const file of paths) {
      try { fs.unlinkSync(file); } catch (err) { if (err.code !== 'ENOENT') console.warn('[BATCH] Không dọn được tệp tạm:', err.code); }
    }
  }
  return { idle: async () => !(await jobs()).length, submit, inspect, cleanup };
}

function installBatch(app, options) {
  const { root, resolveGallery, validateModel } = options;
  const runner = createRunner(options);
  const queue = createBatchQueue({ root, runner, validateModel });
  const staging = new Set();
  const upload = multer({ dest: path.join(root, 'uploads'), limits: { files: 1, fileSize: MAX_BYTES, fields: 2, fieldSize: 1024 } }).single('image');
  const wrap = fn => async (req, res) => {
    try { await fn(req, res); }
    catch (err) {
      const status = err instanceof multer.MulterError ? 400 : err.status || 500;
      res.status(status).json({ error: err instanceof multer.MulterError ? 'Chọn một ảnh tối đa 50 MB mỗi lần tải.' : status < 500 ? err.message : 'Không lưu được thay đổi. Kiểm tra dung lượng máy chủ.' });
    }
  };
  async function stage(source, name, items, id = randomUUID()) {
    if ((await fs.promises.stat(source)).size > MAX_BYTES) throw invalid('Ảnh vượt quá 50 MB.');
    items.push({ id, name: path.basename(name).slice(0, 240) });
    const target = path.join(root, id + '.png');
    try {
      const image = sharp(source, { limitInputPixels: 40000000 });
      if (!['png', 'jpeg', 'webp'].includes((await image.metadata()).format)) throw invalid('Chỉ nhận ảnh PNG, JPEG và WebP.');
      await image.rotate().png().toFile(target);
      await sharp(target).resize(320, 320, { fit: 'inside', withoutEnlargement: true }).webp().toFile(path.join(root, id + '.webp'));
    } catch (err) {
      if (err.status || ['ENOSPC', 'EACCES'].includes(err.code)) throw err;
      throw invalid('Không đọc được ảnh hoặc ảnh vượt quá 40 megapixel.');
    }
  }
  app.get('/api/batch', wrap(async (req, res) => {
    const state = queue.publicState();
    const present = await Promise.all(state.recent.map(async item =>
      (await fs.promises.stat(path.join(options.galleryDir, item.filename)).catch(() => null))?.isFile()));
    res.json({ ...state, recent: state.recent.filter((_, i) => present[i]) });
  }));
  app.put('/api/batch/settings', wrap((req, res) => { queue.configure(req.body); res.sendStatus(204); }));
  app.put('/api/batch/enabled', wrap((req, res) => { queue.enable(req.body?.enabled); res.sendStatus(204); }));
  app.post('/api/batch/items', wrap(async (req, res) => {
    const items = [];
    let reserved;
    try {
      if (req.is('multipart/form-data')) {
        await new Promise((resolve, reject) => upload(req, res, err => err ? reject(err) : resolve()));
        if (!req.file) throw invalid('Thiếu ảnh.');
        const id = req.body.uploadId;
        if (id !== undefined) {
          if (typeof id !== 'string' || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) throw invalid('Mã tải lên không hợp lệ.');
          if (queue.seen(id)) return res.json({ count: 0 });
          if (staging.has(id)) throw invalid('Tệp đang được xử lý.', 409);
          staging.add(id); reserved = id;
        }
        await stage(req.file.path, req.body.name || req.file.originalname, items, id);
      } else {
        const names = req.body?.filenames;
        if (!Array.isArray(names) || !names.length || names.length > 100 || names.some(n => typeof n !== 'string')) throw invalid('Chọn từ 1 đến 100 ảnh trong kho.');
        for (const name of names) await stage(await resolveGallery(name), name, items);
      }
      queue.add(items);
      res.status(201).json({ count: items.length });
    } catch (err) {
      for (const { id } of items) runner.cleanup(id, true);
      throw err;
    } finally {
      if (reserved) staging.delete(reserved);
      if (req.file) await fs.promises.unlink(req.file.path).catch(() => {});
    }
  }));
  app.get('/api/batch/thumb/:id', wrap((req, res) => {
    if (!/^[a-f0-9-]{36}$/.test(req.params.id)) throw invalid('Không tìm thấy ảnh.', 404);
    res.sendFile(path.join(root, req.params.id + '.webp'));
  }));
  app.delete('/api/batch/items/:id', wrap((req, res) => { queue.manage(req.params.id, false); res.sendStatus(204); }));
  app.patch('/api/batch/items/:id', wrap((req, res) => { queue.revise(req.params.id, req.body || {}); res.sendStatus(204); }));
  app.post('/api/batch/items/:id/retry', wrap((req, res) => { queue.manage(req.params.id, true); res.sendStatus(204); }));
  return { tick: queue.tick, start() { const timer = setInterval(queue.tick, 2000); timer.unref(); } };
}
module.exports = { installBatch, createRunner };
