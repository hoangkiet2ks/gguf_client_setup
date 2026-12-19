// Danh sách model lấy trực tiếp từ thư mục của ComfyUI (chỉ đọc).
// Thả model mới vào thư mục là dùng được ngay: cache chỉ giữ vài giây.
const fs = require('fs');
const path = require('path');
const qwen21 = require('../../comfy/graphs/qwen21');

const MODEL_EXTENSIONS = /\.gguf$/i;

function createModelCatalog(comfyuiRoot, { ttlMs = 5000, log = console, root21 = process.env.IMAGEGEN_21_ROOT } = {}) {
  let cache = null;
  let cachedAt = 0;

  const listFiles = subDir => {
    const dir = path.join(comfyuiRoot, 'models', subDir);
    try {
      if (!fs.existsSync(dir)) return [];
      return fs.readdirSync(dir).filter(name => MODEL_EXTENSIONS.test(name)).sort((a, b) => a.localeCompare(b));
    } catch (error) {
      log.warn(`[MODELS] Không đọc được ${subDir}: ${error.message}`);
      return [];
    }
  };

  function list() {
    if (cache && Date.now() - cachedAt < ttlMs) return cache;
    cache = { unet: listFiles('unet'), clip: listFiles('clip'), vae: listFiles('vae') };
    cache.unet = cache.unet.filter(name => name !== qwen21.UNET);
    if (qwen21.ready(root21)) cache.unet.unshift(qwen21.UNET);
    cachedAt = Date.now();
    return cache;
  }

  // Trả về tên model hợp lệ hoặc undefined (dùng model mặc định); ném lỗi 400 nếu tên lạ.
  function resolve(kind, value) {
    if (value === undefined || value === null || value === '') return undefined;
    const name = String(value);
    if (list()[kind].includes(name)) return name;
    cache = null; // Có thể model vừa được thêm: quét lại một lần trước khi từ chối.
    if (list()[kind].includes(name)) return name;
    throw Object.assign(new Error(`Không tìm thấy model ${kind}: ${name}`), { status: 400 });
  }

  function resolveAll({ unetName, clipName, vaeName }) {
    if (unetName === qwen21.UNET) {
      return { unetName: resolve('unet', unetName), clipName: qwen21.CLIP, vaeName: qwen21.VAE };
    }
    return { unetName: resolve('unet', unetName), clipName: resolve('clip', clipName), vaeName: resolve('vae', vaeName) };
  }

  return { list, resolve, resolveAll };
}

module.exports = { createModelCatalog };
