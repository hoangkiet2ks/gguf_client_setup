export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export function boundCrop(rect, width, height) {
  const x = clamp(Math.round(rect.x), 0, width - 1);
  const y = clamp(Math.round(rect.y), 0, height - 1);
  return { x, y, width: clamp(Math.round(rect.width), 1, width - x), height: clamp(Math.round(rect.height), 1, height - y) };
}
export function presetCrop(preset, width, height) {
  const midX = Math.floor(width / 2), midY = Math.floor(height / 2);
  const rectangles = {
    full: { x: 0, y: 0, width, height },
    top: { x: 0, y: 0, width, height: midY },
    bottom: { x: 0, y: midY, width, height: height - midY },
    left: { x: 0, y: 0, width: midX, height },
    right: { x: midX, y: 0, width: width - midX, height },
  };
  return boundCrop(rectangles[preset] || rectangles.full, width, height);
}
export function dragCrop(rect, handle, dx, dy, width, height) {
  if (handle === 'move') return { ...rect, x: clamp(Math.round(rect.x + dx), 0, width - rect.width), y: clamp(Math.round(rect.y + dy), 0, height - rect.height) };
  let left = rect.x, right = rect.x + rect.width, top = rect.y, bottom = rect.y + rect.height;
  if (handle.includes('w')) left = clamp(Math.round(left + dx), 0, right - 1);
  if (handle.includes('e')) right = clamp(Math.round(right + dx), left + 1, width);
  if (handle.includes('n')) top = clamp(Math.round(top + dy), 0, bottom - 1);
  if (handle.includes('s')) bottom = clamp(Math.round(bottom + dy), top + 1, height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}
export function placement(sourceWidth, sourceHeight, crop, fit) {
  // contain: giữ toàn ảnh trong vùng; cover: phủ kín vùng; none: giữ đúng kích thước pixel, căn giữa.
  const scale = fit === 'none' ? 1 : (fit === 'cover' ? Math.max : Math.min)(crop.width / sourceWidth, crop.height / sourceHeight);
  const width = sourceWidth * scale, height = sourceHeight * scale;
  return { x: crop.x + (crop.width - width) / 2, y: crop.y + (crop.height - height) / 2, width, height };
}
// Tên file xuất: phần cắt chứa vị trí để ghép lại dễ; ảnh ghép chứa thời gian để không ghi đè.
export function exportName(kind, sourceName, crop, date = new Date()) {
  const base = String(sourceName || 'anh').replace(/\.[^.]+$/, '').replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 60) || 'anh';
  if (kind === 'crop') return `crop_${base}_${crop.x}_${crop.y}_${crop.width}x${crop.height}.png`;
  const pad = value => String(value).padStart(2, '0');
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  return `ghep_${base}_${stamp}.png`;
}
export function sameRatio(width, height, crop) {
  return Math.abs(width * crop.height - height * crop.width) <= Math.max(width, height);
}

// Cắt đôi ảnh W×H: 'tb' = nửa trên + nửa dưới, 'lr' = nửa trái + nửa phải. Số nguyên, phủ kín, không chồng nhau.
export const SPLIT_PARTS = { tb: ['top', 'bottom'], lr: ['left', 'right'] };
export const PART_LABELS = { top: 'Nửa trên', bottom: 'Nửa dưới', left: 'Nửa trái', right: 'Nửa phải' };
export const MIN_PART = 8;
// Vị trí đường cắt (px theo ảnh gốc), mặc định giữa ảnh, luôn là số nguyên và chừa mỗi phần tối thiểu 8 px.
export function splitPosition(mode, width, height, position) {
  const size = mode === 'lr' ? width : height;
  const value = Number.isFinite(position) ? Math.round(position) : Math.floor(size / 2);
  return clamp(value, MIN_PART, size - MIN_PART);
}
export function splitRects(mode, width, height, position) {
  const at = splitPosition(mode, width, height, position);
  if (mode === 'lr') return { left: { x: 0, y: 0, width: at, height }, right: { x: at, y: 0, width: width - at, height } };
  return { top: { x: 0, y: 0, width, height: at }, bottom: { x: 0, y: at, width, height: height - at } };
}
