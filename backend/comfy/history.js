const path = require('node:path');
const fs = require('node:fs');
const axios = require('axios');

function createHistory({
  COMFYUI_BASE, COMFYUI_OUTPUT_DIR,
}) {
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

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
  return { waitForCompletion, collectOutputImages };
}

module.exports = { createHistory };
