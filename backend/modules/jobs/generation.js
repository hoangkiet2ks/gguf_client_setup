const path = require('node:path');
const axios = require('axios');

function installJobs({
  app, COMFYUI_BASE, COMFYUI_OUTPUT_DIR, APP_OUTPUT_SUBFOLDER,
  waitForCompletion, collectOutputImages, jobEvents,
}) {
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
  return { publicGenerationJob, normalizeClientJobId, createGenerationJob };
}

module.exports = { installJobs };
