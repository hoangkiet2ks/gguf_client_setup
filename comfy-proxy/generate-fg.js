const sharp = require('sharp');
const path = require('path');
const fs = require('fs');

const srcImage = 'C:\\Users\\Admin\\.cursor\\projects\\h-AI-Backup-SeverAi/assets/c__Users_Admin_AppData_Roaming_Cursor_User_workspaceStorage_258d37e329943e629e972e6045a18f42_images_image-2660ff61-8840-4ef6-b5d2-44f0873f1a29.png';
const resBase = 'H:/AI_Backup/SeverAi/comfy-proxy/client/android/app/src/main/res';

async function main() {
  const meta = await sharp(srcImage).metadata();
  const minDim = Math.min(meta.width, meta.height);
  const cx = Math.floor((meta.width - minDim) / 2);
  const cy = Math.floor((meta.height - minDim) / 2);

  const squareBuf = await sharp(srcImage)
    .extract({ left: cx, top: cy, width: minDim, height: minDim })
    .resize(432, 432)
    .png()
    .toBuffer();

  // 1. Write foreground PNG to mipmap-anydpi-v26
  const adaptiveDir = path.join(resBase, 'mipmap-anydpi-v26');
  fs.mkdirSync(adaptiveDir, { recursive: true });
  fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher_fg.png'), squareBuf);
  console.log(`OK: mipmap-anydpi-v26/ic_launcher_fg.png`);

  // 2. Layer-list drawable: references mipmap PNG
  const drawableDir = path.join(resBase, 'drawable');
  fs.mkdirSync(drawableDir, { recursive: true });
  const drawableXML = `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item android:drawable="@mipmap-anydpi-v26/ic_launcher_fg.png"/>
</layer-list>`;
  fs.writeFileSync(path.join(drawableDir, 'ic_launcher_foreground.xml'), drawableXML);
  console.log('OK: drawable/ic_launcher_foreground.xml (layer-list)');

  // 3. Adaptive icon XML: references drawable (without .png extension)
  const adaptiveIcon = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@drawable/ic_launcher_foreground"/>
</adaptive-icon>`;
  fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher.xml'), adaptiveIcon);
  fs.writeFileSync(path.join(adaptiveDir, 'ic_launcher_round.xml'), adaptiveIcon);
  console.log('OK: mipmap-anydpi-v26/ adaptive icons');

  // 4. Color resource
  const bgColor = `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">#5C7A5E</color>
</resources>`;
  fs.writeFileSync(path.join(resBase, 'values', 'ic_launcher_background.xml'), bgColor);

  console.log('\nDone!');
}

main().catch(console.error);
