const qwen21 = require('../../comfy/graphs/qwen21');
const { DEFAULT_UNET_NAME, DEFAULT_CLIP_NAME, DEFAULT_VAE_NAME } = require('../../comfy/graphs/qwen');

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

module.exports = { LIMITS, clampNumber, parseSeed, generationMeta };
