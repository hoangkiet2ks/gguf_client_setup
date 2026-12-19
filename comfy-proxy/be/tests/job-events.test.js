const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { WebSocketServer } = require('ws');
const { once } = require('events');
const { createJobEvents } = require('../services/jobs/job-events');
const { installSecurity, deriveMediaKey } = require('../security/security');

test('fake ComfyUI socket -> authenticated SSE, progress, no previews, reconnect', async t => {
  const upstream = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await once(upstream, 'listening');
  const hub = createJobEvents({ base: `http://127.0.0.1:${upstream.address().port}`, retryMs: 10, heartbeatMs: 1000 });
  const app = express();
  const token = 'test-job-events-token-only';
  installSecurity(app, { token, log: { warn() {} } });
  hub.install(app);
  app.get('/api/jobs/:id', (req, res) => res.json({ id: req.params.id }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { hub.close(); server.closeAllConnections(); server.close(); upstream.close(); });
  assert.equal((await fetch(`${base}/api/jobs/events`)).status, 401);
  assert.equal((await fetch(`${base}/api/jobs/events?k=${deriveMediaKey(token)}`)).status, 401);
  assert.equal((await fetch(`${base}/api/jobs/events`, { headers: { Authorization: 'Bearer wrong' } })).status, 401);
  const connection = once(upstream, 'connection');
  hub.start();
  const [ws, request] = await connection;
  assert.equal(new URL(request.url, base).searchParams.get('clientId'), hub.clientId);
  const abort = new AbortController();
  t.after(() => abort.abort());
  const response = await fetch(`${base}/api/jobs/events`, { headers: { Authorization: `Bearer ${token}` }, signal: abort.signal });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('x-accel-buffering'), 'no');
  const reader = response.body.getReader();
  let received = '';
  async function until(text) {
    const timeout = setTimeout(() => abort.abort(), 3000);
    try { while (!received.includes(text)) { const chunk = await reader.read(); if (chunk.done) throw new Error('Unexpected end'); received += new TextDecoder().decode(chunk.value); } }
    finally { clearTimeout(timeout); }
  }
  await until('"online":true');
  ws.send(Buffer.from('private-preview-image'));
  ws.send(JSON.stringify({ type: 'progress', data: { prompt_id: 'test-prompt', node: '65', value: 2, max: 4, secret: 'do-not-forward' } }));
  await until('"value":2');
  assert.ok(!received.includes('private-preview-image'));
  assert.ok(!received.includes('do-not-forward'));
  hub.publish({ type: 'job', id: 'job-test' });
  await until('job-test');
  const reconnect = once(upstream, 'connection');
  ws.terminate();
  await until('"online":false');
  const [second] = await reconnect;
  second.send(JSON.stringify({ type: 'progress', data: { prompt_id: 'test-prompt', value: 4, max: 4 } }));
  await until('"value":4');
  abort.abort();
});
