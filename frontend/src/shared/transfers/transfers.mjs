const active = new Map();
const listeners = new Set();
export const currentTransfer = () => active.values().next().value ?? null;
export function subscribeTransfer(callback) {
  listeners.add(callback);
  return () => listeners.delete(callback);
}
function notify() { listeners.forEach(fn => fn()); }

export function startTransfer(label) {
  const id = Symbol();
  active.set(id, { label, percent: null });
  notify();
  return {
    update(bytes, total) {
      if (!active.has(id) || !(total > 0) || !Number.isFinite(bytes)) return;
      const percent = Math.max(0, Math.min(100, Math.floor(100 * bytes / total)));
      if (percent === active.get(id).percent) return;
      active.set(id, { label, percent });
      notify();
    },
    finish() { if (active.delete(id)) notify(); },
  };
}

export function hasFile(body) {
  return body instanceof FormData && Array.from(body.values()).some(value => value instanceof Blob);
}

// Only multipart file submissions use XHR. Never replay a failed POST.
export async function uploadForm(url, { method, headers, body, signal }) {
  if (signal?.aborted) throw signal.reason;
  const transfer = startTransfer('Đang gửi ảnh');
  const xhr = new XMLHttpRequest();
  const abort = () => xhr.abort();
  try {
    return await new Promise((resolve, reject) => {
      xhr.upload.onprogress = e => transfer.update(e.loaded, e.total);
      xhr.open(method, url);
      new Headers(headers).forEach((v,k) => xhr.setRequestHeader(k,v));
      xhr.onerror = () => reject(new TypeError('Mất kết nối khi gửi ảnh.'));
      xhr.onabort = () => reject(signal?.reason ?? new DOMException('Đã hủy', 'AbortError'));
      xhr.onload = () => {
        if (!xhr.status) return reject(new TypeError('Không nhận được phản hồi.'));
        const responseHeaders = new Headers();
        for (const line of xhr.getAllResponseHeaders().split(/\r?\n/)) {
          const i = line.indexOf(':');
          if (i > 0) responseHeaders.append(line.slice(0,i), line.slice(i+1).trim());
        }
        resolve(new Response([204,205,304].includes(xhr.status) ? null : xhr.responseText,
          { status: xhr.status, headers: responseHeaders }));
      };
      signal?.addEventListener('abort', abort, { once: true });
      xhr.send(body);
    });
  } finally {
    signal?.removeEventListener('abort', abort);
    transfer.finish();
  }
}

export async function readDownload(response) {
  if (!response.body?.getReader) return response.blob();
  const reader = response.body.getReader();
  const total = Number(response.headers.get('content-length'));
  const transfer = startTransfer('Đang tải ảnh');
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
      transfer.update(size, total);
    }
    if (!size || (total > 0 && size !== total && !response.headers.has('content-encoding')))
      throw Error('Tệp không đầy đủ. Vui lòng tải lại.');
    return new Blob(chunks, { type: response.headers.get('content-type') || '' });
  } finally {
    reader.releaseLock();
    transfer.finish();
  }
}

export function batchInterval(data) {
  if (!data || data.items.some(i => i.status === 'active' || (data.enabled && i.status === 'waiting'))) return 2500;
  return 15000;
}
