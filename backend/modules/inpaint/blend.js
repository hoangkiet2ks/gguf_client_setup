const path = require('node:path');
const fs = require('node:fs');
const sharp = require('sharp');

function createBlender({
  detectFaces,
}) {
  // ComfyUI's ImageCompositeMasked has a hard mask edge. Blend only a narrow
  // alpha transition after generation so the edited area joins the untouched
  // source without altering pixels away from the mask.
  async function buildEffectiveMask(maskPath, width, height, grow) {
    const { data, info } = await sharp(maskPath).ensureAlpha().extractChannel('alpha')
      .resize(width, height, { fit: 'fill', kernel: 'nearest' }).raw().toBuffer({ resolveWithObject: true });
    let current = Buffer.from(data);
    // Same 8-neighbour growth model as GrowMask, kept at output resolution.
    for (let step = 0; step < Math.max(0, grow || 0); step++) {
      const next = Buffer.alloc(current.length);
      for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
        let value = 0;
        for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
          const px = x + ox, py = y + oy;
          if (px >= 0 && py >= 0 && px < info.width && py < info.height) value = Math.max(value, current[py * info.width + px]);
        }
        next[y * info.width + x] = value;
      }
      current = next;
    }
    return { data: current, width: info.width, height: info.height };
  }

  function correctBoundaryExposure(generated, original, alpha) {
    let count = 0, dr = 0, dg = 0, db = 0;
    for (let i = 0, p = 0; i < alpha.length; i++, p += 3) {
      const a = alpha[i] / 255;
      const difference = Math.abs(original[p] - generated[p]) + Math.abs(original[p + 1] - generated[p + 1]) + Math.abs(original[p + 2] - generated[p + 2]);
      if (a > 0.12 && a < 0.88 && difference < 75) { dr += original[p] - generated[p]; dg += original[p + 1] - generated[p + 1]; db += original[p + 2] - generated[p + 2]; count++; }
    }
    if (!count) return generated;
    const delta = [dr / count, dg / count, db / count].map(value => Math.max(-12, Math.min(12, value)));
    const corrected = Buffer.from(generated);
    for (let i = 0, p = 0; i < alpha.length; i++, p += 3) {
      const edge = Math.max(0, 1 - Math.abs(alpha[i] / 255 * 2 - 1));
      if (!edge) continue;
      corrected[p] = Math.max(0, Math.min(255, corrected[p] + delta[0] * edge));
      corrected[p + 1] = Math.max(0, Math.min(255, corrected[p + 1] + delta[1] * edge));
      corrected[p + 2] = Math.max(0, Math.min(255, corrected[p + 2] + delta[2] * edge));
    }
    return corrected;
  }

  function clampByte(value) {
    return Math.max(0, Math.min(255, Math.round(value)));
  }

  function toYCbCr(r, g, b) {
    return {
      y: 0.299 * r + 0.587 * g + 0.114 * b,
      cb: 128 - 0.168736 * r - 0.331264 * g + 0.5 * b,
      cr: 128 + 0.5 * r - 0.418688 * g - 0.081312 * b
    };
  }

  function fromYCbCr(y, cb, cr) {
    return {
      r: clampByte(y + 1.402 * (cr - 128)),
      g: clampByte(y - 0.344136 * (cb - 128) - 0.714136 * (cr - 128)),
      b: clampByte(y + 1.772 * (cb - 128))
    };
  }

  // Conservative, RGB-only skin estimate. It deliberately rejects saturated
  // pink/red fabric so the optional correction does not recolour clothing.
  function skinConfidence(r, g, b) {
    if (r < 55 || g < 35 || b < 20 || r < g * 0.9 || r < b * 1.05 || g < b * 0.68) return 0;
    if (r - g > 100 || g - b > 85) return 0;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min < 12) return 0;
    const { cb, cr } = toYCbCr(r, g, b);
    if (cb < 78 || cb > 142 || cr < 133 || cr > 188 || cr - cb < 10) return 0;
    return Math.min(1, (max - min) / 38);
  }

  function collectSkinStats(pixels, width, height, alpha, bounds, alphaCheck) {
    const left = Math.max(0, Math.floor(bounds.left));
    const top = Math.max(0, Math.floor(bounds.top));
    const right = Math.min(width, Math.ceil(bounds.right));
    const bottom = Math.min(height, Math.ceil(bounds.bottom));
    let weight = 0, y = 0, cb = 0, cr = 0;
    for (let row = top; row < bottom; row += 2) for (let col = left; col < right; col += 2) {
      const index = row * width + col;
      if (alphaCheck && !alphaCheck(alpha[index])) continue;
      const pixel = index * 3;
      const confidence = skinConfidence(pixels[pixel], pixels[pixel + 1], pixels[pixel + 2]);
      if (!confidence) continue;
      const color = toYCbCr(pixels[pixel], pixels[pixel + 1], pixels[pixel + 2]);
      weight += confidence;
      y += color.y * confidence;
      cb += color.cb * confidence;
      cr += color.cr * confidence;
    }
    return weight >= 35 ? { weight, y: y / weight, cb: cb / weight, cr: cr / weight } : null;
  }

  function matchGeneratedSkinTone(generated, width, height, alpha, face, sourceWidth, sourceHeight, sourcePixels) {
    if (!face) return generated;
    const scaleX = width / sourceWidth;
    const scaleY = height / sourceHeight;
    const referenceBounds = {
      left: face.x1 * scaleX,
      top: face.y1 * scaleY,
      right: face.x2 * scaleX,
      bottom: face.y2 * scaleY
    };
    // The face must remain outside the paint mask to be a trustworthy reference.
    const reference = collectSkinStats(sourcePixels, width, height, alpha, referenceBounds, value => value < 28);
    if (!reference) return generated;
    const target = collectSkinStats(generated, width, height, alpha, { left: 0, top: 0, right: width, bottom: height }, value => value > 180);
    if (!target) return generated;

    // Preserve texture and local light/shadow: only apply a bounded global
    // YCbCr offset to confidently detected generated-skin pixels.
    const deltaY = Math.max(-10, Math.min(10, reference.y - target.y)) * 0.42;
    const deltaCb = Math.max(-14, Math.min(14, reference.cb - target.cb)) * 0.68;
    const deltaCr = Math.max(-14, Math.min(14, reference.cr - target.cr)) * 0.68;
    const corrected = Buffer.from(generated);
    for (let index = 0, pixel = 0; index < alpha.length; index++, pixel += 3) {
      const maskStrength = Math.max(0, (alpha[index] - 160) / 95);
      if (!maskStrength) continue;
      const confidence = skinConfidence(generated[pixel], generated[pixel + 1], generated[pixel + 2]);
      if (!confidence) continue;
      const influence = maskStrength * confidence;
      const color = toYCbCr(generated[pixel], generated[pixel + 1], generated[pixel + 2]);
      const output = fromYCbCr(color.y + deltaY * influence, color.cb + deltaCb * influence, color.cr + deltaCr * influence);
      corrected[pixel] = output.r;
      corrected[pixel + 1] = output.g;
      corrected[pixel + 2] = output.b;
    }
    return corrected;
  }

  async function softenInpaintSeams(images, sourcePath, maskPath, growMask, { skinToneMatch = false } = {}) {
    const source = await sharp(sourcePath).rotate().metadata();
    if (!source.width || !source.height) return images;
    let referenceFace = null;
    if (skinToneMatch) {
      try {
        const faces = await detectFaces(sourcePath);
        referenceFace = faces.sort((a, b) => ((b.x2 - b.x1) * (b.y2 - b.y1)) - ((a.x2 - a.x1) * (a.y2 - a.y1)))[0] || null;
      } catch (error) {
        console.warn('[PROXY] Skin-tone match skipped: face reference unavailable.', error.message);
      }
    }
    return Promise.all(images.map(async (image) => {
      const generated = await sharp(image.path).metadata();
      if (!generated.width || !generated.height) return image;
      const effective = await buildEffectiveMask(maskPath, generated.width, generated.height, growMask);
      const rawMask = { raw: { width: effective.width, height: effective.height, channels: 1 } };
      const { data: fineAlphaRaw } = await sharp(effective.data, rawMask).blur(2.5).raw().toBuffer({ resolveWithObject: true });
      const fineAlpha = await sharp(fineAlphaRaw, rawMask).png().toBuffer();
      const wideAlpha = await sharp(effective.data, rawMask).blur(7).png().toBuffer();
      const filename = image.filename.replace(/(\.[^.]+)$/, '_blended$1');
      const outputPath = path.join(path.dirname(image.path), filename);
      const base = await sharp(sourcePath).rotate().resize(generated.width, generated.height, { fit: 'fill', kernel: 'lanczos3' }).png().toBuffer();
      const { data: baseRaw } = await sharp(base).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const { data: generatedRaw } = await sharp(image.path).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const correctedRaw = correctBoundaryExposure(generatedRaw, baseRaw, fineAlphaRaw);
      const skinMatchedRaw = skinToneMatch
        ? matchGeneratedSkinTone(correctedRaw, generated.width, generated.height, effective.data, referenceFace, source.width, source.height, baseRaw)
        : correctedRaw;
      const correctedPixels = await sharp(skinMatchedRaw, { raw: { width: generated.width, height: generated.height, channels: 3 } }).png().toBuffer();
      const fineForeground = await sharp(correctedPixels).joinChannel(fineAlpha).png().toBuffer();
      const wideForeground = await sharp(correctedPixels).joinChannel(wideAlpha).png().toBuffer();
      // Wide low-frequency blend removes colour/lighting jumps; the fine blend
      // restores edge texture, producing a two-band transition rather than one blur.
      const lowBand = await sharp(base).composite([{ input: wideForeground }]).png().toBuffer();
      const blendedModelSize = await sharp(lowBand).composite([{ input: fineForeground }]).png().toBuffer();

      // Preserve the user's original resolution outside the edited area. Qwen
      // still works at 896px, but only its edited result is upscaled for the
      // final composite; untouched pixels never go through the downscale path.
      const nativeBase = await sharp(sourcePath).rotate().png().toBuffer();
      const nativeMeta = await sharp(nativeBase).metadata();
      const scale = nativeMeta.width / generated.width;
      const nativeMask = await buildEffectiveMask(maskPath, nativeMeta.width, nativeMeta.height, Math.round((growMask || 0) * scale));
      const nativeMaskRaw = { raw: { width: nativeMask.width, height: nativeMask.height, channels: 1 } };
      const nativeAlpha = await sharp(nativeMask.data, nativeMaskRaw).blur(Math.max(2.5, 2.5 * scale)).png().toBuffer();
      const upscaledEdited = await sharp(blendedModelSize).resize(nativeMeta.width, nativeMeta.height, { fit: 'fill', kernel: 'lanczos3' }).removeAlpha().png().toBuffer();
      const nativeForeground = await sharp(upscaledEdited).joinChannel(nativeAlpha).png().toBuffer();
      await sharp(nativeBase).composite([{ input: nativeForeground }]).png().toFile(outputPath);
      // The raw ComfyUI result has served its purpose once the seam-blended
      // image is safely written. Keep only the final image in the app gallery.
      if (path.resolve(image.path) !== path.resolve(outputPath) && fs.existsSync(image.path)) {
        try {
          await fs.promises.unlink(image.path);
          console.log(`[PROXY] Removed intermediate inpaint image: ${image.filename}`);
        } catch (error) {
          // Returning the completed image is more important than cleanup; leave
          // a recoverable intermediate behind if Windows currently locks it.
          console.warn(`[PROXY] Could not remove intermediate ${image.filename}: ${error.message}`);
        }
      }
      return { ...image, filename, path: outputPath };
    }));
  }
  return { softenInpaintSeams };
}

module.exports = { createBlender };
