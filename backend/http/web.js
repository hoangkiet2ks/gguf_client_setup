const path = require('node:path');
const fs = require('node:fs');
const express = require('express');
const multer = require('multer');

function installWeb({
  app, PROJECT_ROOT,
}) {
  const FRONTEND_DIST = path.join(PROJECT_ROOT, 'frontend', 'dist');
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
}

module.exports = { installWeb };
