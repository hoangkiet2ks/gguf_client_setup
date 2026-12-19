const { PROJECT_ROOT } = require('./config/paths');
require('dotenv').config({ path: require('path').join(PROJECT_ROOT, '.env') });

const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { execFile, execFileSync } = require('child_process');
const { promisify } = require('util');
const axios = require('axios');
const crypto = require('crypto');
const sharp = require('sharp');
const { installSecurity, loadOrCreateToken, parseOrigins, isLoopbackHost } = require('./security/security');
const { createModelCatalog } = require('./services/models/model-catalog');
const { createImageMetaStore, stripImagesMetadata } = require('./services/gallery/image-meta');
const { prepareFaceUncover, compositeFaceUncover, cropFaceReference, validatePlacement } = require('./services/face-uncover/face-uncover');
const { resolvePromptIntent, spec: promptIntentSpec } = require('./services/prompt-intent/prompt-intent');

const execFileAsync = promisify(execFile);
let autoRegionPreparing = false;

const app = express();
const PORT = process.env.PORT || 5174;
// Mặc định chỉ nghe trên chính máy này. Truy cập từ xa đi qua Tailscale Serve.
const BIND_HOST = process.env.BIND_HOST || '127.0.0.1';

// ── ComfyUI connection ──────────────────────────────────────────────────────
const COMFYUI_HOST = process.env.COMFYUI_HOST || '127.0.0.1';
const COMFYUI_PORT = process.env.COMFYUI_PORT || '8188';
const COMFYUI_BASE = `http://${COMFYUI_HOST}:${COMFYUI_PORT}`;
const jobEvents = require('./services/jobs/job-events').createJobEvents({ base: COMFYUI_BASE });
const comfyClient = axios.create({ baseURL: COMFYUI_BASE, timeout: 10000 });
const upscale = require('./services/jobs/omni-upscale').omniUpscale(path.join(PROJECT_ROOT, 'data', 'omni-upscale.json'), comfyClient);
const singleComfy = require('./services/jobs/single-job').singleJob(comfyClient, upscale.prepare);

// ComfyUI input / output directories — adjust these to match your local install
const COMFYUI_INPUT_DIR = process.env.COMFYUI_INPUT_DIR || 'H:\\AI_Backup\\ComfyUI_windows_portable\\ComfyUI\\input';
const COMFYUI_OUTPUT_DIR = process.env.COMFYUI_OUTPUT_DIR || 'H:\\AI_Backup\\ComfyUI_windows_portable\\ComfyUI\\output';
const APP_OUTPUT_SUBFOLDER = 'app';
const COMFYUI_ROOT = path.dirname(COMFYUI_INPUT_DIR);
const COMFYUI_PYTHON = process.env.COMFYUI_PYTHON || path.join(path.dirname(COMFYUI_ROOT), 'python_embeded', 'python.exe');
const FACE_DETECTOR_SCRIPT = path.join(__dirname, 'scripts', 'detect_faces.py');

// ── Middleware ──────────────────────────────────────────────────────────────
// Bảo mật đứng trước mọi route: CORS theo danh sách, chặn origin lạ, bắt buộc mã truy cập.
const APP_TOKEN = loadOrCreateToken(path.join(PROJECT_ROOT, '.env'));
// CHAY_AI.bat đặt sẵn biến môi trường ALLOWED_ORIGINS (địa chỉ Tailscale) nên dotenv không đọc dòng trong .env nữa;
// gộp cả hai để origin thêm tay trong .env (ví dụ extension Chrome) vẫn có hiệu lực.
const envFileOrigins = (() => {
  try { return require('dotenv').parse(fs.readFileSync(path.join(PROJECT_ROOT, '.env'))).ALLOWED_ORIGINS; } catch { return ''; }
})();
installSecurity(app, { token: APP_TOKEN, extraOrigins: [...new Set([...parseOrigins(process.env.ALLOWED_ORIGINS), ...parseOrigins(envFileOrigins)])] });
jobEvents.install(app);
app.use(express.json({ limit: '1mb' }));
upscale.install(app);
app.get('/api/transfer-test', (req, res) => res.type('application/octet-stream').send(crypto.randomBytes(1024 * 1024)));
app.post('/api/transfer-test', express.raw({ type: 'application/octet-stream', limit: '1mb' }), (req, res) => {
  res.json({ bytes: req.body?.length || 0 });
});

const qwen21 = require('./workflows/qwen21');
const modelCatalog = createModelCatalog(COMFYUI_ROOT);
const imageMeta = createImageMetaStore(path.join(PROJECT_ROOT, 'data', 'image-meta.json'));
// Mặc định xóa prompt/workflow nhúng trong ảnh do app tạo. Đặt STRIP_IMAGE_METADATA=false để tắt.
const STRIP_IMAGE_METADATA = process.env.STRIP_IMAGE_METADATA !== 'false';

// ── Giới hạn tham số: chỉ chặn giá trị gây treo máy, vẫn đủ rộng cho mọi model ──
const LIMITS = { steps: [1, 100], cfg: [0, 30], growMask: [0, 64], promptLength: 8000 };
function clampNumber(value, [min, max], fallback, parse = Number.parseFloat) {
  const number = parse(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}
function parseSeed(value) {
  const seed = Number.parseInt(value, 10);
  return Number.isSafeInteger(seed) && seed >= 0 ? seed : Math.floor(Math.random() * 1e9);
}
function badRequest(message) {
  return Object.assign(new Error(message), { status: 400 });
}
function generationMeta({ feature, prompt, negativePrompt, seed, steps, cfg, denoise, unetName, clipName, vaeName }) {
  if (unetName === qwen21.UNET) {
    clipName = qwen21.CLIP;
    vaeName = qwen21.VAE;
    negativePrompt = '';
  }
  return {
    feature, prompt, negativePrompt: negativePrompt || undefined, seed, steps, cfg, denoise,
    unet: unetName || DEFAULT_UNET_NAME, clip: clipName || DEFAULT_CLIP_NAME, vae: vaeName || DEFAULT_VAE_NAME
  };
}
async function finalizeAppImages(images, meta) {
  if (STRIP_IMAGE_METADATA) await stripImagesMetadata(images);
  await imageMeta.record(images.map(image => image.filename), meta);
  return images;
}

// Resolve a short Vietnamese request into a transparent Qwen-local edit plan.
// This is deterministic configuration, not another remote AI service.
app.post('/api/prompt-intent/resolve', (req, res) => {
  const result = resolvePromptIntent({
    prompt: req.body?.prompt,
    activeFeature: req.body?.activeFeature,
    targetScope: req.body?.targetScope
  });
  if (result.error) return res.status(400).json(result);
  return res.json(result);
});

app.get('/api/prompt-intents', (req, res) => {
  res.json({ version: promptIntentSpec.version, intents: promptIntentSpec.intents.map(({ id, label, synonyms, workflow, parameters }) => ({ id, label, synonyms, workflow, parameters })) });
});

// ── File upload (stores into ComfyUI input folder) ─────────────────────────
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, COMFYUI_INPUT_DIR);
    },
    filename: (req, file, cb) => {
      // Tên ngẫu nhiên: không giữ tên file gốc từ điện thoại (có thể chứa thông tin cá nhân).
      const ext = path.extname(file.originalname).toLowerCase();
      cb(null, `upload_${Date.now()}_${crypto.randomUUID().slice(0, 8)}${ext}`);
    }
  }),
  limits: { fileSize: 50 * 1024 * 1024, files: 5, fields: 60, fieldSize: 1024 * 1024 }, // 50 MB/ảnh
  fileFilter: (req, file, cb) => {
    const allowed = /\.(png|jpg|jpeg|webp|bmp)$/i;
    if (allowed.test(file.originalname)) cb(null, true);
    else cb(new Error('Only image files (png/jpg/webp/bmp) are allowed'));
  }
});

const { buildWorkflow, buildInpaintWorkflow, parseSceneIntegration, buildInpaintPrompt, INPAINT_DEFAULT_STEPS, INPAINT_DEFAULT_CFG, DEFAULT_CLIP_NAME, DEFAULT_UNET_NAME, DEFAULT_VAE_NAME } = require('./workflows/qwen');

// ── Polling helper ─────────────────────────────────────────────────────────
// Multi-image Qwen conditioning can exceed five minutes on low-VRAM machines.
async function waitForCompletion(promptId, timeoutMs = 1800000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const res = await axios.get(`${COMFYUI_BASE}/history/${promptId}`, {
      timeout: 10000
    });
    const history = res.data && res.data[promptId];
    if (history) {
      const status = history.status?.status_str;
      if (status === 'error') {
        const message = history.status?.messages?.map(item => item?.[0]).join(', ') || 'unknown error';
        throw new Error(`ComfyUI execution failed: ${message}`);
      }
      if (status === 'success') return history;
    }
    await sleep(500);
  }
  throw new Error(`Timeout waiting for prompt ${promptId} after ${timeoutMs}ms`);
}

function historyImagePaths(image, outputDir) {
  const filename = typeof image === 'string' ? image : image.filename;
  // ComfyUI reports filename and subfolder separately.  Use both so the proxy
  // works for app/ prefixes and any nested output folder.
  const subfolder = typeof image === 'string' ? '' : (image.subfolder || '');
  const safeSubfolder = path.normalize(subfolder).replace(/^(?:\.\.(?:[\\/]|$))+/, '');
  const safeFilename = path.basename(filename);
  // The app route already points outputDir at output/app.  Prefer ComfyUI's
  // explicit subfolder (relative to the output root), then retain that route
  // as a compatibility fallback for older history payloads without it.
  return {
    filename: safeFilename,
    paths: [...new Set([
      path.join(COMFYUI_OUTPUT_DIR, safeSubfolder, safeFilename),
      path.join(outputDir, safeFilename)
    ])]
  };
}

async function waitForOutputFile(image, outputDir, timeoutMs = 5000) {
  const resolved = historyImagePaths(image, outputDir);
  const start = Date.now();
  // On Windows, ComfyUI can publish history just before the PNG becomes
  // observable from another Node process.  Retrying here prevents the first
  // request from being rejected while a subsequent click happens to succeed.
  while (Date.now() - start < timeoutMs) {
    try {
      for (const candidate of resolved.paths) {
        const stat = fs.statSync(candidate);
        if (stat.isFile() && stat.size > 0) {
          return { filename: resolved.filename, path: candidate };
        }
      }
    } catch {}
    await sleep(100);
  }
  return null;
}

async function collectOutputImages(history, outputDir) {
  const images = [];
  for (const [nodeId, nodeOutput] of Object.entries(history.outputs || {})) {
    for (const image of nodeOutput.images || []) {
      const resolved = await waitForOutputFile(image, outputDir);
      if (resolved) images.push({ ...resolved, node: nodeId });
    }
  }
  return images;
}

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

async function detectFaces(imagePath) {
  const { stdout } = await execFileAsync(COMFYUI_PYTHON, [FACE_DETECTOR_SCRIPT, imagePath], {
    windowsHide: true,
    timeout: 30000,
    maxBuffer: 1024 * 1024,
    env: { ...process.env, COMFYUI_ROOT }
  });
  const result = JSON.parse(stdout);
  return Array.isArray(result.faces) ? result.faces : [];
}

async function createFaceReference(sourcePath) {
  const faces = await detectFaces(sourcePath);
  if (faces.length === 0) return null;

  // In a multi-person image, use the largest face as the primary subject.
  const face = faces.sort((a, b) => ((b.x2 - b.x1) * (b.y2 - b.y1)) - ((a.x2 - a.x1) * (a.y2 - a.y1)))[0];
  const metadata = await sharp(sourcePath).metadata();
  if (!metadata.width || !metadata.height) throw new Error('Cannot read source image dimensions');

  const faceWidth = face.x2 - face.x1;
  const faceHeight = face.y2 - face.y1;
  const left = Math.max(0, Math.floor(face.x1 - faceWidth * 0.35));
  const top = Math.max(0, Math.floor(face.y1 - faceHeight * 0.50));
  const right = Math.min(metadata.width, Math.ceil(face.x2 + faceWidth * 0.35));
  const bottom = Math.min(metadata.height, Math.ceil(face.y2 + faceHeight * 0.30));
  const width = right - left;
  const height = bottom - top;
  if (width < 16 || height < 16) return null;

  const filename = `face_reference_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.png`;
  await sharp(sourcePath).extract({ left, top, width, height }).png().toFile(path.join(COMFYUI_INPUT_DIR, filename));
  return filename;
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// ── Background generation jobs ────────────────────────────────────────────
// Android may suspend a long-running WebView fetch in the background. Keep
// the ComfyUI wait on the server and expose a small job record the app can
// poll again whenever it returns to the foreground.
const generationJobs = new Map();
const JOB_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_GENERATION_JOBS = 100;

function publicGenerationJob(job) {
  return {
    id: job.id,
    promptId: job.promptId,
    feature: job.feature,
    status: job.status,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
    images: job.images.map(image => ({ filename: image.filename })),
    meta: job.meta,
    error: job.error || null
  };
}

function pruneGenerationJobs() {
  const expiry = Date.now() - JOB_TTL_MS;
  for (const [id, job] of generationJobs) {
    if (job.updatedAt < expiry) generationJobs.delete(id);
  }
  if (generationJobs.size <= MAX_GENERATION_JOBS) return;
  const oldest = [...generationJobs.values()]
    .sort((a, b) => a.updatedAt - b.updatedAt)
    .slice(0, generationJobs.size - MAX_GENERATION_JOBS);
  oldest.forEach(job => generationJobs.delete(job.id));
}

function normalizeClientJobId(value, promptId) {
  return typeof value === 'string' && /^[a-zA-Z0-9-]{8,80}$/.test(value)
    ? value
    : promptId;
}

function createGenerationJob({ id, promptId, feature, outputDir, preferredNode, meta, postprocessImages }) {
  pruneGenerationJobs();
  const now = Date.now();
  const job = {
    id,
    promptId,
    feature,
    outputDir,
    preferredNode,
    meta,
    status: 'queued',
    images: [],
    error: null,
    createdAt: now,
    updatedAt: now
  };
  generationJobs.set(id, job);

  // Detached on purpose: generation continues after the request returns or
  // the Android app is put in the background.
  void (async () => {
    try {
      job.status = 'processing';
      job.updatedAt = Date.now();
      const history = await waitForCompletion(promptId);
      let images = await collectOutputImages(history, outputDir);
      if (postprocessImages) images = await postprocessImages(images);
      if (!images.length) throw new Error('No output images found');
      job.images = preferredNode
        ? [images.find(image => image.node === preferredNode) || images[0], ...images.filter(image => image.node !== preferredNode)]
        : images;
      job.status = 'completed';
      job.updatedAt = Date.now();
      console.log(`[PROXY] Job ${job.id} completed with ${job.images.length} image(s)`);
    } catch (err) {
      job.status = 'failed';
      job.error = err.message || 'Generation failed';
      job.updatedAt = Date.now();
      console.error(`[PROXY] Job ${job.id} failed:`, job.error);
    } finally {
      jobEvents.publish({ type: 'job', id: job.id, promptId: job.promptId });
    }
  })();

  return job;
}

const gallery = require('./services/gallery/gallery-service').installGallery(app, path.join(COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER), path.join(PROJECT_ROOT, 'data', 'gallery-albums.json'), { imageMeta, thumbDir: path.join(PROJECT_ROOT, 'data', 'thumbs'), cropsRoot: path.join(PROJECT_ROOT, 'data', 'studio-crops'), chatgptRoot: path.join(PROJECT_ROOT, 'data', 'chatgpt-images') });
const batch = require('./services/batch/batch-service').installBatch(app, {
  root: path.join(PROJECT_ROOT, 'data', 'batch'), inputDir: COMFYUI_INPUT_DIR,
  galleryDir: path.join(COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER), resolveGallery: gallery.resolveImage,
  validateModel: name => modelCatalog.resolve('unet', name), buildWorkflow, clientId: jobEvents.clientId,
  comfy: singleComfy,
  finalize: async (images, item) => {
    await finalizeAppImages(images, generationMeta({ ...item.config, seed: item.seed, cfg: 1, feature: 'batch' }));
    jobEvents.publish({ type: 'job', id: item.id, promptId: item.promptId });
  },
});
require('./services/chatgpt/chatgpt-images').installChatgptImages(app, { root: path.join(PROJECT_ROOT, 'data', 'chatgpt-images'), imageMeta });
require('./services/studio/studio-service').installStudio(app, { galleryRoot: path.join(COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER), cropsRoot: path.join(PROJECT_ROOT, 'data', 'studio-crops'), imageMeta });
const chatService = require('./services/chat/chat-service').installChat(app, {
  isTrashed: gallery.trash.hidden,
  root: path.join(PROJECT_ROOT, 'data', 'chats'),
  inputDir: COMFYUI_INPUT_DIR,
  outputDir: COMFYUI_OUTPUT_DIR,
  comfy: singleComfy,
  resolveGallery: gallery.resolveImage,
  clientId: jobEvents.clientId,
  onChange: id => jobEvents.publish({ type: 'chat', id }),
  buildWorkflow,
  resolveModels: names => modelCatalog.resolveAll(names),
  // Ảnh chat: xóa metadata ở cả bản trong thư viện (output/app) lẫn bản lưu trong cuộc trò chuyện.
  onOutput: async ({ outputPath, outputFilename, archivePath, meta }) => {
    if (STRIP_IMAGE_METADATA) await stripImagesMetadata([{ path: outputPath, filename: outputFilename }, { path: archivePath, filename: path.basename(archivePath) }]);
    await imageMeta.record([outputFilename], generationMeta({ feature: 'chat', ...meta }));
  }
});
gallery.trash.start(chatService);

// ── API Routes ──────────────────────────────────────────────────────────────

/**
 * GET /api/jobs/:jobId
 * Read a resumable generation job. If the proxy restarted, recover completed
 * app jobs from ComfyUI history where possible.
 */
app.get('/api/jobs/:jobId', async (req, res) => {
  const job = generationJobs.get(req.params.jobId);
  if (job) return res.json(publicGenerationJob(job));

  try {
    const promptId = typeof req.query.prompt_id === 'string' ? req.query.prompt_id : req.params.jobId;
    const historyRes = await axios.get(`${COMFYUI_BASE}/history/${encodeURIComponent(promptId)}`, { timeout: 5000 });
    const history = historyRes.data?.[promptId];
    if (history?.status?.status_str === 'success') {
      const images = await collectOutputImages(history, path.join(COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER));
      return res.json({
        id: req.params.jobId,
        promptId,
        status: 'completed',
        images: images.map(image => ({ filename: image.filename })),
        meta: {},
        error: null
      });
    }
  } catch {
    // The client retains the local job and retries after the next resume.
  }
  return res.status(404).json({ error: 'Generation job not found yet' });
});

/**
 * POST /api/edit
 *
 * Body (multipart/form-data):
 *   image    – image file (required)
 *   prompt   – string (required)   → maps to node 68 "prompt"
 *   denoise  – number 0.0–1.0     → maps to node 65 "denoise"
 *   seed     – number (optional, default random)
 *   steps    – number (optional, default 4)
 *   cfg      – number (optional, default 1)
 */
app.post('/api/edit', upload.fields([{ name: 'image', maxCount: 1 }, { name: 'face_reference', maxCount: 1 }]), async (req, res) => {
  try {
    req.file = req.files?.image?.[0];
    const explicitFaceReference = req.files?.face_reference?.[0];
    if (!req.file && typeof req.body.galleryName === 'string') {
      const source = await gallery.resolveImage(req.body.galleryName);
      const filename = crypto.randomUUID() + path.extname(source);
      const target = path.join(COMFYUI_INPUT_DIR, filename);
      await fs.promises.copyFile(source, target);
      req.file = { filename, path: target };
    }
    // ── 1. Validate input ──────────────────────────────────────────────────
    if (!req.file) {
      return res.status(400).json({ error: 'Missing image file (field name: "image")' });
    }
    const imageFilename = req.file.filename;

    const prompt = req.body.prompt;
    if (!prompt || typeof prompt !== 'string' || prompt.trim() === '' || prompt.length > LIMITS.promptLength) {
      // Delete uploaded file on validation error
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: `Prompt trống hoặc dài quá ${LIMITS.promptLength} ký tự` });
    }

    const turbo21 = req.body.unet_name === qwen21.UNET;
    if (turbo21 && req.body.edit_mode === 'uncover-face') {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({error: 'Qwen 2.1 chỉ hỗ trợ Chỉnh sửa ảnh, Chat và Pool.'});
    }
    const denoise = turbo21 ? 1 : parseFloat(req.body.denoise);
    if (isNaN(denoise) || denoise < 0 || denoise > 1) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: '"denoise" must be a number between 0 and 1' });
    }
    const preserveFace = req.body.preserve_face !== 'false';
    const negativePrompt = typeof req.body.negative === 'string' ? req.body.negative.trim() : '';

    // Optional params with defaults (giới hạn để không làm treo GPU)
    const seed = parseSeed(req.body.seed);
    const steps = turbo21 ? 4 : clampNumber(req.body.steps, LIMITS.steps, 4, value => Number.parseInt(value, 10));
    const cfg = turbo21 ? 1 : clampNumber(req.body.cfg, LIMITS.cfg, 1);

    // Optional model names: chỉ nhận model có thật trong thư mục ComfyUI/models
    let clipName, unetName, vaeName;
    try {
      ({ clipName, unetName, vaeName } = modelCatalog.resolveAll({ clipName: req.body.clip_name, unetName: req.body.unet_name, vaeName: req.body.vae_name }));
    } catch (modelError) {
      fs.unlinkSync(req.file.path);
      return res.status(400).json({ error: modelError.message });
    }
    const metaInfo = generationMeta({ feature: req.body.edit_mode === 'uncover-face' ? 'uncover-face' : 'edit', prompt: prompt.trim(), negativePrompt: typeof req.body.negative === 'string' ? req.body.negative.trim() : '', seed, steps, cfg, denoise, unetName, clipName, vaeName });

    // Detect request source: app sends X-Source header
    const isAppRequest = req.headers['x-source'] === 'app';
    // SaveImage can restart its counter and overwrite a shared prefix. Give
    // every request a stable, client-supplied key instead.
    const outputKey = normalizeClientJobId(req.body.client_job_id, `edit-${Date.now()}`);
    const filenamePrefix = isAppRequest ? `${APP_OUTPUT_SUBFOLDER}/ComfyUI_Proxy_${outputKey}` : `ComfyUI_Proxy_${outputKey}`;
    const outputDir = isAppRequest
      ? path.join(COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER)
      : COMFYUI_OUTPUT_DIR;

    // Ensure app output subfolder exists
    if (isAppRequest && !fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    let faceReferenceFilename = explicitFaceReference?.filename || null;
    let conditionedPrompt = prompt.trim();
    try {
      if (preserveFace && !explicitFaceReference) {
        faceReferenceFilename = await createFaceReference(req.file.path);
      }
      if (faceReferenceFilename && !explicitFaceReference) {
        conditionedPrompt += '\n\nPreserve the exact facial identity, facial proportions, eyes, nose, mouth, expression, and skin details from image2. Image2 is the face identity reference for the person in image1. Do not change, redraw, replace, beautify, or stylize the face.';
      }
    } catch (faceReferenceError) {
      // A non-face image remains a valid edit request; it simply runs without
      // the additional facial reference.
      console.warn(`[PROXY] Face reference unavailable: ${faceReferenceError.message}`);
    }

    // Không ghi prompt ra log (quyền riêng tư); chỉ ghi thông số kỹ thuật.
    console.log(`[PROXY] edit image=${imageFilename} denoise=${denoise} seed=${seed} steps=${steps} preserve_face=${preserveFace} face_reference=${faceReferenceFilename ? 'yes' : 'none'}`);

    // ── 2. Build workflow ──────────────────────────────────────────────────
    let preparedAutoFace = null;
    if (req.body.edit_mode === 'uncover-face') {
      if (autoRegionPreparing) return res.status(409).json({ error: 'Đang chuẩn bị một ảnh khác. Vui lòng chờ một lát rồi thử lại.' });
      const temporary = fs.mkdtempSync(path.join(COMFYUI_INPUT_DIR, 'auto-face-'));
      autoRegionPreparing = true;
      try {
        const detection = await execFileAsync(COMFYUI_PYTHON, [path.join(__dirname, 'scripts', 'auto_face_region.py'), req.file.path, temporary], {
          windowsHide: true, timeout: 45000, maxBuffer: 1024 * 1024,
          env: { ...process.env, CUDA_VISIBLE_DEVICES: '', PYTHONUTF8: '1' }
        });
        const region = JSON.parse(detection.stdout);
        const faces = await detectFaces(req.file.path);
        const [px1,py1,px2,py2] = region.box;
        const matchingFaces = faces.filter(f => Math.min(f.x2,px2)>Math.max(f.x1,px1) && Math.min(f.y2,py2)>Math.max(f.y1,py1));
        if (matchingFaces.length !== 1) throw new Error('Cannot locate one face overlapping the phone');
        preparedAutoFace = await prepareFaceUncover({ sourcePath: req.file.path, autoFaceBox: matchingFaces[0],
          maskPath: path.join(temporary, 'edit-mask.png'), protectionPath: path.join(temporary, 'protect-mask.png'),
          referencePath: explicitFaceReference?.path, growMask: 0, inputDir: COMFYUI_INPUT_DIR, detectFaces });
      } catch (error) {
        return res.status(422).json({ error: 'Không xác định được vùng sửa an toàn. Tác vụ đã dừng, không chỉnh toàn ảnh.', detail: error.message });
      } finally {
        autoRegionPreparing = false;
        fs.rmSync(temporary, { recursive: true, force: true });
      }
    }
    const workflow = preparedAutoFace ? buildInpaintWorkflow({
      imageFilename: preparedAutoFace.imageFilename, maskFilename: preparedAutoFace.maskFilename,
      faceReferenceFilename: preparedAutoFace.faceReferenceFilename, clearMaskedLatent: !preparedAutoFace.seededFace,
      prompt: `Refine the restored face in image1 to match the identity in image2. Keep its size and location, integrate photographic lighting and texture, and complete any remaining gray gaps where the phone was removed. Preserve the visible fingers. ${conditionedPrompt}`,
      negativePrompt, denoise, seed, steps, cfg, growMask: 0, filenamePrefix, clipName, unetName, vaeName
    }) : buildWorkflow({ imageFilename, faceReferenceFilename, prompt: conditionedPrompt, negativePrompt, denoise, seed, steps, cfg, filenamePrefix, clipName, unetName, vaeName });

    // ── 3. Queue prompt on ComfyUI ─────────────────────────────────────────
    const queueRes = await singleComfy.post('/prompt', {
      client_id: jobEvents.clientId,
      prompt: workflow
    }, {
      timeout: 15000,
      headers: { 'Content-Type': 'application/json' }
    });

    const promptId = queueRes.data.prompt_id;
    if (!promptId) {
      fs.unlinkSync(req.file.path);
      return res.status(500).json({ error: 'ComfyUI did not return a prompt_id', detail: queueRes.data });
    }

    console.log(`[PROXY] Queued prompt ${promptId}`);

    if (req.query.async === '1') {
      const job = createGenerationJob({
        id: normalizeClientJobId(req.body.client_job_id, promptId),
        promptId,
        feature: preparedAutoFace ? 'uncover-face' : 'edit',
        postprocessImages: async images => finalizeAppImages(preparedAutoFace ? await compositeFaceUncover(images, preparedAutoFace) : images, metaInfo),
        outputDir,
        meta: {
          seed,
          denoise,
          steps,
          cfg,
          faceReference: faceReferenceFilename ? 'applied' : 'off',
          automaticRegion: Boolean(preparedAutoFace)
        }
      });
      return res.status(202).json(publicGenerationJob(job));
    }

    // ── 4. Wait for completion ─────────────────────────────────────────────
    const history = await waitForCompletion(promptId);

    // ── 5. Extract output images from history ──────────────────────────────
    const rawImages = await collectOutputImages(history, outputDir);
    const images = await finalizeAppImages(preparedAutoFace ? await compositeFaceUncover(rawImages, preparedAutoFace) : rawImages, metaInfo);

    console.log(`[PROXY] Done. ${images.length} image(s) produced`);

    // ── 6. Return first image as binary + JSON metadata ───────────────────
    if (images.length === 0) {
      return res.status(500).json({ error: 'No output images found' });
    }

    const primary = images[0];
    const imgBuffer = fs.readFileSync(primary.path);

    // Return raw PNG binary with metadata in custom headers.
    // Clients can read metadata from response headers:
    //   X-Prompt-ID  → prompt_id
    //   X-Filename   → filename
    //   X-Seed       → seed used
    //   X-Denoise    → denoise used
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="${primary.filename}"`);
    res.setHeader('X-Prompt-ID', promptId);
    res.setHeader('X-Filename', primary.filename);
    res.setHeader('X-Seed', String(seed));
    res.setHeader('X-Denoise', String(denoise));
    res.setHeader('X-Steps', String(steps));
    res.setHeader('X-Cfg', String(cfg));
    res.setHeader('X-Images-Found', String(images.length));
    res.setHeader('X-All-Filenames', JSON.stringify(images.map(i => i.filename)));
    res.setHeader('X-Face-Reference', preserveFace ? (faceReferenceFilename ? 'applied' : 'unavailable') : 'off');
    if (isAppRequest) {
      res.setHeader('X-Output-Source', 'app');
    }

    console.log(`[PROXY] Done. ${images.length} image(s) produced`);
    return res.end(imgBuffer);

  } catch (err) {
    console.error('[PROXY] Error:', err.message);
    const status = err.status || err.response?.status || 500;
    res.status(status).json({
      error: err.message,
      detail: err.response ? err.response.data : null
    });
  }
});

/**
 * POST /api/inpaint
 * Body (multipart/form-data):
 *   image      = ảnh chính
 *   mask       = ảnh mask (đen trắng, dùng MASK output của LoadImage)
 *   prompt     = chỉ dẫn chỉnh sửa vùng được mask
 *   negative   = (tuỳ chọn) negative prompt
 *   denoise    = 0..1
 *   grow_mask  = (tuỳ chọn) số pixel mở rộng vùng mask, mặc định 6
 *   skin_tone_match = true để cân tông da vùng mới với mặt gốc được giữ lại
 * Uses the inpaint workflow derived from rapid (1).json
 */
app.post('/api/face-reference/preview', upload.single('image'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Chọn ảnh mặt tham chiếu.' });
  try {
    const buffer = await cropFaceReference(req.file.path, COMFYUI_INPUT_DIR, detectFaces);
    const meta = await sharp(buffer).metadata();
    res.json({ image: `data:image/png;base64,${buffer.toString('base64')}`, width: meta.width, height: meta.height });
  } catch (error) { res.status(422).json({ error: error.message }); }
  finally { await fs.promises.unlink(req.file.path).catch(() => {}); }
});

app.post('/api/inpaint', upload.fields([
  { name: 'image', maxCount: 1 },
  { name: 'mask', maxCount: 1 },
  { name: 'pose_reference', maxCount: 1 },
  { name: 'face_reference', maxCount: 1 },
  { name: 'protect_mask', maxCount: 1 }
]), async (req, res) => {
  try {
    const imageFile = req.files?.image?.[0];
    const maskFile = req.files?.mask?.[0];
    const poseReferenceFile = req.files?.pose_reference?.[0];
    const faceReferenceFile = req.files?.face_reference?.[0];
    const faceUncover = req.body.edit_mode === 'uncover-face';
    const protectionFile = req.files?.protect_mask?.[0];
    let facePlacement;
    if (faceUncover && faceReferenceFile) {
      try { facePlacement = validatePlacement(JSON.parse(req.body.face_placement || 'null')); }
      catch (error) { return res.status(400).json({ error: error.message }); }
    }
    if (poseReferenceFile && faceReferenceFile) return res.status(400).json({ error: 'Use either a pose reference or a face reference, not both.' });
    if (!imageFile) return res.status(400).json({ error: 'Image file is required (field name: "image")' });
    if (!maskFile) return res.status(400).json({ error: 'Mask file is required (field name: "mask")' });

    const seed = parseSeed(req.body.seed);
    const prompt = typeof req.body.prompt === 'string' ? req.body.prompt.trim() : '';
    if (prompt.length > LIMITS.promptLength) return res.status(400).json({ error: `Prompt dài quá ${LIMITS.promptLength} ký tự` });
    const negativePrompt = typeof req.body.negative === 'string' ? req.body.negative.trim() : '';
    const denoise = parseFloat(req.body.denoise);
    if (!prompt) return res.status(400).json({ error: 'Missing or empty "prompt" field' });
    if (req.body.pose_label && !poseReferenceFile) return res.status(400).json({ error: 'Pose reference image is required' });
    if (isNaN(denoise) || denoise < 0 || denoise > 1) {
      return res.status(400).json({ error: '"denoise" must be a number between 0 and 1' });
    }
    const steps = clampNumber(req.body.steps, LIMITS.steps, INPAINT_DEFAULT_STEPS, value => Number.parseInt(value, 10));
    const cfg = clampNumber(req.body.cfg, LIMITS.cfg, INPAINT_DEFAULT_CFG);
    // grow_mask lớn làm treo CPU (vòng lặp đồng bộ trên từng pixel), nên giới hạn 0–64.
    const growMask = clampNumber(req.body.grow_mask, LIMITS.growMask, NaN, value => Number.parseInt(value, 10));
    const skinToneMatch = req.body.skin_tone_match === 'true';
    const sceneIntegration = parseSceneIntegration(req.body.scene_integration);
    if (req.body.unet_name === qwen21.UNET) return res.status(400).json({error: 'Qwen 2.1 chưa hỗ trợ tô vùng.'});
    const { clipName, unetName, vaeName } = modelCatalog.resolveAll({ clipName: req.body.clip_name, unetName: req.body.unet_name, vaeName: req.body.vae_name });
    const metaInfo = generationMeta({ feature: req.body.pose_label ? 'pose' : faceUncover ? 'uncover-face' : 'inpaint', prompt, negativePrompt, seed, steps, cfg, denoise, unetName, clipName, vaeName });
    const isAppRequest = req.headers['x-source'] === 'app';
    // Never reuse one static "Inpaint" prefix: ComfyUI may emit 00001 again
    // and silently overwrite an earlier result while the app is backgrounded.
    const outputKey = normalizeClientJobId(req.body.client_job_id, `inpaint-${Date.now()}`);
    const filenamePrefix = isAppRequest ? `${APP_OUTPUT_SUBFOLDER}/Inpaint_${outputKey}` : `Inpaint_${outputKey}`;
    const outputDir = isAppRequest ? path.join(COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER) : COMFYUI_OUTPUT_DIR;
    if (isAppRequest && !fs.existsSync(outputDir)) fs.mkdirSync(outputDir, { recursive: true });

    const preparedFace = faceUncover ? await prepareFaceUncover({
      sourcePath: imageFile.path, maskPath: maskFile.path, protectionPath: protectionFile?.path,
      referencePath: faceReferenceFile?.path, growMask: isNaN(growMask) ? 6 : Math.max(0, growMask),
      inputDir: COMFYUI_INPUT_DIR, detectFaces, facePlacement,
    }) : null;
    const postprocess = async images => finalizeAppImages(preparedFace
      ? await compositeFaceUncover(images, preparedFace)
      : await softenInpaintSeams(images, imageFile.path, maskFile.path, isNaN(growMask) ? 6 : growMask, { skinToneMatch }), metaInfo);
    const workflow = buildInpaintWorkflow({
      imageFilename: preparedFace?.imageFilename || imageFile.filename,
      maskFilename: preparedFace?.maskFilename || maskFile.filename,
      poseReferenceFilename: poseReferenceFile?.filename,
      faceReferenceFilename: preparedFace?.faceReferenceFilename || faceReferenceFile?.filename,
      clearMaskedLatent: Boolean(preparedFace) && !facePlacement,
      prompt: poseReferenceFile
        ? buildInpaintPrompt(`Image1 is the original photograph. Image2 is a reference for BODY POSE ONLY, not the person's identity, face, clothing or background. Change the pose of the subject in image1 within the painted mask toward the body position and limb arrangement shown in image2. Keep the original person's identity, face, outfit, body appearance, camera framing, and environment. Preserve all pixels outside the mask. Selected pose: ${String(req.body.pose_label || 'reference pose').slice(0, 80)}. User request: ${prompt}`, sceneIntegration)
        : buildInpaintPrompt(prompt, sceneIntegration),
      negativePrompt,
      denoise,
      seed,
      steps,
      cfg,
      growMask: preparedFace ? 0 : isNaN(growMask) ? 6 : growMask,
      filenamePrefix,
      clipName,
      unetName,
      vaeName
    });

    console.log(`[PROXY] inpaint image=${imageFile.filename} mask=${maskFile.filename} pose=${poseReferenceFile ? 'yes' : 'none'} denoise=${denoise} steps=${steps} skinToneMatch=${skinToneMatch} scene=${sceneIntegration.join('|') || 'none'} seed=${seed}`);
    const queueRes = await singleComfy.post('/prompt', { prompt: workflow, client_id: jobEvents.clientId }, {
      timeout: 15000,
      headers: { 'Content-Type': 'application/json' }
    });
    const promptId = queueRes.data.prompt_id;
    if (!promptId) return res.status(500).json({ error: 'ComfyUI did not return a prompt_id', detail: queueRes.data });

    if (req.query.async === '1') {
      const job = createGenerationJob({
        id: normalizeClientJobId(req.body.client_job_id, promptId),
        promptId,
        feature: 'inpaint',
        outputDir,
        preferredNode: '9',
        meta: { seed, denoise, steps, cfg },
        postprocessImages: postprocess
      });
      return res.status(202).json(publicGenerationJob(job));
    }

    const history = await waitForCompletion(promptId);
    const images = await postprocess(await collectOutputImages(history, outputDir));
    if (!images.length) return res.status(500).json({ error: 'No output images found' });

    const result = images.find(image => image.node === '9') || images[0];
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.setHeader('X-Prompt-ID', promptId);
    res.setHeader('X-Filename', result.filename);
    res.setHeader('X-Seed', String(seed));
    res.setHeader('X-Denoise', String(denoise));
    res.setHeader('X-Steps', String(steps));
    res.setHeader('X-Cfg', String(cfg));
    res.setHeader('X-Mask-Filename', maskFile.filename);
    if (isAppRequest) res.setHeader('X-Output-Source', 'app');
    return res.end(fs.readFileSync(result.path));
  } catch (err) {
    console.error('[PROXY] Inpaint error:', err.message);
    const status = err.status || (err.response ? err.response.status : 500);
    return res.status(status).json({ error: err.message, detail: err.response ? err.response.data : null });
  }
});

/**
 * POST /api/upload
 * Upload a file to ComfyUI input directory (no workflow execution).
 */
app.post('/api/upload', upload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No image file provided' });
  }
  res.json({ filename: req.file.filename });
});

/**
 * GET /api/queue
 * Return current ComfyUI queue status.
 */
app.get('/api/queue', async (req, res) => {
  try {
    // Chỉ trả số lượng; không trả lịch sử ComfyUI (chứa toàn bộ prompt/workflow).
    const queue = await axios.get(`${COMFYUI_BASE}/queue`, { timeout: 5000 });
    res.json({ running: (queue.data.queue_running || []).length, pending: (queue.data.queue_pending || []).length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/system_stats
 * Return ComfyUI system stats.
 */
app.get('/api/system_stats', async (req, res) => {
  try {
    const r = await axios.get(`${COMFYUI_BASE}/system_stats`, { timeout: 5000 });
    res.json(r.data);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * GET /api/output/:filename
 * Serve a previously generated output image.
 * Header X-Source: app  →  looks in output/app/ subfolder
 */
app.get('/api/output/:filename', (req, res) => {
  const filename = path.basename(req.params.filename);
  const imgPath = path.join(COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER, filename);
  if (!fs.existsSync(imgPath)) {
    return res.status(404).json({ error: 'File not found' });
  }
  res.setHeader('Content-Type', 'image/png');
  fs.createReadStream(imgPath).pipe(res);
});

/**
 * POST /api/shutdown
 * Stop ComfyUI process then exit this proxy server.
 */
app.post('/api/shutdown', async (req, res) => {
  res.json({ message: 'Đang ngắt kết nối ComfyUI và proxy server...' });

  // 1. Clear ComfyUI queue
  try {
    await axios.post(`${COMFYUI_BASE}/queue`, { clear: true }, { timeout: 10000 });
    console.log('[PROXY] ComfyUI queue cleared');
  } catch (e) {
    console.warn('[PROXY] Could not clear ComfyUI queue:', e.message);
  }

  // 2. Tắt toàn bộ dự án trên laptop: ComfyUI (python.exe của bản portable), cửa sổ run_nvidia_gpu.bat,
  //    và Vite dev server nếu đang chạy. Nhận diện theo đường dẫn/dòng lệnh cụ thể để không tắt nhầm
  //    chương trình Python hay Node khác trên máy. Proxy tự thoát ở bước 3.
  const portableRoot = path.dirname(COMFYUI_ROOT).replace(/'/g, "''");
  const viteDir = path.join(PROJECT_ROOT, 'fe', 'node_modules', 'vite').replace(/'/g, "''");
  const script = [
    `$root = '${portableRoot}\\'`,
    `$procs = Get-CimInstance Win32_Process`,
    `$targets = $procs | Where-Object {`,
    `  ($_.Name -eq 'python.exe' -and (($_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) -or ([string]$_.CommandLine -like '*ComfyUI\\main.py*'))) -or`,
    `  ($_.Name -eq 'cmd.exe' -and [string]$_.CommandLine -like '*run_nvidia_gpu*') -or`,
    `  ($_.Name -eq 'node.exe' -and [string]$_.CommandLine -like '*${viteDir}*')`,
    `}`,
    `$targets | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host 'Stopped:' $_.Name $_.ProcessId }`
  ].join('\n');
  try {
    // -EncodedCommand tránh mọi lỗi trích dẫn ký tự khi truyền lệnh sang PowerShell.
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], { stdio: 'inherit', windowsHide: true });
    console.log('[PROXY] ComfyUI processes stopped');
  } catch (e) {
    console.warn('[PROXY] Could not stop ComfyUI:', e.message);
  }

  // 3. Exit this server
  setTimeout(() => {
    console.log('[PROXY] Proxy server shutting down.');
    process.exit(0);
  }, 500);
});

/**
 * GET /api/models
 * List available GGUF models (Unet, CLIP, VAE).
 */
app.get('/api/models', (req, res) => {
  const models = modelCatalog.list();
  res.json({
    unet: models.unet.map(name => ({ name, type: 'unet' })),
    clip: models.clip.map(name => ({ name, type: 'clip' })),
    vae: models.vae.map(name => ({ name, type: 'vae' })),
  });
});

/**
 * GET /health
 * Health check.
 */
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// ── Giao diện web đã build (fe/dist) ────────────────────────────────────────
// Khi có bản build, Express phục vụ luôn giao diện cùng origin với /api, không cần Vite.
const FRONTEND_DIST = path.join(PROJECT_ROOT, 'fe', 'dist');
if (fs.existsSync(path.join(FRONTEND_DIST, 'index.html'))) {
  app.use(express.static(FRONTEND_DIST, { index: 'index.html', maxAge: '1h', setHeaders: (res, file) => {
    if (file.endsWith('index.html')) res.setHeader('Cache-Control', 'no-cache');
  } }));
  app.get(/^\/(?!api\/|api$|health$).*/, (req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
  });
}

// ── Error handlers ──────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'File too large (max 50 MB)' });
    }
    return res.status(400).json({ error: err.message });
  }
  console.error('[PROXY] Unhandled error:', err);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Lỗi máy chủ. Xem cửa sổ proxy để biết chi tiết.' });
});

// ── Start ───────────────────────────────────────────────────────────────────
app.listen(PORT, BIND_HOST, () => {
  batch.start();
  jobEvents.start();
  if (!isLoopbackHost(BIND_HOST)) {
    console.warn(`\n  [SECURITY] Đang mở ra mạng (${BIND_HOST}). Khuyến nghị BIND_HOST=127.0.0.1 và dùng Tailscale Serve.`);
  }
  console.log(`\n  ComfyUI Proxy Server`);
  console.log(`  Listening on http://${BIND_HOST}:${PORT}`);
  console.log(`  ComfyUI target : ${COMFYUI_BASE}`);
  console.log(`  Input dir      : ${COMFYUI_INPUT_DIR}`);
  console.log(`  Output dir     : ${COMFYUI_OUTPUT_DIR}`);
  console.log(`  App output dir : ${path.join(COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER)}`);
  console.log(`\n`);
});
