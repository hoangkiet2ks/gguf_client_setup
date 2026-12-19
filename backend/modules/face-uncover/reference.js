const path = require('node:path');
const sharp = require('sharp');
const execFileAsync = require('node:util').promisify(require('node:child_process').execFile);

function createFaceTools({
  COMFYUI_ROOT, COMFYUI_PYTHON, COMFYUI_INPUT_DIR,
}) {
  const FACE_DETECTOR_SCRIPT = path.resolve(__dirname, '../../scripts/detect_faces.py');
  async function detectFaces(imagePath) {
    const { stdout } = await execFileAsync(COMFYUI_PYTHON, [FACE_DETECTOR_SCRIPT, imagePath], {
      windowsHide: true,
      timeout: 30000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, COMFYUI_ROOT }
    });
    const result = JSON.parse(stdout);
    return Array.isArray(result.faces) ? result.faces : [];
  }

  async function createFaceReference(sourcePath) {
    const faces = await detectFaces(sourcePath);
    if (faces.length === 0) return null;

    // In a multi-person image, use the largest face as the primary subject.
    const face = faces.sort((a, b) => ((b.x2 - b.x1) * (b.y2 - b.y1)) - ((a.x2 - a.x1) * (a.y2 - a.y1)))[0];
    const metadata = await sharp(sourcePath).metadata();
    if (!metadata.width || !metadata.height) throw new Error('Cannot read source image dimensions');

    const faceWidth = face.x2 - face.x1;
    const faceHeight = face.y2 - face.y1;
    const left = Math.max(0, Math.floor(face.x1 - faceWidth * 0.35));
    const top = Math.max(0, Math.floor(face.y1 - faceHeight * 0.50));
    const right = Math.min(metadata.width, Math.ceil(face.x2 + faceWidth * 0.35));
    const bottom = Math.min(metadata.height, Math.ceil(face.y2 + faceHeight * 0.30));
    const width = right - left;
    const height = bottom - top;
    if (width < 16 || height < 16) return null;

    const filename = `face_reference_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.png`;
    await sharp(sourcePath).extract({ left, top, width, height }).png().toFile(path.join(COMFYUI_INPUT_DIR, filename));
    return filename;
  }
  return { detectFaces, createFaceReference };
}

module.exports = { createFaceTools };
