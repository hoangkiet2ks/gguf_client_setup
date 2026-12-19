const path = require('node:path');
const fs = require('node:fs');
const qwen21 = require('../../comfy/graphs/qwen21');
const { LIMITS, clampNumber, parseSeed, generationMeta } = require('../jobs/parameters');
const sharp = require('sharp');
const { buildInpaintWorkflow, parseSceneIntegration, buildInpaintPrompt, INPAINT_DEFAULT_STEPS, INPAINT_DEFAULT_CFG } = require('../../comfy/graphs/qwen');
const { prepareFaceUncover, compositeFaceUncover, cropFaceReference, validatePlacement } = require('../face-uncover/face-uncover');

function installInpaint({
  app, upload, COMFYUI_INPUT_DIR, COMFYUI_OUTPUT_DIR,
  APP_OUTPUT_SUBFOLDER, modelCatalog, singleComfy, jobEvents,
  finalizeAppImages, publicGenerationJob, normalizeClientJobId, createGenerationJob,
  waitForCompletion, collectOutputImages, detectFaces, softenInpaintSeams,
}) {
  app.post('/api/face-reference/preview', upload.single('image'), async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Chọn ảnh mặt tham chiếu.' });
    try {
      const buffer = await cropFaceReference(req.file.path, COMFYUI_INPUT_DIR, detectFaces);
      const meta = await sharp(buffer).metadata();
      res.json({ image: `data:image/png;base64,${buffer.toString('base64')}`, width: meta.width, height: meta.height });
    } catch (error) { res.status(422).json({ error: error.message }); }
    finally { await fs.promises.unlink(req.file.path).catch(() => {}); }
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
   */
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
}

module.exports = { installInpaint };
