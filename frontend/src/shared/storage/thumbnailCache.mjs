// Only compressed thumbnail blobs live in memory. Object URLs belong to mounted tiles.
export function thumbnailCache(maxBytes, maxEntries) {
  const entries = new Map();
  let bytes = 0;
  function remove(key) {
    const item = entries.get(key);
    if (item) { bytes -= item.size; entries.delete(key); }
  }
  return {
    get(key) {
      const item = entries.get(key);
      if (item) { entries.delete(key); entries.set(key, item); }
      return item;
    },
    put(key, blob) {
      remove(key);
      if (!blob.size || blob.size > maxBytes) return;
      entries.set(key, blob);
      bytes += blob.size;
      while (bytes > maxBytes || entries.size > maxEntries) remove(entries.keys().next().value);
    },
    clear() { entries.clear(); bytes = 0; },
    remove,
  };
}

const cache = thumbnailCache(12 * 1024 * 1024, 240);
const pending = new Map();
let running = 0;
function pump() {
  for (const job of pending.values()) {
    if (running >= 3) break;
    if (job.started) continue;
    job.started = true;
    job.timeout = setTimeout(() => job.controller.abort(), 20000);
    running++;
    void load(job);
  }
}

async function load(job) {
  try {
    const response = await fetch(job.src, { cache: 'no-store', signal: job.controller.signal });
    if (!response.ok) return;
    const blob = await response.blob();
    if (pending.get(job.key) !== job || !blob.type.startsWith('image/')) return;
    cache.put(job.key, blob);
    for (const callback of job.listeners) callback(blob);
  } catch { /* A tile can be requested again on re-entry. */ }
  finally {
    clearTimeout(job.timeout);
    if (pending.get(job.key) === job) pending.delete(job.key);
    running--;
    pump();
  }
}

export function forgetThumbnail(src, version) {
  const key = JSON.stringify([src, version]);
  cache.remove(key);
  pending.get(key)?.controller.abort();
  pending.delete(key);
}

export function clearThumbnails() {
  for (const job of pending.values()) {
    clearTimeout(job.timeout);
    job.controller.abort();
  }
  pending.clear();
  cache.clear();
}

export function requestThumbnail(src, version, callback) {
  const key = JSON.stringify([src, version]);
  const blob = cache.get(key);
  if (blob) { callback(blob); return () => {}; }
  let job = pending.get(key);
  if (!job) {
    job = { key, src, listeners: new Set(), controller: new AbortController() };
    pending.set(key, job);
  }
  job.listeners.add(callback);
  pump();
  return () => {
    job.listeners.delete(callback);
    if (!job.listeners.size && pending.get(key) === job) {
      pending.delete(key);
      job.controller.abort();
    }
  };
}
