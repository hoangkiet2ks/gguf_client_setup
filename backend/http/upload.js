const path = require('node:path');
const multer = require('multer');
const crypto = require('node:crypto');

function createUpload({
  COMFYUI_INPUT_DIR,
}) {
  // ── File upload (stores into ComfyUI input folder) ─────────────────────────
  const upload = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, COMFYUI_INPUT_DIR);
      },
      filename: (req, file, cb) => {
        // Tên ngẫu nhiên: không giữ tên file gốc từ điện thoại (có thể chứa thông tin cá nhân).
        const ext = path.extname(file.originalname).toLowerCase();
        cb(null, `upload_${Date.now()}_${crypto.randomUUID().slice(0, 8)}${ext}`);
      }
    }),
    limits: { fileSize: 50 * 1024 * 1024, files: 5, fields: 60, fieldSize: 1024 * 1024 }, // 50 MB/ảnh
    fileFilter: (req, file, cb) => {
      const allowed = /\.(png|jpg|jpeg|webp|bmp)$/i;
      if (allowed.test(file.originalname)) cb(null, true);
      else cb(new Error('Only image files (png/jpg/webp/bmp) are allowed'));
    }
  });
  return { upload };
}

module.exports = { createUpload };
