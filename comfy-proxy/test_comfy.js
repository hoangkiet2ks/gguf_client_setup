const axios = require('axios');

const COMFYUI_BASE = 'http://127.0.0.1:8188';

async function test() {
  try {
    const res = await axios.get(`${COMFYUI_BASE}/system_stats`, { timeout: 5000 });
    console.log('ComfyUI reachable:', res.data.system?.comfyui_version);
  } catch (e) {
    console.log('Error:', e.message);
  }

  // Try /prompt endpoint (POST)
  try {
    const res = await axios.post(`${COMFYUI_BASE}/prompt`, { prompt: {} }, { timeout: 5000 });
    console.log('/prompt POST accepted:', res.data);
  } catch (e) {
    console.log('/prompt POST error:', e.response?.status, e.response?.data || e.message);
  }
}

test();
