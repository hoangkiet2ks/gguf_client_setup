import { Filesystem, Directory } from '@capacitor/filesystem';
import { backgroundDownload } from './backgroundTransfers';
import { startTransfer } from './transfers.mjs';

export async function downloadAndroid(url, filename, bytes) {
  if (!filename || /[\\/]/.test(filename)) throw Error('Tên ảnh không hợp lệ.');
  if (await backgroundDownload(url, filename, bytes)) return 'Download/AI Photo Editor';
  const to = 'AI Photo Editor/' + filename;
  const temp = { directory: Directory.Documents, path: to + '.' + Date.now() + '.part' };
  const transfer = startTransfer('Đang tải ảnh');
  let listener;
  try {
    listener = await Filesystem.addListener('progress', event => {
      if (event.url === url) transfer.update(event.bytes, bytes || event.contentLength);
    }).catch(() => null);
    await Filesystem.mkdir({ directory: temp.directory, path: 'AI Photo Editor', recursive: true }).catch(() => {});
    await Filesystem.downloadFile({ ...temp, url, progress: true, recursive: true, readTimeout: 60000, disableRedirects: true });
    const size = (await Filesystem.stat(temp)).size;
    if (!size || (bytes != null && size !== bytes)) throw Error('Tệp không đầy đủ. Vui lòng tải lại.');
    await Filesystem.rename({ directory: temp.directory, from: temp.path, to });
    return 'Documents/AI Photo Editor';
  } catch (err) {
    await Filesystem.deleteFile(temp).catch(() => {});
    throw err;
  } finally {
    transfer.finish();
    await listener?.remove().catch(() => {});
  }
}
