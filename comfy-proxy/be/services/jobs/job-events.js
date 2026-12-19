const { randomUUID } = require('crypto');
const WebSocket = require('ws');

// One upstream socket, shared by all authenticated app subscribers. No image previews.
function createJobEvents({ base, Socket = WebSocket, retryMs = 3000, heartbeatMs = 20000 }) {
  const clientId = randomUUID();
  const clients = new Set();
  const progress = new Map();
  let socket, retry, watchdog, stopped = false, online = false, alive = true;
  const send = (res, event) => {
    if (res.destroyed || res.writableEnded) { clients.delete(res); return; }
    // Drop a stalled subscriber instead of buffering unbounded data in PC RAM.
    if (!res.write(`data: ${JSON.stringify(event)}\n\n`)) res.destroy();
  };
  const publish = event => { for (const res of clients) send(res, event); };
  const status = value => { online = value; publish({ type: 'connection', online }); };
  function connect() {
    if (stopped) return;
    const url = new URL('/ws', base);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('clientId', clientId);
    socket = new Socket(url, { handshakeTimeout: 8000, maxPayload: 1024 * 1024 });
    socket.on('open', () => {
      alive = true;
      status(true);
      watchdog = setInterval(() => {
        if (!alive) return socket.terminate();
        alive = false;
        socket.ping();
      }, heartbeatMs);
      watchdog.unref?.();
    });
    socket.on('pong', () => { alive = true; });
    socket.on('message', (raw, binary) => {
      if (binary) return; // Never forward preview/image payloads.
      let message;
      try { message = JSON.parse(String(raw)); } catch { return; }
      const { type, data = {} } = message;
      if (typeof data.prompt_id !== 'string') return;
      const promptId = data.prompt_id;
      if (type === 'progress' && Number.isFinite(data.value) && Number.isFinite(data.max) && data.max > 0) {
        const event = { type: 'progress', promptId, node: String(data.node || ''), value: Math.max(0, Math.min(data.value, data.max)), max: data.max };
        progress.delete(promptId);
        progress.set(promptId, event);
        if (progress.size > 100) progress.delete(progress.keys().next().value);
        publish(event);
      } else if (['execution_start', 'executing', 'execution_success', 'execution_error', 'execution_interrupted'].includes(type)) {
        progress.delete(promptId);
        publish({ type: 'execution', promptId, phase: type, node: data.node == null ? null : String(data.node) });
      }
    });
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      clearInterval(watchdog);
      progress.clear();
      status(false);
      if (!stopped) { retry = setTimeout(connect, retryMs); retry.unref?.(); }
    });
  }
  function install(app) {
    // Must be installed AFTER installSecurity and BEFORE /api/jobs/:jobId.
    app.get('/api/jobs/events', (req, res) => {
      if (clients.size >= 20) return res.status(503).json({ error: 'Quá nhiều kết nối tiến độ.' });
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
      res.flushHeaders();
      clients.add(res);
      send(res, { type: 'connection', online });
      if (online) for (const event of progress.values()) send(res, event);
      const timer = setInterval(() => { if (!res.write(':ping\n\n')) res.destroy(); }, heartbeatMs);
      timer.unref?.();
      res.on('close', () => { clearInterval(timer); clients.delete(res); });
    });
  }
  return { clientId, install, publish, start: connect, close() {
    stopped = true;
    clearTimeout(retry); clearInterval(watchdog);
    socket?.terminate();
    for (const res of clients) res.end();
    clients.clear();
  } };
}
module.exports = { createJobEvents };
