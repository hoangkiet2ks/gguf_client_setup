const express = require('express');
const path = require('path');
const axios = require('axios');
const { installSecurity, loadOrCreateToken, parseOrigins } = require('./security/security');
const { createModelCatalog } = require('./modules/models/model-catalog');
const { createImageMetaStore, stripImagesMetadata } = require('./modules/gallery/image-meta');
const { generationMeta } = require('./modules/jobs/parameters');
const { buildWorkflow } = require('./comfy/graphs/qwen');

function createApp({ projectRoot: PROJECT_ROOT, env = process.env, token }) {
  const app = express();

  // ── ComfyUI connection ──────────────────────────────────────────────────────
  const COMFYUI_HOST = env.COMFYUI_HOST || '127.0.0.1';
  const COMFYUI_PORT = env.COMFYUI_PORT || '8188';
  const COMFYUI_BASE = `http://${COMFYUI_HOST}:${COMFYUI_PORT}`;
  const jobEvents = require('./modules/jobs/job-events').createJobEvents({ base: COMFYUI_BASE });
  const comfyClient = axios.create({ baseURL: COMFYUI_BASE, timeout: 10000 });
  const upscale = require('./modules/jobs/omni-upscale').omniUpscale(path.join(PROJECT_ROOT, 'data', 'omni-upscale.json'), comfyClient);
  const singleComfy = require('./modules/jobs/single-job').singleJob(comfyClient, upscale.prepare);

  const COMFYUI_ROOT = path.resolve(env.COMFYUI_ROOT || (env.COMFYUI_INPUT_DIR ? path.dirname(env.COMFYUI_INPUT_DIR) : path.join(PROJECT_ROOT, 'ComfyUI')));
  const COMFYUI_INPUT_DIR = path.resolve(env.COMFYUI_INPUT_DIR || path.join(COMFYUI_ROOT, 'input'));
  const COMFYUI_OUTPUT_DIR = path.resolve(env.COMFYUI_OUTPUT_DIR || path.join(COMFYUI_ROOT, 'output'));
  const APP_OUTPUT_SUBFOLDER = 'app';
  const COMFYUI_PYTHON = env.COMFYUI_PYTHON || path.join(path.dirname(COMFYUI_ROOT), 'python_embeded', 'python.exe');

  // ── Middleware ──────────────────────────────────────────────────────────────
  // Bảo mật đứng trước mọi route: CORS theo danh sách, chặn origin lạ, bắt buộc mã truy cập.
  const APP_TOKEN = token || loadOrCreateToken(path.join(PROJECT_ROOT, '.env'));
  installSecurity(app, { token: APP_TOKEN, extraOrigins: parseOrigins(env.ALLOWED_ORIGINS) });
  jobEvents.install(app);
  app.use(express.json({ limit: '1mb' }));
  upscale.install(app);
  const modelCatalog = createModelCatalog(COMFYUI_ROOT, { root21: env.IMAGEGEN_21_ROOT });
  const imageMeta = createImageMetaStore(path.join(PROJECT_ROOT, 'data', 'image-meta.json'));
  // Mặc định xóa prompt/workflow nhúng trong ảnh do app tạo. Đặt STRIP_IMAGE_METADATA=false để tắt.
  const STRIP_IMAGE_METADATA = env.STRIP_IMAGE_METADATA !== 'false';
  async function finalizeAppImages(images, meta) {
    if (STRIP_IMAGE_METADATA) await stripImagesMetadata(images);
    await imageMeta.record(images.map(image => image.filename), meta);
    return images;
  }

  const { upload } = require('./http/upload').createUpload({ COMFYUI_INPUT_DIR });
  const history = require('./comfy/history').createHistory({ COMFYUI_BASE, COMFYUI_OUTPUT_DIR });
  const faces = require('./modules/face-uncover/reference').createFaceTools({ COMFYUI_ROOT, COMFYUI_PYTHON, COMFYUI_INPUT_DIR });
  const blend = require('./modules/inpaint/blend').createBlender(faces);
  const jobs = require('./modules/jobs/generation').installJobs({
    app, COMFYUI_BASE, COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER, jobEvents, ...history,
  });
  require('./modules/prompt-intent/routes').installPromptRoutes({ app });

  const dataDir = name => path.join(PROJECT_ROOT, 'data', name);
  const galleryDir = path.join(COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER);
  const gallery = require('./modules/gallery/gallery-service').installGallery(app, galleryDir, dataDir('gallery-albums.json'), {
    imageMeta,
    thumbDir: dataDir('thumbs'),
    cropsRoot: dataDir('studio-crops'),
    chatgptRoot: dataDir('chatgpt-images'),
  });
  const batch = require('./modules/batch/batch-service').installBatch(app, {
    root: dataDir('batch'), inputDir: COMFYUI_INPUT_DIR,
    galleryDir, resolveGallery: gallery.resolveImage,
    validateModel: name => modelCatalog.resolve('unet', name), buildWorkflow, clientId: jobEvents.clientId,
    comfy: singleComfy,
    finalize: async (images, item) => {
      await finalizeAppImages(images, generationMeta({ ...item.config, seed: item.seed, cfg: 1, feature: 'batch' }));
      jobEvents.publish({ type: 'job', id: item.id, promptId: item.promptId });
    },
  });
  require('./modules/chatgpt/chatgpt-images').installChatgptImages(app, { root: dataDir('chatgpt-images'), imageMeta });
  require('./modules/studio/studio-service').installStudio(app, { galleryRoot: galleryDir, cropsRoot: dataDir('studio-crops'), imageMeta });
  const chatService = require('./modules/chat/chat-service').installChat(app, {
    isTrashed: gallery.trash.hidden,
    root: dataDir('chats'),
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


  const generation = {
    app, upload, COMFYUI_INPUT_DIR, COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER,
    modelCatalog, singleComfy, jobEvents, finalizeAppImages, ...jobs, ...history, ...faces,
  };
  require('./modules/edit/routes').installEdit({ ...generation, gallery, COMFYUI_PYTHON });
  require('./modules/inpaint/routes').installInpaint({ ...generation, ...blend });
  require('./modules/system/routes').installSystem({ app, upload, COMFYUI_BASE, COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER, modelCatalog });
  require('./http/web').installWeb({ app, PROJECT_ROOT });

  function startWorkers() {
    gallery.trash.start(chatService);
    batch.start();
    jobEvents.start();
  }
  return { app, startWorkers, comfyUrl: COMFYUI_BASE };
}

module.exports = { createApp };
