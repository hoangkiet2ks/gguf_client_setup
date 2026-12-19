const sharp = require('sharp');
const path = require('path');
const fs = require('fs/promises');
const { randomUUID } = require('crypto');

async function alphaMask(file, width, height) {
  const meta = await sharp(file).metadata();
  if (meta.width !== width || meta.height !== height) throw new Error('Vùng tô không cùng kích thước ảnh gốc. Hãy tô lại trên ảnh đang chọn.');
  return sharp(file).ensureAlpha().extractChannel(3).threshold(8).raw().toBuffer();
}

function bounds(data, width, height) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (!data[y * width + x]) continue;
    left = Math.min(left, x); right = Math.max(right, x);
    top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < 0) throw new Error('Vùng cần sửa đang trống hoặc bị vùng bảo vệ che hết.');
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}

async function cropFaceReference(referencePath, inputDir, detectFaces) {
  const normalizedPath = path.join(inputDir, `face_preview_${randomUUID()}.png`);
  try {
    await sharp(referencePath).rotate().removeAlpha().png().toFile(normalizedPath);
    const faces = await detectFaces(normalizedPath);
    if (faces.length !== 1) throw new Error('Ảnh tham chiếu cần đúng một khuôn mặt rõ nét. Hãy cắt ảnh chỉ còn mặt rồi thử lại.');
    const meta = await sharp(normalizedPath).metadata();
    const face = faces[0];
    const left = Math.max(0, Math.floor(face.x1)), top = Math.max(0, Math.floor(face.y1));
    const right = Math.min(meta.width, Math.ceil(face.x2)), bottom = Math.min(meta.height, Math.ceil(face.y2));
    if (right - left < 24 || bottom - top < 24) throw new Error('Khuôn mặt tham chiếu quá nhỏ. Hãy chọn ảnh rõ mặt hơn.');
    return await sharp(normalizedPath).extract({ left, top, width: right - left, height: bottom - top }).png().toBuffer();
  } finally { await fs.unlink(normalizedPath).catch(() => {}); }
}

function validatePlacement(value) {
  if (!value || !['x', 'y', 'width', 'height', 'angle'].every(key => Number.isFinite(value[key]))) throw new Error('Cần căn vị trí mặt mẫu trước khi tạo ảnh.');
  if (value.x < 0 || value.x > 1 || value.y < 0 || value.y > 1 || value.width < 0.01 || value.width > 1 || value.height < 0.01 || value.height > 1 || Math.abs(value.angle) > 90) throw new Error('Vị trí hoặc kích thước mặt mẫu không hợp lệ.');
  return value;
}

async function placeFace(rgb, localMask, crop, width, height, reference, placement) {
  const p = validatePlacement(placement);
  const { data, info } = await sharp(reference).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const cos = Math.cos(p.angle * Math.PI / 180), sin = Math.sin(p.angle * Math.PI / 180);
  let covered = 0;
  for (let y = 0; y < crop.height; y++) for (let x = 0; x < crop.width; x++) {
    const i = y * crop.width + x;
    if (!localMask[i]) continue;
    const dx = x + crop.left + 0.5 - p.x * width, dy = y + crop.top + 0.5 - p.y * height;
    const u = (dx * cos + dy * sin) / (p.width * width) + 0.5;
    const v = (-dx * sin + dy * cos) / (p.height * height) + 0.5;
    const radius = Math.hypot((u - 0.5) * 2, (v - 0.5) * 2);
    if (radius >= 1) continue;
    const alpha = Math.min(1, (1 - radius) / 0.06);
    const fx = Math.max(0, Math.min(info.width - 1, u * info.width - 0.5));
    const fy = Math.max(0, Math.min(info.height - 1, v * info.height - 0.5));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(info.width - 1, x0 + 1), y1 = Math.min(info.height - 1, y0 + 1);
    for (let c = 0; c < 3; c++) {
      const a = data[(y0 * info.width + x0) * 3 + c] * (1 - (fx - x0)) + data[(y0 * info.width + x1) * 3 + c] * (fx - x0);
      const b = data[(y1 * info.width + x0) * 3 + c] * (1 - (fx - x0)) + data[(y1 * info.width + x1) * 3 + c] * (fx - x0);
      rgb[i * 3 + c] = Math.round((a * (1 - (fy - y0)) + b * (fy - y0)) * alpha + rgb[i * 3 + c] * (1 - alpha));
    }
    covered++;
  }
  if (!covered) throw new Error('Mặt mẫu chưa nằm trong vùng tô cần sửa. Hãy căn lại vị trí hoặc vùng tô.');
}

async function prepareFaceUncover({ sourcePath, maskPath, protectionPath, referencePath, facePlacement, autoFaceBox, growMask, inputDir, detectFaces }) {
  const source = await sharp(sourcePath).rotate().removeAlpha().png().toBuffer();
  const { width, height } = await sharp(source).metadata();
  const raw = { raw: { width, height, channels: 1 } };
  const painted = await alphaMask(maskPath, width, height);
  if (autoFaceBox) {
    const { x1, y1, x2, y2 } = autoFaceBox;
    const cx = (x1+x2)/2, cy = (y1+y2)/2, rx = (x2-x1)/2, ry = (y2-y1)/2;
    for (let y=Math.max(0,Math.floor(y1)); y<Math.min(height,Math.ceil(y2)); y++)
      for (let x=Math.max(0,Math.floor(x1)); x<Math.min(width,Math.ceil(x2)); x++)
        if (((x-cx)/rx)**2+((y-cy)/ry)**2 <= 1) painted[y*width+x]=255;
    if (referencePath) facePlacement = {x:cx/width,y:cy/height,width:rx*2/width,height:ry*2/height,angle:0};
  }
  let effective = growMask > 0
    ? await sharp(painted, raw).dilate(Math.min(32, growMask)).toColourspace('b-w').raw().toBuffer()
    : Buffer.from(painted);
  const protectedPixels = protectionPath ? await alphaMask(protectionPath, width, height) : Buffer.alloc(width * height);
  for (let i = 0; i < effective.length; i++) if (protectedPixels[i]) effective[i] = 0;
  const box = bounds(effective, width, height);
  // Work on the local face/hand area, not a downscaled full-body photograph.
  const side = Math.min(Math.max(512, Math.ceil(Math.max(box.width, box.height) * 2)), Math.max(width, height));
  const cropWidth = Math.min(width, side), cropHeight = Math.min(height, side);
  const crop = {
    left: Math.max(0, Math.min(width - cropWidth, Math.round(box.left + box.width / 2 - cropWidth / 2))),
    top: Math.max(0, Math.min(height - cropHeight, Math.round(box.top + box.height / 2 - cropHeight / 2))),
    width: cropWidth, height: cropHeight,
  };
  const prefix = `uncover_${randomUUID()}`;
  const imageFilename = `${prefix}_source.png`, maskFilename = `${prefix}_mask.png`;
  const localMask = await sharp(effective, raw).extract(crop).toColourspace('b-w').raw().toBuffer();
  const localRgb = await sharp(source).extract(crop).removeAlpha().raw().toBuffer();
  // Remove the phone/old face from both visual conditioning and latent input.
  // Keep protected fingers and every unpainted pixel as source context.
  for (let i = 0; i < localMask.length; i++) {
    if (localMask[i]) localRgb.fill(128, i * 3, i * 3 + 3);
  }
  let faceReferenceFilename;
  if (referencePath) {
    const reference = await cropFaceReference(referencePath, inputDir, detectFaces);
    if (facePlacement) await placeFace(localRgb, localMask, crop, width, height, reference, facePlacement);
    faceReferenceFilename = `${prefix}_face.png`;
    await sharp(reference).resize({ height: 512 }).png().toFile(path.join(inputDir, faceReferenceFilename));
  }
  await sharp(localRgb, { raw: { width: crop.width, height: crop.height, channels: 3 } })
    .png().toFile(path.join(inputDir, imageFilename));
  await sharp({ create: { width: crop.width, height: crop.height, channels: 3, background: 'white' } })
    .joinChannel(localMask, { raw: { width: crop.width, height: crop.height, channels: 1 } })
    .png().toFile(path.join(inputDir, maskFilename));

  return { source, width, height, effective, crop, imageFilename, maskFilename, faceReferenceFilename, seededFace: Boolean(facePlacement) };
}

async function compositeFaceUncover(images, prepared) {
  const { source, width, height, effective, crop } = prepared;
  // Feather inward only. Protected/outside pixels remain exactly original,
  // while the interior is fully generated rather than mixed with the old phone/face.
  const softened = await sharp(effective, { raw: { width, height, channels: 1 } }).blur(0.8).toColourspace('b-w').raw().toBuffer();
  for (let i = 0; i < softened.length; i++) softened[i] = effective[i] ? softened[i] : 0;
  const localAlpha = await sharp(softened, { raw: { width, height, channels: 1 } }).extract(crop).toColourspace('b-w').raw().toBuffer();
  return Promise.all(images.map(async image => {
    const rgb = await sharp(image.path).resize(crop.width, crop.height).removeAlpha().png().toBuffer();
    const foreground = await sharp(rgb)
      .joinChannel(localAlpha, { raw: { width: crop.width, height: crop.height, channels: 1 } }).png().toBuffer();
    const filename = image.filename.replace(/\.png$/i, '_final.png');
    const outputPath = path.join(path.dirname(image.path), filename);
    if (outputPath === image.path) throw new Error('Unexpected face output format');
    await sharp(source).composite([{ input: foreground, left: crop.left, top: crop.top }]).png().toFile(outputPath);
    await fs.unlink(image.path).catch(() => {});
    return { ...image, filename, path: outputPath };
  }));
}

module.exports = { prepareFaceUncover, compositeFaceUncover, cropFaceReference, validatePlacement };
