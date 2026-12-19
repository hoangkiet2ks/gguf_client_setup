const path = require('node:path');
const fs = require('node:fs');

const UNET = 'qwen-image-2.1-step90000-Q4_K_M.gguf';
const CLIP = 'qwen3vl_8b_int8_convrot.safetensors';
const VAE = 'qwen_image_2.1_vae_bf16.safetensors';
const LORA = 'chatrlabs-omni-turbo-4step-fp32.safetensors';
const weights = [
  ['diffusion_models', UNET, 4474346272],
  ['text_encoders', CLIP, 9350798360],
  ['vae', VAE, 675509688],
  ['loras', LORA, 671148320],
];

function ready(root) {
  return Boolean(root) && weights.every(([dir, name, bytes]) =>
    fs.statSync(path.join(root, 'models', dir, name), { throwIfNoEntry: false })?.size === bytes);
}

function buildQwen21({ imageFilename, faceReferenceFilename, prompt, seed, filenamePrefix }) {
  const node = (class_type, inputs) => ({ class_type, inputs });
  // The encoder preserves aspect ratio using resolution² as the target area.
  const resolution = 1024;
  return {
    1: node('LoadImage', { image: imageFilename }),
    2: node('JoinImageWithAlpha', { image: ['1', 0], alpha: ['1', 1] }),
    3: node('CLIPLoader', { clip_name: CLIP, type: 'qwen_image', device: 'default' }),
    4: node('VAELoader', { vae_name: VAE }),
    5: node('TextEncodeQwenImage21', {
      clip: ['3', 0], vae: ['4', 0], prompt, negative_prompt: ' ', resolution,
      'images.image_1': ['2', 0],
      ...(faceReferenceFilename && { 'images.image_2': ['6', 0] }),
    }),
    ...(faceReferenceFilename && { 6: node('LoadImage', { image: faceReferenceFilename }) }),
    10: node('UnetLoaderGGUF', { unet_name: UNET }),
    11: node('LoraLoaderModelOnly', { model: ['10', 0], lora_name: LORA, strength_model: 1 }),
    12: node('QwenImage21Cache', { model: ['11', 0], device: 'auto', dtype: 'default' }),
    13: node('ModelSamplingFlux', { model: ['12', 0], max_shift: 0.693548387096774,
      base_shift: 0.5, width: resolution, height: resolution }),
    14: node('KSampler', { model: ['13', 0], positive: ['5', 0], negative: ['5', 1],
      latent_image: ['5', 2], seed, steps: 4, cfg: 1, sampler_name: 'euler', scheduler: 'simple', denoise: 1 }),
    15: node('VAEDecode', { samples: ['14', 0], vae: ['4', 0] }),
    16: node('SaveImage', { images: ['15', 0], filename_prefix: filenamePrefix }),
  };
}
module.exports = { UNET, CLIP, VAE, LORA, ready, buildQwen21 };
