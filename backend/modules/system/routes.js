const path = require('node:path');
const fs = require('node:fs');
const axios = require('axios');
const express = require('express');
const crypto = require('node:crypto');

function installSystem({
  app, upload, COMFYUI_BASE, COMFYUI_OUTPUT_DIR,
  APP_OUTPUT_SUBFOLDER, modelCatalog,
}) {
  app.get('/api/transfer-test', (req, res) => res.type('application/octet-stream').send(crypto.randomBytes(1024 * 1024)));
  app.post('/api/transfer-test', express.raw({ type: 'application/octet-stream', limit: '1mb' }), (req, res) => {
    res.json({ bytes: req.body?.length || 0 });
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

  // Only the process started by this package belongs to ImageGen.
  app.post('/api/shutdown', (req, res) => {
    res.json({ message: 'Đang dừng máy chủ ImageGen.' });
    setTimeout(() => process.exit(0), 500);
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
}

module.exports = { installSystem };
