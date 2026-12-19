const path = require('node:path');
const fs = require('node:fs');
const qwen21 = require('../../comfy/graphs/qwen21');
const { LIMITS, clampNumber, parseSeed, generationMeta } = require('../jobs/parameters');
const execFileAsync = require('node:util').promisify(require('node:child_process').execFile);
const crypto = require('node:crypto');
const { buildWorkflow, buildInpaintWorkflow } = require('../../comfy/graphs/qwen');
const { prepareFaceUncover, compositeFaceUncover } = require('../face-uncover/face-uncover');

function installEdit({
  app, upload, COMFYUI_INPUT_DIR, COMFYUI_OUTPUT_DIR,
  APP_OUTPUT_SUBFOLDER, modelCatalog, singleComfy, jobEvents,
  finalizeAppImages, publicGenerationJob, normalizeClientJobId, createGenerationJob,
  waitForCompletion, collectOutputImages, detectFaces, gallery,
  COMFYUI_PYTHON, createFaceReference,
}) {
  let autoRegionPreparing = false;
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
          const detection = await execFileAsync(COMFYUI_PYTHON, [path.resolve(__dirname, '../../scripts', 'auto_face_region.py'), req.file.path, temporary], {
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
}

module.exports = { installEdit };
