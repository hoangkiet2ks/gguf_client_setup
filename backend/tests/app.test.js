const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createApp } = require('../app');

test('ImageGen mounts feature routes behind auth without starting AI workers', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'imagegen-app-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const dir of ['ComfyUI/input', 'ComfyUI/output/app', 'frontend/dist']) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
  fs.writeFileSync(path.join(root, 'frontend/dist/index.html'), 'ImageGen');
  const token = randomUUID();
  const { app } = createApp({ projectRoot: root, env: { COMFYUI_PORT: '1' }, token });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const url = 'http://127.0.0.1:' + server.address().port;
  const headers = { Authorization: 'Bearer ' + token };
  assert.equal(await (await fetch(url + '/')).text(), 'ImageGen');
  assert.equal((await fetch(url + '/health')).status, 200);
  for (const route of ['gallery', 'chats', 'batch', 'models', 'prompt-intents']) {
    const endpoint = url + '/api/' + route;
    assert.equal((await fetch(endpoint)).status, 401, route);
    const response = await fetch(endpoint, { headers });
    assert.equal(response.status, 200, route);
    await response.json();
  }
  for (const route of ['edit', 'inpaint', 'upload']) {
    const response = await fetch(url + '/api/' + route, {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(response.status, 400, route);
  }
});
