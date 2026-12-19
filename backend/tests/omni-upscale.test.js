const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const express = require('express');
const { buildWorkflow } = require('../comfy/graphs/qwen');
const { UNET } = require('../comfy/graphs/qwen21');
const { omniUpscale } = require('../modules/jobs/omni-upscale');
const { singleJob } = require('../modules/jobs/single-job');

test('Omni upscale: persisted API switch, bypass Rapid and missing nodes, one submission', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'imagegen-upscale-'));
  const file = path.join(root, 'setting.json');
  let available = true, probes = 0, sends = 0;
  const client = {
    async get(url) {
      if (url === '/queue') return { data: { queue_running: [], queue_pending: [] } };
      probes++;
      assert.equal(url, '/object_info/ImageGenCuda125');
      return { data: available ? { ImageGenCuda125: { input: { required: { image: ['IMAGE'] } } } } : {} };
    },
    async post(url, body) { sends++; return body; },
  };
  const settings = omniUpscale(file, client);
  const gate = singleJob(client, settings.prepare);
  const app = express();
  app.use(express.json());
  settings.install(app);
  const server = app.listen(0, '127.0.0.1');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });
  await new Promise(resolve => server.once('listening', resolve));
  const url = 'http://127.0.0.1:' + server.address().port + '/api/settings/omni-upscale';
  const put = enabled => fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });
  assert.deepEqual(await (await fetch(url)).json(), { enabled: true, available: true });
  const input = { imageFilename: 'test.png', seed: 42, prompt: 'test', filenamePrefix: 'app/test' };
  const body = { prompt: buildWorkflow({ ...input, unetName: UNET }), extra_data: { chatTurnId: 'fixture' } };
  const original = structuredClone(body);
  const out = await gate.post('/prompt', body);
  assert.equal(sends, 1);
  assert.deepEqual(body, original);
  assert.deepEqual(out.prompt[17], { class_type: 'ImageGenCuda125', inputs: { image: ['15', 0] } });
  assert.deepEqual(out.prompt[16].inputs.images, ['17', 0]);
  assert.equal(out.prompt[16].inputs.filename_prefix, input.filenamePrefix);
  assert.deepEqual(out.prompt[14], original.prompt[14]);
  assert.equal(out.prompt[5].inputs.resolution, 1024);
  assert.deepEqual(out.extra_data, body.extra_data);
  assert.equal((await put('false')).status, 400);
  assert.equal((await put(false)).status, 200);
  const previous = probes;
  assert.equal(await gate.post('/prompt', body), body);
  assert.equal(await omniUpscale(file, client).prepare(body), body);
  assert.equal((await put(true)).status, 200);
  const rapid = { prompt: buildWorkflow(input) };
  assert.equal(await settings.prepare(rapid), rapid);
  assert.equal(probes, previous);
  available = false;
  assert.equal(await settings.prepare(body), body);
});
