const fs = require('node:fs');
const {parse} = require('dotenv');
const q = require('./workflows/qwen21');

async function read(url, headers) {
  const r = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!r.ok) throw Error(url + ' HTTP ' + r.status);
  return r.json();
}

async function check() {
  const omni = !!process.env.IMAGEGEN_21_ROOT;
  if (omni) {
    if (!q.ready(process.env.IMAGEGEN_21_ROOT)) throw Error('Thieu file model Qwen 2.1');
    const nodes = [
      ['UnetLoaderGGUF', 'unet_name', q.UNET], ['CLIPLoader', 'clip_name', q.CLIP],
      ['VAELoader', 'vae_name', q.VAE], ['LoraLoaderModelOnly', 'lora_name', q.LORA],
      ['TextEncodeQwenImage21'], ['QwenImage21Cache']
    ];
    for (const [name, key, file] of nodes) {
      const node = (await read('http://127.0.0.1:8188/object_info/' + name))[name];
      if (!node || (key && !node.input.required[key][0].includes(file))) {
        throw Error('ComfyUI thieu ' + name + ' ' + (file || ''));
      }
    }
  }
  const env = fs.existsSync('.env') ? parse(fs.readFileSync('.env')) : {};
  const token = process.env.APP_TOKEN || env.APP_TOKEN;
  const models = await read('http://127.0.0.1:5174/api/models', token ? { Authorization: 'Bearer ' + token } : {});
  if (!models.unet?.length || models.unet.some(m => m.name === q.UNET) !== omni) {
    throw Error('Backend dang chay khac cau hinh. Khi het tac vu, chay TAT_TOAN_BO_AI.bat roi mo lai.');
  }
  console.log('      API OK: ' + (omni ? q.UNET : models.unet[0].name));
}
check().catch(e => { console.error(e.message); process.exitCode = 1; });
