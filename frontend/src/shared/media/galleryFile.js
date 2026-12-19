import { API_BASE } from '../network/api';

const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', bmp: 'image/bmp' };

export async function galleryFile(name) {
  const response = await fetch(`${API_BASE}/api/gallery/${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error('Không tải được ảnh từ kho.');
  const blob = await response.blob();
  const type = /^image\//.test(blob.type) ? blob.type : TYPES[name.split('.').pop().toLowerCase()] || '';
  return Object.assign(new File([blob], name, { type }), { galleryName: name });
}
