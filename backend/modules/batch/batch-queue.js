const fs = require('node:fs');
const path = require('node:path');
const { randomUUID, randomInt } = require('node:crypto');

const invalid = (message, status = 400) => Object.assign(new Error(message), { status });
const defaults = { prompt: '', steps: 4, denoise: 0.72, rest: 45, unetName: '' };

function createBatchQueue({ root, runner, validateModel, now = Date.now }) {
  const file = path.join(root, 'queue.json');
  let state = { settings: defaults, enabled: false, items: [], recent: [], nextAt: 0 };
  if (fs.existsSync(file)) state = JSON.parse(fs.readFileSync(file, 'utf8'));
  let ticking = false, notice = '';

  // All state changes are short synchronous transactions. No stale snapshot crosses an await.
  function change(update) {
    const next = structuredClone(state);
    update(next);
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify(next));
    fs.renameSync(file + '.tmp', file);
    state = next;
  }
  function configure(raw) {
    const { prompt, steps, denoise, rest, unetName = '' } = raw || {};
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 8000) throw invalid('Nhập prompt từ 1 đến 8000 ký tự.');
    if (!Number.isInteger(steps) || steps < 1 || steps > 100 || !Number.isFinite(denoise) || denoise < 0 || denoise > 1 ||
        !Number.isInteger(rest) || rest < 1 || rest > 86400) throw invalid('Kiểm tra số bước, cường độ và thời gian nghỉ (1–86400 giây).');
    if (typeof unetName !== 'string') throw invalid('Model không hợp lệ.');
    validateModel(unetName);
    const turbo21 = unetName === require('../../comfy/graphs/qwen21').UNET;
    change(s => { s.settings = { prompt: prompt.trim(), steps: turbo21 ? 4 : steps, denoise: turbo21 ? 1 : denoise, rest, unetName }; });
  }
  function enable(value) {
    if (typeof value !== 'boolean' || (value && !state.settings.prompt)) throw invalid('Lưu cấu hình trước khi bật tự động.');
    change(s => { s.enabled = value; });
  }
  function add(items) {
    change(s => {
      const known = new Set([...(s.uploads || []), ...s.items.map(i => i.id)]);
      items = items.filter(i => !known.has(i.id));
      if (s.items.length + items.length > 500) throw invalid('Hàng chờ tối đa 500 ảnh.', 409);
      s.items.push(...items.map(({ id, name }) => ({ id, name, status: 'waiting' })));
      s.uploads = [...known, ...items.map(i => i.id)].slice(-1000);
    });
  }
  function revise(id, body) {
    change(s => {
      const index = s.items.findIndex(i => i.id === id && i.status === 'waiting');
      if (index < 0) throw invalid('Ảnh không còn chờ.', 409);
      if (body.first === true) s.items.unshift(...s.items.splice(index, 1));
      else {
        if (typeof body.prompt !== 'string' || body.prompt.length > 8000) throw invalid('Prompt tối đa 8000 ký tự.');
        s.items[index].override = body.prompt.trim();
      }
    });
  }
  function manage(id, retry) {
    change(s => {
      const index = s.items.findIndex(i => i.id === id);
      const item = s.items[index];
      if (!item) throw invalid('Ảnh không còn trong hàng.', 404);
      if (item.status === 'active' || (retry && item.status !== 'failed')) throw invalid('Ảnh đang được xử lý.', 409);
      s.items.splice(index, 1);
      if (retry) s.items.push({ id, name: item.name, override: item.override, status: 'waiting' });
    });
    if (!retry) runner.cleanup(id, true);
  }
  function publicState() {
    return { ...state, uploads: undefined, notice, items: state.items.map(({ id, name, status, error, promptId, override }) => ({ id, name, status, error, promptId, override })) };
  }
  function finish(item, result) {
    change(s => {
      s.nextAt = now() + item.config.rest * 1000;
      const current = s.items.find(i => i.id === item.id);
      if (result.error) Object.assign(current, { status: 'failed', error: result.error });
      else {
        s.items = s.items.filter(i => i.id !== item.id);
        s.recent.unshift({ id: item.id, name: item.name, filename: result.filename });
        s.recent = s.recent.slice(0, 24);
      }
    });
    runner.cleanup(item.id, !result.error);
  }
  async function tick() {
    if (ticking) return;
    ticking = true;
    try {
      notice = '';
      const active = state.items.find(i => i.status === 'active');
      if (active) {
        const result = await runner.inspect(active);
        if (result.filename || result.error) finish(active, result);
        else if (result.promptId && !active.promptId) change(s => { s.items.find(i => i.id === active.id).promptId = result.promptId; });
        return;
      }
      if (!state.enabled || now() < state.nextAt || !state.items.some(i => i.status === 'waiting')) return;
      if (state.settings.unetName) validateModel(state.settings.unetName);
      if (!(await runner.idle())) { notice = 'Đang đợi ComfyUI rảnh'; return; }
      // User may pause, change settings, or remove a waiting item during the idle check.
      if (!state.enabled) return;
      const next = state.items.find(i => i.status === 'waiting');
      if (!next) return;
      change(s => Object.assign(s.items.find(i => i.id === next.id), {
        status: 'active', attempt: randomUUID(), started: now(), seed: randomInt(1e9), config: { ...s.settings, prompt: next.override || s.settings.prompt },
      }));
      const item = state.items.find(i => i.id === next.id);
      let promptId;
      try { promptId = await runner.submit(item); }
      catch (err) {
        if (err.busy) {
          change(s => { s.items[s.items.findIndex(i => i.id === item.id)] = next; });
          runner.cleanup(item.id, false);
          notice = 'Đang đợi ComfyUI rảnh';
          return;
        }
        if (err.definite) { finish(item, { error: err.message }); return; }
        throw err; // Ambiguous delivery: reconcile using the attempt ID, never submit automatically twice.
      }
      change(s => { s.items.find(i => i.id === item.id).promptId = promptId; });
    } catch (err) {
      notice = err.batchNotice || 'Chưa xác nhận được trạng thái. Đang kiểm tra lại…';
    } finally { ticking = false; }
  }
  return { publicState, configure, enable, add, manage, revise, tick, seen: id => state.uploads?.includes(id) || state.items.some(i => i.id === id) };
}
module.exports = { createBatchQueue, invalid };
