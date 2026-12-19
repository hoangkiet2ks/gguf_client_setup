const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const lifetime = 14 * 86400000;
const turnId = name => /^Chat_([a-zA-Z0-9-]{8,80})_\d+_?\.png$/i.exec(name)?.[1];
const fail = (message, status) => { throw Object.assign(Error(message), { status }); };

// The directory name is the durable deadline. A single rename moves the image
// and its retention information together, even if the server stops mid-request.
function createTrash({ root, destination, cleanup, now = Date.now }) {
  const items = new Map();
  const hidden = new Set();
  let chat;
  function index(id, filename) {
    const entry = { id, filename, expiresAt: Number(id.split('_')[0]) };
    items.set(id, entry);
    if (turnId(filename)) hidden.add(turnId(filename));
    return entry;
  }
  if (fs.existsSync(root)) {
    for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
      if (!dir.isDirectory() || !/^\d{13}_[\da-f-]{36}$/.test(dir.name)) continue;
      const files = fs.readdirSync(path.join(root, dir.name), { withFileTypes: true });
      if (files.length === 1 && files[0].isFile() && /\.(png|jpe?g|webp|bmp)$/i.test(files[0].name)) {
        index(dir.name, files[0].name);
      }
    }
  }
  const file = item => path.join(root, item.id, item.filename);
  function get(id) {
    const item = items.get(id);
    if (!item || now() >= item.expiresAt) fail('Ảnh không còn trong thùng rác.', 404);
    return item;
  }
  function forget(item) {
    items.delete(item.id);
    hidden.delete(turnId(item.filename));
    try { fs.rmdirSync(path.join(root, item.id)); } catch { /* Empty directory only. */ }
  }
  function move(filename, from) {
    if ([...items.values()].some(i => i.filename === filename || (turnId(filename) && turnId(i.filename) === turnId(filename)))) {
      fail('Đã có ảnh trùng tên trong thùng rác.', 409);
    }
    const id = (now() + lifetime) + '_' + randomUUID();
    const dir = path.join(root, id);
    fs.mkdirSync(dir, { recursive: true });
    try { fs.renameSync(from, path.join(dir, filename)); }
    catch (err) { fs.rmdirSync(dir); throw err; }
    const item = index(id, filename);
    chat?.notifyImage(turnId(filename));
    return item;
  }
  function restore(id) {
    const item = get(id);
    const dest = destination(item.filename);
    if (fs.existsSync(dest)) fail('Đã có ảnh cùng tên. Không ghi đè ảnh hiện có.', 409);
    fs.renameSync(file(item), dest);
    forget(item);
    chat?.notifyImage(turnId(item.filename));
    return item;
  }
  let sweeping = false;
  async function sweep() {
    if (sweeping) return;
    sweeping = true;
    try {
      for (const item of items.values()) {
        if (now() < item.expiresAt) continue;
        try {
          const turn = turnId(item.filename);
          if (turn) chat.purgeImage(turn);
          await cleanup(item.filename);
          fs.unlinkSync(file(item));
          forget(item);
        } catch (error) {
          console.warn('[Trash] Retry cleanup next minute', error.code || error.name);
        }
      }
    } finally { sweeping = false; }
  }
  function start(service) {
    chat = service;
    void sweep();
    const timer = setInterval(sweep, 60000);
    timer.unref();
    return () => clearInterval(timer);
  }
  return { start, sweep, move, restore, hidden: id => hidden.has(id),
    preview: id => file(get(id)),
    list: () => [...items.values()].filter(i => i.expiresAt > now()).sort((a,b) => b.expiresAt - a.expiresAt) };
}
module.exports = { createTrash };
