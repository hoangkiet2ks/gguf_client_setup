import { placement } from './cropGeometry.mjs';

export async function decodeImage(file) {
  if (!file || !/^image\/(png|jpeg|webp|bmp)$/.test(file.type)) throw new Error('Chọn ảnh PNG, JPG, WebP hoặc BMP.');
  if (file.size > 50 * 1024 * 1024) throw new Error('Ảnh vượt quá 50 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image(); image.src = url;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 24000000 || Math.max(image.naturalWidth, image.naturalHeight) > 8192) throw new Error('Ảnh quá lớn cho Studio trên điện thoại (tối đa 24 MP, cạnh tối đa 8192 px).');
    if (Math.min(image.naturalWidth, image.naturalHeight) < 16) throw new Error('Ảnh quá nhỏ để cắt đôi.');
    return image;
  } finally { URL.revokeObjectURL(url); }
}
export function drawReplacement(ctx, image, crop, fit) {
  const box = placement(image.naturalWidth, image.naturalHeight, crop, fit);
  ctx.save(); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.beginPath(); ctx.rect(crop.x, crop.y, crop.width, crop.height); ctx.clip();
  ctx.drawImage(image, box.x, box.y, box.width, box.height); ctx.restore();
}
async function canvasBlob(width, height, draw) {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Thiết bị không đủ bộ nhớ để xử lý ảnh.');
    draw(ctx);
    return await new Promise((resolve, reject) => canvas.toBlob(result => result ? resolve(result) : reject(new Error('Không tạo được ảnh PNG.')), 'image/png'));
  } finally { canvas.width = 0; canvas.height = 0; }
}
// Phần cắt: đúng từng pixel của ảnh gốc trong vùng rect.
export function cropBlob(original, rect) {
  return canvasBlob(rect.width, rect.height, ctx => ctx.drawImage(original, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height));
}
// Ảnh ghép: ảnh gốc giữ nguyên, chỉ thay các vùng có ảnh đã sửa.
export function composeBlob(original, replacements) {
  return canvasBlob(original.naturalWidth, original.naturalHeight, ctx => {
    ctx.drawImage(original, 0, 0);
    for (const { image, rect, fit } of replacements) drawReplacement(ctx, image, rect, fit);
  });
}
