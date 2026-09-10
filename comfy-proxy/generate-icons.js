const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

const srcImage = 'C:\\Users\\Admin\\.cursor\\projects\\h-AI-Backup-SeverAi/assets/c__Users_Admin_AppData_Roaming_Cursor_User_workspaceStorage_258d37e329943e629e972e6045a18f42_images_image-2660ff61-8840-4ef6-b5d2-44f0873f1a29.png';
const resBase = 'H:/AI_Backup/SeverAi/comfy-proxy/client/android/app/src/main/res';

const densities = [
  { name: 'mipmap-mdpi',    size: 48  },
  { name: 'mipmap-hdpi',    size: 72  },
  { name: 'mipmap-xhdpi',   size: 96  },
  { name: 'mipmap-xxhdpi',  size: 144 },
  { name: 'mipmap-xxxhdpi', size: 192 },
];

async function main() {
  const meta = await sharp(srcImage).metadata();
  const minDim = Math.min(meta.width, meta.height);
  const cx = Math.floor((meta.width - minDim) / 2);
  const cy = Math.floor((meta.height - minDim) / 2);

  for (const { name, size } of densities) {
    const dir = path.join(resBase, name);
    fs.mkdirSync(dir, { recursive: true });
    const buf = await sharp(srcImage)
      .extract({ left: cx, top: cy, width: minDim, height: minDim })
      .resize(size, size)
      .png()
      .toBuffer();
    fs.writeFileSync(path.join(dir, 'ic_launcher.png'), buf);
    fs.writeFileSync(path.join(dir, 'ic_launcher_round.png'), buf);
    console.log(`OK: ${name} (${size}x${size})`);
  }
  console.log('\nDone!');
}

main().catch(console.error);
