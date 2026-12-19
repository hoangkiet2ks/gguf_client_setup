const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const multer = require('multer');
const sharp = require('sharp');
const { savedImages } = require('../jobs/saved-images');
const missingImage = 'Lượt hoàn tất nhưng không có ảnh.';

// Each conversation is committed atomically; image copies belong to the chat
// archive, not to the temporary ComfyUI output history.
function installChat(app, { root, inputDir, outputDir, comfy, buildWorkflow, autoPoll = true, resolveModels = names => names, onOutput, clientId, onChange, resolveGallery, isTrashed = () => false }) {
  fs.mkdirSync(root, { recursive: true });
  const validId = value => typeof value === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(value);
  const records = new Map();
  for (const file of fs.readdirSync(root).filter(name => name.endsWith('.json'))) {
    try {
      const record = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
      if (validId(record.id) && Array.isArray(record.turns)) records.set(record.id, record);
    } catch (error) { console.error('[CHAT] Cannot read archive', file, error.message); }
  }
  const save = (record, touch = true) => {
    if (touch) record.updatedAt = Date.now();
    const target = path.join(root, `${record.id}.json`);
    fs.writeFileSync(`${target}.tmp`, JSON.stringify(record));
    fs.renameSync(`${target}.tmp`, target);
    records.set(record.id, record);
    onChange?.(record.id);
  };
  const busy = turn => ['submitting', 'queued', 'processing'].includes(turn.status);
  const locks = new Set();
  const mediaDir = record => path.join(root, record.id);
  // Keep source links reversible during retention, but never expose hidden media
  // as a result or a later turn's reusable input.
  function visible(record) {
    const hidden = new Set(record.turns.filter(t => t.output && isTrashed(t.id)).map(t => t.output));
    if (!hidden.size) return record;
    return { ...record, turns: record.turns.map(t => ({
      ...t,
      ...(hidden.has(t.output) && { output: null, outputDeleted: true }),
      ...(hidden.has(t.source) && { source: null, sourceDeleted: true }),
    })) };
  }
  function notifyImage(id) {
    if (!id) return;
    for (const record of records.values()) {
      if (record.turns.some(t => t.id === id)) onChange?.(record.id);
    }
  }
  function purgeImage(id) {
    for (const record of records.values()) {
      const turn = record.turns.find(t => t.id === id && t.output);
      if (!turn) continue;
      if (locks.has(record.id) || record.turns.some(busy)) throw Error('Chat is processing');
      const name = turn.output;
      if (!validId(id) || name !== id + '-result.png') throw Error('Unexpected archive name');
      const directory = mediaDir(record);
      const previews = path.join(directory, '.preview');
      if (fs.existsSync(previews)) {
        for (const preview of fs.readdirSync(previews)) {
          if (preview.startsWith(name + '.') && preview.endsWith('.webp')) fs.rmSync(path.join(previews, preview), { force: true });
        }
      }
      const next = structuredClone(record);
      for (const t of next.turns) {
        if (t.source === name) {
          if (validId(t.id)) fs.rmSync(path.join(inputDir, 'chat-' + t.id + '.png'), { force: true });
          t.source = null;
          t.sourceDeleted = true;
        }
        if (t.output === name) { t.output = null; t.outputDeleted = true; }
      }
      fs.rmSync(path.join(directory, name), { force: true });
      save(next, false);
    }
  }
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 } });
  const summary = record => ({ id: record.id, title: record.title, updatedAt: record.updatedAt,
    pinned: Boolean(record.pinned), count: record.turns.length, busy: record.turns.some(busy) });
  const wrap = action => (req, res, next) => Promise.resolve(action(req, res)).catch(next);
  app.get('/api/chats', (req, res) => res.json([...records.values()].filter(record => !record.deletedAt).map(summary).sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt)));
  app.patch('/api/chats/:id', wrap(async (req, res) => {
    const record = records.get(req.params.id);
    if (!record || record.deletedAt) return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
    const { title, pinned } = req.body || {};
    if ((title === undefined && pinned === undefined) ||
        (title !== undefined && (typeof title !== 'string' || !title.trim() || title.trim().length > 120)) ||
        (pinned !== undefined && typeof pinned !== 'boolean')) return res.status(400).json({ error: 'Tên chat cần từ 1 đến 120 ký tự; trạng thái ghim phải là true hoặc false.' });
    if (title !== undefined) { record.title = title.trim(); record.customTitle = true; }
    if (pinned !== undefined) record.pinned = pinned;
    save(record);
    res.json(summary(record));
  }));
  app.delete('/api/chats/:id', wrap(async (req, res) => {
    const record = records.get(req.params.id);
    if (!record || record.deletedAt) return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
    if (locks.has(record.id) || record.turns.some(busy)) return res.status(409).json({ error: 'Đợi lượt tạo ảnh hoàn tất trước khi xoá chat.' });
    // Keep archived media and gallery files intact; hide the deleted conversation.
    record.deletedAt = Date.now();
    save(record);
    res.json({ deleted: record.id });
  }));
  app.post('/api/chats', (req, res) => {
    const record = { id: randomUUID(), title: 'Cuộc trò chuyện mới', turns: [], createdAt: Date.now() };
    fs.mkdirSync(mediaDir(record), { recursive: true });
    save(record);
    res.status(201).json(record);
  });
  app.get('/api/chats/:id', (req, res) => {
    const record = records.get(req.params.id);
    if (!record || record.deletedAt) return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
    res.json(visible(record));
  });
  app.get('/api/chats/:id/media/:name', wrap(async (req, res) => {
    const record = records.get(req.params.id);
    const name = req.params.name;
    if (!record || !visible(record).turns.some(turn => turn.source === name || turn.output === name)) {
      return res.status(404).json({ error: 'Không tìm thấy ảnh.' });
    }
    res.set('Cache-Control', 'no-store');
    if (req.query.download === '1') return res.download(path.join(mediaDir(record), name));
    const size = Number(req.query.size);
    if (size === 320 || size === 960) {
      const file = path.join(mediaDir(record), name);
      const stat = await fs.promises.stat(file);
      const cache = path.join(mediaDir(record), '.preview');
      const target = path.join(cache, name + '.' + stat.size + '.' + Math.floor(stat.mtimeMs) + '.' + size + '.webp');
      if (!fs.existsSync(target)) {
        const bytes = await sharp(file).rotate().resize(size, size, { fit: 'inside', withoutEnlargement: true }).webp({ quality: size === 320 ? 75 : 87 }).toBuffer();
        await fs.promises.mkdir(cache, { recursive: true });
        const tmp = target + randomUUID();
        await fs.promises.writeFile(tmp, bytes);
        await fs.promises.rename(tmp, target);
      }
      return res.sendFile(path.resolve(target), { dotfiles: 'allow' });
    }
    res.sendFile(path.resolve(mediaDir(record), name));
  }));
  app.post('/api/chats/:id/turns', upload.single('image'), wrap(async (req, res) => {
    const record = records.get(req.params.id);
    if (!record || record.deletedAt) return res.status(404).json({ error: 'Không tìm thấy cuộc trò chuyện.' });
    const turnId = req.body.turnId;
    if (!validId(turnId)) return res.status(400).json({ error: 'Mã lượt không hợp lệ.' });
    // Mobile retries always reuse their id, including after an interrupted upload.
    if (record.turns.some(turn => turn.id === turnId)) return res.status(202).json(visible(record));
    if ([...records.values()].some(other => other.turns.some(t => t.id === turnId))) {
      return res.status(409).json({ error: 'Mã lượt đã được sử dụng.' });
    }
    let models;
    try { models = resolveModels({ unetName: req.body.unet, clipName: req.body.clip, vaeName: req.body.vae }); }
    catch (error) { return res.status(400).json({ error: error.message }); }
    if (locks.has(record.id) || record.turns.some(busy)) return res.status(409).json({ error: 'Đợi ảnh hiện tại hoàn tất rồi chỉnh tiếp.' });
    const prompt = typeof req.body.prompt === 'string' ? req.body.prompt.trim() : '';
    const denoise = models.unetName === require('../../comfy/graphs/qwen21').UNET ? 1 : Number(req.body.denoise ?? 0.75);
    if (!prompt || prompt.length > 4000 || !Number.isFinite(denoise) || denoise < 0 || denoise > 1) {
      return res.status(400).json({ error: 'Nhập yêu cầu tối đa 4000 ký tự và cường độ từ 0 đến 1.' });
    }
    locks.add(record.id);
    try {
      let source = req.body.source;
      if (req.file || (resolveGallery && typeof req.body.galleryName === 'string')) {
        source = `${turnId}-input.png`;
        const input = req.file?.buffer || await resolveGallery(req.body.galleryName);
        await sharp(input, { limitInputPixels: 40000000 }).rotate().png().toFile(path.join(mediaDir(record), source));
      } else {
        const allowed = visible(record).turns;
        source = source || [...allowed].reverse().find(turn => turn.output)?.output;
        if (!source || !allowed.some(turn => turn.source === source || turn.output === source)) {
          return res.status(400).json({ error: 'Chọn ảnh đầu vào cho lượt chỉnh sửa.' });
        }
      }
      const seed = Math.floor(Math.random() * 1e9);
      const turn = { id: turnId, prompt, source, status: 'submitting', createdAt: Date.now(), meta: { seed, steps: 4, denoise, cfg: 1 } };
      record.turns.push(turn);
      if (record.turns.length === 1 && !record.customTitle) record.title = prompt.slice(0, 70);
      save(record);
      try {
        const imageFilename = `chat-${turnId}.png`;
        fs.copyFileSync(path.join(mediaDir(record), source), path.join(inputDir, imageFilename));
        turn.models = { unetName: models.unetName, clipName: models.clipName, vaeName: models.vaeName };
        const workflow = buildWorkflow({ imageFilename, prompt, ...turn.meta, ...models,
          filenamePrefix: `app/Chat_${turnId}` });
        const result = await comfy.post('/prompt', { prompt: workflow, client_id: clientId, extra_data: { chatTurnId: turnId } }, { timeout: 15000 });
        if (!result.data.prompt_id) throw new Error('ComfyUI không trả về mã xử lý.');
        turn.promptId = result.data.prompt_id;
        turn.status = 'queued';
      } catch (error) {
        if (error.busy) {
          record.turns.pop();
          if (req.file || req.body.galleryName) await fs.promises.unlink(path.join(mediaDir(record), source)).catch(() => {});
          await fs.promises.unlink(path.join(inputDir, 'chat-' + turnId + '.png')).catch(() => {});
          save(record);
          return res.status(error.status).json({ error: error.message });
        }
        // Network timeout is ambiguous: recover via queue/history, never submit twice.
        if (error.response || !['ECONNABORTED', 'ETIMEDOUT', 'ECONNRESET'].includes(error.code)) {
          turn.status = 'failed';
          turn.error = error.response?.data?.error?.message || error.message;
        }
      }
      save(record);
      res.status(202).json(visible(record));
    } finally { locks.delete(record.id); }
  }));

  // Check old false failures once on startup. Never resubmit a generation.
  const recovery = new Set();
  for (const record of records.values()) {
    if (record.deletedAt) continue;
    for (const turn of record.turns) {
      if (turn.status === 'failed' && turn.error === missingImage && turn.promptId && !turn.output) recovery.add(turn);
    }
  }
  let polling = false;
  async function poll() {
    if (polling) return;
    polling = true;
    try {
      for (const record of records.values()) for (const turn of record.turns.filter(t => busy(t) || recovery.has(t))) {
        if (locks.has(record.id)) continue;
        const recovering = recovery.delete(turn);
        try {
          if (!turn.promptId) {
            const [queue, history] = await Promise.all([comfy.get('/queue'), comfy.get('/history?max_items=100')]);
            const queued = [...(queue.data.queue_running || []), ...(queue.data.queue_pending || [])]
              .find(item => item[3]?.chatTurnId === turn.id);
            const completed = Object.entries(history.data).find(([, entry]) => entry.prompt?.[3]?.chatTurnId === turn.id);
            turn.promptId = queued?.[1] || completed?.[0];
            if (!turn.promptId) {
              if (Date.now() - turn.createdAt > 120000) { turn.status = 'failed'; turn.error = 'Không xác nhận được lượt trong ComfyUI. Kiểm tra lịch sử trước khi gửi lại.'; save(record); }
              continue;
            }
            turn.status = 'queued';
            save(record);
          }
          const response = await comfy.get(`/history/${encodeURIComponent(turn.promptId)}`);
          const entry = response.data[turn.promptId];
          if (recovering && (record.deletedAt || entry?.status?.status_str !== 'success' ||
              entry.prompt?.[3]?.chatTurnId !== turn.id)) continue;
          if (!entry) {
            const queue = await comfy.get('/queue');
            const running = (queue.data.queue_running || []).some(item => item[1] === turn.promptId);
            const pending = (queue.data.queue_pending || []).some(item => item[1] === turn.promptId);
            if (!running && !pending && Date.now() - turn.createdAt > 120000) {
              turn.status = 'failed'; turn.error = 'Lượt tạo không còn trong hàng đợi/lịch sử ComfyUI.'; save(record);
            } else if (running && turn.status !== 'processing') { turn.status = 'processing'; save(record); }
            continue;
          }
          if (entry.status?.status_str === 'error') {
            turn.status = 'failed'; turn.error = 'ComfyUI xử lý lỗi. Kiểm tra model và bộ nhớ GPU.'; save(record); continue;
          }
          const output = savedImages(entry).find(image => !recovering ||
            (image.subfolder === 'app' && image.filename.startsWith(`Chat_${turn.id}_`)));
          if (!output) {
            if (!recovering && entry.status?.completed) { turn.status = 'failed'; turn.error = missingImage; save(record); }
            continue;
          }
          const file = path.resolve(outputDir, output.subfolder || '', output.filename);
          if (!file.startsWith(path.resolve(outputDir) + path.sep)) throw new Error('Invalid output path');
          const name = `${turn.id}-result.png`;
          fs.copyFileSync(file, path.join(mediaDir(record), name));
          if (onOutput) {
            try {
              await onOutput({ outputPath: file, outputFilename: path.basename(file), archivePath: path.join(mediaDir(record), name),
                meta: { prompt: turn.prompt, ...turn.meta, ...(turn.models || {}) } });
            } catch (error) { console.warn('[CHAT] Không hoàn tất xử lý ảnh', turn.id, error.message); }
          }
          turn.output = name;
          delete turn.error;
          turn.status = 'completed';
          save(record);
        } catch (error) {
          // Leave jobs pending during a network outage or while output is flushing.
          console.warn('[CHAT] Will retry', turn.id, error.message);
        }
      }
    } finally { polling = false; }
  }
  const timer = autoPoll ? setInterval(() => void poll(), 4000) : null;
  timer?.unref();
  app.use('/api/chats', (error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(400).json({ error: error.code === 'LIMIT_FILE_SIZE' ? 'Ảnh tối đa 25 MB.' : error.message });
  });
  return { poll, notifyImage, purgeImage, close: () => clearInterval(timer) };
}
module.exports = { installChat };
