import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.aiphoto.app',
  appName: 'AI Photo Editor',
  webDir: process.env.IMAGEGEN_STAGE === '1' ? 'node_modules/.imagegen-stage' : 'dist',
  bundledWebRuntime: false,

  android: {
    backgroundColor: '#060b16',
    // API qua Tailscale là HTTPS nên không cần cho phép nội dung hỗn hợp.
    allowMixedContent: false,
  },

  // Kết nối đến AI server (ComfyUI proxy)
  server: {
    // The UI is bundled inside the APK. API traffic is configured separately
    // in src/shared/api.js and points to the PC on the local network.
    hostname: 'localhost',
    port: 3000,
    androidScheme: 'http',
  },

  plugins: {},
};

export default config;
