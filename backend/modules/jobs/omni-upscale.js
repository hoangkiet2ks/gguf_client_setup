const fs = require('node:fs');
const path = require('node:path');
const { UNET } = require('../../comfy/graphs/qwen21');

const node = 'ImageGenCuda125';
function omniUpscale(file, client) {
  let enabled = true;
  try { enabled = JSON.parse(fs.readFileSync(file, 'utf8')).enabled === true; }
  catch (err) { if (err.code !== 'ENOENT') enabled = false; }

  async function available() {
    try {
      const { data } = await client.get('/object_info/' + node, { timeout: 1200 });
      return Boolean(data?.[node]?.input?.required?.image);
    } catch { return false; }
  }
  function save(value) {
    if (typeof value !== 'boolean') throw new TypeError('Expected a boolean');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file + '.tmp', JSON.stringify({ enabled: value }));
    fs.renameSync(file + '.tmp', file);
    enabled = value;
  }
  async function prepare(body) {
    const graph = body?.prompt;
    if (!enabled || graph?.[10]?.inputs?.unet_name !== UNET ||
        graph[15]?.class_type !== 'VAEDecode' || graph[16]?.class_type !== 'SaveImage' ||
        graph[16].inputs.images?.[0] !== '15' || graph[17]) return body;
    if (!await available() || !enabled) return body;
    return { ...body, prompt: {
      ...graph,
      17: { class_type: node, inputs: { image: graph[16].inputs.images } },
      16: { ...graph[16], inputs: { ...graph[16].inputs, images: ['17', 0] } },
    } };
  }
  function install(app) {
    const url = '/api/settings/omni-upscale';
    app.get(url, async (req, res) => {
      const ready = await available();
      res.set('Cache-Control', 'no-store').json({ enabled, available: ready });
    });
    app.put(url, (req, res) => {
      if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'Thiết lập không hợp lệ.' });
      try { save(req.body.enabled); res.json({ enabled }); }
      catch { res.status(500).json({ error: 'Không lưu được thiết lập upscale.' }); }
    });
  }
  return { install, prepare, save };
}
module.exports = { omniUpscale };
