const FormData = require('form-data');
const fs = require('fs');
const path = require('path');

const imagePath = 'H:\\AI_Backup\\ComfyUI_windows_portable\\ComfyUI\\input\\(16).jpg';
const fileName = path.basename(imagePath);

async function test() {
  const form = new FormData();
  form.append('image', fs.createReadStream(imagePath), {
    filename: fileName,
    contentType: 'image/jpeg',
  });
  form.append('prompt', 'a beautiful sunset over the ocean');
  form.append('denoise', '0.7');
  form.append('steps', '4');

  console.log('Sending to http://localhost:3000/api/edit...');
  console.log('Image:', fileName);

  const t0 = Date.now();
  const http = require('http');
  const axios = require('axios');

  try {
    const res = await axios.post('http://localhost:3000/api/edit', form, {
      headers: form.getHeaders(),
      timeout: 120000,
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
    });
    console.log('Response status:', res.status);
    console.log('Done in', Date.now() - t0 + 'ms');
  } catch (e) {
    const elapsed = Date.now() - t0;
    console.log('Error after', elapsed + 'ms:');
    console.log('Status:', e.response?.status);
    console.log('Data:', JSON.stringify(e.response?.data) || e.message);
  }
}

test();
