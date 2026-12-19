// ── Workflow template ───────────────────────────────────────────────────────
// ComfyUI graph builders for editing and inpainting.
// Node IDs:
//   41  → LoadImage               (image filename)
//   68  → TextEncodeQwenImageEditPlus / Positive  (prompt text)
//   65  → KSampler               (denoise, steps, cfg, sampler, seed, …)
//   89  → VAEEncode               (reads from node 88)
//   8   → VAEDecode
//   9   → SaveImage               (final output)
//
// Chain: 41 → 88 (scale) → 89 (encode) → 65 (sample)
//         41 → 68 (positive)      → 65 (positive)
//         41 → 68 (image1)        → 65 (positive)
//         65 (latent) → 8 (decode) → 9 (save)
//
// NOTE: ModelSamplingAuraFlow(67) and CFGNorm(64) are inserted between
//       the Unet and the KSampler to match the original workflow precisely.
// ── Default model names (hardcoded for compatibility) ────────────────────────
const DEFAULT_CLIP_NAME = 'Qwen2.5-VL-7B-Instruct-abliterated.Q4_K_S.gguf';
const DEFAULT_UNET_NAME = 'qwen-rapid-nsfw-v9.0-Q4_K_S.gguf';
const DEFAULT_VAE_NAME = 'pig_qwen_image_vae_fp32-f16.gguf';
// Basic image editing is tuned for speed at 4 steps. Inpainting has to
// reconstruct a masked boundary, so it gets its own quality-oriented default.
const INPAINT_DEFAULT_STEPS = 8;
const INPAINT_DEFAULT_CFG = 1;
const INPAINT_QUALITY_SUFFIX = `\n\nChỉ chỉnh phần được tô; giữ nội dung ngoài vùng tô nguyên vẹn. Khớp ánh sáng, bóng đổ, màu sắc và độ nét với vùng xung quanh. Giữ texture và chất liệu tự nhiên, không làm mịn hoặc làm sáng quá mức. Tách bạch rõ chất liệu khác nhau ở mép tiếp giáp. Chuyển tiếp tự nhiên, không có đường viền, vùng vá hoặc khác biệt chất liệu tại mép mask. Không tạo chữ, nhãn, logo, watermark hoặc ký tự nhìn thấy trên ảnh.`;
const SCENE_INTEGRATION_RULES = {
  edge: 'Làm mượt viền tiếp giáp với nền, giữ các sợi tóc và chi tiết nhỏ tự nhiên, không tạo halo hoặc viền sáng.',
  lighting: 'Khớp độ sáng, hướng sáng, nhiệt độ màu và độ tương phản của vùng tô với môi trường xung quanh.',
  shadow: 'Tạo hoặc chỉnh bóng tiếp xúc mềm, đúng hướng nguồn sáng và bề mặt nền; không để chủ thể có cảm giác lơ lửng.',
  texture: 'Khớp độ nét, hạt ảnh và texture ở ranh giới nhưng không làm nhòe hoặc thay đổi cấu trúc của chủ thể.'
};

function parseSceneIntegration(value) {
  return String(value || '')
    .split(',')
    .map(item => item.trim())
    .filter(item => Object.hasOwn(SCENE_INTEGRATION_RULES, item));
}

function buildInpaintPrompt(userPrompt, sceneIntegration = []) {
  const sceneRules = sceneIntegration.map(item => SCENE_INTEGRATION_RULES[item]);
  const sceneSuffix = sceneRules.length
    ? `\n\nMục tiêu hòa ảnh ghép: ${sceneRules.join(' ')}`
    : '';
  return `${userPrompt.trim()}${INPAINT_QUALITY_SUFFIX}${sceneSuffix}`;
}

const qwen21 = require('./qwen21');
function buildWorkflow({ imageFilename, faceReferenceFilename, prompt, negativePrompt, denoise, seed, steps, cfg, filenamePrefix, clipName, unetName, vaeName }) {
  if (unetName === qwen21.UNET) return qwen21.buildQwen21({ imageFilename, faceReferenceFilename, prompt, seed, filenamePrefix });
  const positiveInputs = {
    prompt,
    target_size: 896,
    clip: ['70', 0],
    vae: ['82', 0],
    image1: ['41', 0]
  };
  if (faceReferenceFilename) positiveInputs.image2 = ['94', 0];

  return {
    // ── Load Image ─────────────────────────────────────────────────────────
    '41': {
      inputs: {
        image: imageFilename
      },
      class_type: 'LoadImage'
    },

    // A close crop of the source face is supplied as Qwen's second image
    // reference. It is conditioning only: no pixels are pasted or swapped.
    ...(faceReferenceFilename ? {
      '94': {
        inputs: { image: faceReferenceFilename },
        class_type: 'LoadImage'
      }
    } : {}),

    // ── Scale Image (upstream of VAEEncode) ────────────────────────────────
    '88': {
      inputs: {
        upscale_method: 'area',
        largest_size: 1280,
        image: ['41', 0]
      },
      class_type: 'ImageScaleToMaxDimension'
    },

    // ── VAE Encode ──────────────────────────────────────────────────────────
    '89': {
      inputs: {
        pixels: ['88', 0],
        vae: ['82', 0]
      },
      class_type: 'VAEEncode'
    },

    // ── Positive Prompt ─────────────────────────────────────────────────────
    '68': {
      inputs: positiveInputs,
      class_type: 'TextEncodeQwenImageEditPlus'
    },

    // ── Negative Prompt (blank) ─────────────────────────────────────────────
    '81': {
      inputs: {
        prompt: negativePrompt || '',
        target_size: 896,
        clip: ['70', 0],
        vae: ['82', 0]
      },
      class_type: 'TextEncodeQwenImageEditPlus'
    },

    // ── Model Sampling (AuraFlow + shift) ──────────────────────────────────
    '67': {
      inputs: {
        shift: 4.4,
        model: ['71', 0]
      },
      class_type: 'ModelSamplingAuraFlow'
    },

    // ── CFG Normalization ───────────────────────────────────────────────────
    '64': {
      inputs: {
        strength: 1,
        model: ['67', 0]
      },
      class_type: 'CFGNorm'
    },

    // ── KSampler ───────────────────────────────────────────────────────────
    '65': {
      inputs: {
        seed: seed,
        steps: steps,
        cfg: cfg,
        sampler_name: 'heun',
        scheduler: 'beta',
        denoise: denoise,
        model: ['64', 0],
        positive: ['68', 0],
        negative: ['81', 0],
        latent_image: ['89', 0]
      },
      class_type: 'KSampler'
    },

    // ── VAE Decode ──────────────────────────────────────────────────────────
    '8': {
      inputs: {
        samples: ['65', 0],
        vae: ['82', 0]
      },
      class_type: 'VAEDecode'
    },

    // ── Save Image ──────────────────────────────────────────────────────────
    '9': {
      inputs: {
        filename_prefix: filenamePrefix,
        images: ['8', 0]
      },
      class_type: 'SaveImage'
    },

    // ── Static loaders (model can be overridden via parameters) ─────────────────
    '70': {
      inputs: {
        clip_name: clipName || DEFAULT_CLIP_NAME,
        type: 'qwen_image'
      },
      class_type: 'CLIPLoaderGGUF'
    },
    '71': {
      inputs: {
        unet_name: unetName || DEFAULT_UNET_NAME
      },
      class_type: 'UnetLoaderGGUF'
    },
    '82': {
      inputs: {
        vae_name: vaeName || DEFAULT_VAE_NAME
      },
      class_type: 'VaeGGUF'
    }
  };
}

// Native Qwen inpaint workflow using a latent noise mask.
// Node IDs:
//   41  → LoadImage               (main image)
//   93  → LoadImage               (mask image - uses MASK output)
//   88  → ImageScaleToMaxDimension (scale 1280)
//   89  → VAEEncode
//   91  → SetLatentNoiseMask
//   94–98 → normalize the alpha mask, scale it to the source, and grow it
//   70  → CLIPLoaderGGUF
//   82  → VaeGGUF
//   71  → UnetLoaderGGUF
//   67  → ModelSamplingAuraFlow
//   64  → CFGNorm
//   68  → TextEncodeQwenImageEditPlus / Positive  (image1 from scaled)
//   81  → TextEncodeQwenImageEditPlus / Negative
//   65  → KSampler
//   8   → VAEDecode
//   9   → SaveImage
function buildInpaintWorkflow({ imageFilename, maskFilename, poseReferenceFilename, faceReferenceFilename, clearMaskedLatent = false, prompt, negativePrompt, denoise, seed, steps, cfg, growMask, filenamePrefix, clipName, unetName, vaeName }) {
  const referenceFilename = faceReferenceFilename || poseReferenceFilename;
  return {
    // ── Load Image (main) ─────────────────────────────────────────────────
    '41': {
      inputs: { image: imageFilename },
      class_type: 'LoadImage'
    },

    // ── Load Image (mask - uses MASK output) ──────────────────────────────
    '93': {
      inputs: { image: maskFilename },
      class_type: 'LoadImage'
    },

    ...(referenceFilename ? {
      '99': {
        inputs: { image: referenceFilename },
        class_type: 'LoadImage'
      }
    } : {}),

    // ── Scale source and mask to identical dimensions ──────────────────────
    // The input mask is painted at the original image size. It must follow
    // exactly the same resize as the source before it is used in latent space.
    '88': {
      inputs: {
        upscale_method: 'area',
        largest_size: 896,
        image: ['41', 0]
      },
      class_type: 'ImageScaleToMaxDimension'
    },

    // LoadImage exposes its MASK output as 1 - alpha. The editor exports
    // painted pixels as opaque, so invert once here to restore the app's
    // contract: white/painted = edit, transparent = preserve.
    '98': {
      inputs: { mask: ['93', 1] },
      class_type: 'InvertMask'
    },

    '94': {
      inputs: { mask: ['98', 0] },
      class_type: 'MaskToImage'
    },

    '95': {
      inputs: {
        upscale_method: 'nearest-exact',
        largest_size: 896,
        image: ['94', 0]
      },
      class_type: 'ImageScaleToMaxDimension'
    },

    '96': {
      inputs: {
        image: ['95', 0],
        channel: 'red'
      },
      class_type: 'ImageToMask'
    },

    '97': {
      inputs: {
        mask: ['96', 0],
        expand: growMask ?? 6,
        tapered_corners: true
      },
      class_type: 'GrowMask'
    },

    // Encode the full image first, then tell the sampler exactly which latent
    // pixels may receive noise. White in the app mask means "edit here".
    '89': {
      inputs: {
        pixels: ['88', 0],
        vae: ['82', 0],
        ...(clearMaskedLatent ? { mask: ['97', 0], grow_mask_by: 0 } : {})
      },
      class_type: clearMaskedLatent ? 'VAEEncodeForInpaint' : 'VAEEncode'
    },

    '91': {
      inputs: {
        samples: ['89', 0],
        mask: ['97', 0]
      },
      class_type: 'SetLatentNoiseMask'
    },

    // ── CLIP Loader (Qwen2.5-VL) ───────────────────────────────────────────
    '70': {
      inputs: {
        clip_name: clipName || DEFAULT_CLIP_NAME,
        type: 'qwen_image'
      },
      class_type: 'CLIPLoaderGGUF'
    },

    // ── VAE Loader ─────────────────────────────────────────────────────────
    '82': {
      inputs: {
        vae_name: vaeName || DEFAULT_VAE_NAME
      },
      class_type: 'VaeGGUF'
    },

    // ── UNet Loader ───────────────────────────────────────────────────────
    '71': {
      inputs: {
        unet_name: unetName || DEFAULT_UNET_NAME
      },
      class_type: 'UnetLoaderGGUF'
    },

    // ── Model Sampling (AuraFlow + shift) ──────────────────────────────────
    '67': {
      inputs: {
        shift: 4.4,
        model: ['71', 0]
      },
      class_type: 'ModelSamplingAuraFlow'
    },

    // ── CFG Normalization ───────────────────────────────────────────────────
    '64': {
      inputs: {
        strength: 1,
        model: ['67', 0]
      },
      class_type: 'CFGNorm'
    },

    // ── Positive Prompt (with image reference from slot 2 of scaled image) ──
    '68': {
      inputs: {
        prompt: prompt,
        target_size: 896,
        clip: ['70', 0],
        vae: ['82', 0],
        // ImageScaleToMaxDimension exposes one IMAGE output: slot 0.  The
        // original graph link's *target* input is slot 2 of this text encoder;
        // it is not output slot 2 of the scale node.
        image1: ['88', 0],
        ...(referenceFilename ? { image2: ['99', 0] } : {})
      },
      class_type: 'TextEncodeQwenImageEditPlus'
    },

    // ── Negative Prompt (image1 from slot 2 of scaled image) ───────────────
    '81': {
      inputs: {
        prompt: negativePrompt || '',
        target_size: 896,
        clip: ['70', 0],
        vae: ['82', 0],
        image1: ['88', 0]
      },
      class_type: 'TextEncodeQwenImageEditPlus'
    },

    // ── KSampler ───────────────────────────────────────────────────────────
    '65': {
      inputs: {
        seed: seed,
        steps: steps,
        cfg: cfg,
        sampler_name: 'heun',
        scheduler: 'beta',
        denoise: denoise,
        model: ['64', 0],
        positive: ['68', 0],
        negative: ['81', 0],
        latent_image: ['91', 0]
      },
      class_type: 'KSampler'
    },

    // ── VAE Decode ─────────────────────────────────────────────────────────
    '8': {
      inputs: {
        samples: ['65', 0],
        vae: ['82', 0]
      },
      class_type: 'VAEDecode'
    },

    // Composite only the edited (white) region back onto the scaled original.
    // This prevents Qwen from redrawing unrelated areas outside the mask.
    '92': {
      inputs: {
        destination: ['88', 0],
        source: ['8', 0],
        x: 0,
        y: 0,
        resize_source: false,
        mask: ['97', 0]
      },
      class_type: 'ImageCompositeMasked'
    },

    // ── Save Image ─────────────────────────────────────────────────────────
    '9': {
      inputs: {
        filename_prefix: filenamePrefix,
        images: ['92', 0]
      },
      class_type: 'SaveImage'
    }
  };
}


module.exports = { buildWorkflow, buildInpaintWorkflow, parseSceneIntegration, buildInpaintPrompt, INPAINT_DEFAULT_STEPS, INPAINT_DEFAULT_CFG, DEFAULT_CLIP_NAME, DEFAULT_UNET_NAME, DEFAULT_VAE_NAME };
