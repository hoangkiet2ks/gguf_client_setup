import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { API_BASE, getAccessToken } from '../network/api';
import { startTransfer } from './transfers.mjs';
import { queryClient } from '../network/queryClient';

const jobs = registerPlugin('FileTransfers');
const available = Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('FileTransfers') && API_BASE.startsWith('https://');
const watches = new Map();
let progressListener;
function watch(id, upload) {
  if (watches.has(id)) return watches.get(id).promise;
  const transfer = startTransfer(upload ? 'Gửi vào Pool' : 'Đang tải ảnh');
  progressListener ??= jobs.addListener('progress', event => {
    if (event.percent >= 0) watches.get(event.id)?.transfer.update(event.percent, 100);
  }).catch(() => null);
  const promise = progressListener.then(() => jobs.watch({ id })).finally(() => {
    watches.delete(id);
    transfer.finish();
    if (upload) void queryClient.invalidateQueries({ queryKey: ['batch'] });
  });
  watches.set(id, { transfer, promise });
  return promise;
}

export async function resumeTransfers(notify) {
  if (!available) return;
  const { jobs: pending } = await jobs.pending();
  for (const { id, upload } of pending) {
    if (!watches.has(id)) watch(id, upload).then(
      () => notify(upload ? 'Đã thêm ảnh vào Pool' : 'Đã tải ảnh'),
      error => notify(error.message));
  }
}

export async function backgroundDownload(url, name, bytes) {
  if (!available || !(await jobs.capabilities()).downloads) return false;
  if (new URL(url).origin !== new URL(API_BASE).origin) throw Error('Sai địa chỉ máy AI.');
  const { id } = await jobs.enqueue({ url, name, bytes, upload: false, token: new URL(url).searchParams.has('k') ? '' : getAccessToken() });
  await watch(id, false);
  return true;
}

function encodeChunk(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error);
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.readAsDataURL(blob);
  });
}

// Stage in bounded chunks. A successful enqueue hands ownership to the worker.
export async function stagePoolFile(file, uploadId) {
  if (!available) return null;
  const options = { directory: Directory.Cache, path: 'pool-' + uploadId + '.part' };
  const chunk = 384 * 1024;
  try {
    for (let i = 0; i < file.size; i += chunk) {
      const data = await encodeChunk(file.slice(i, i + chunk));
      if (i === 0) await Filesystem.writeFile({ ...options, data });
      else await Filesystem.appendFile({ ...options, data });
    }
    const { id } = await jobs.enqueue({
      url: API_BASE + '/api/batch/items', token: getAccessToken(), upload: true,
      uploadId, name: file.name, bytes: file.size,
    });
    return { completion: watch(id, true) };
  } catch (error) {
    await Filesystem.deleteFile(options).catch(() => {});
    throw error;
  }
}
