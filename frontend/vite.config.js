import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import shellPlugin from './pwa/shellPlugin.mjs';

export default defineConfig({
  plugins: [react(), shellPlugin()],
  build: { outDir: process.env.IMAGEGEN_STAGE === '1' ? 'node_modules/.imagegen-stage' : 'dist' },
  server: {
    port: 5173,
    strictPort: true,
    // Tailscale Serve forwards the HTTPS hostname to this local-only Vite
    // server. Allow that Host header so a second Tailnet device is not
    // rejected with Vite's default 403 protection.
    allowedHosts: process.env.IMAGEGEN_WEB_HOST ? [process.env.IMAGEGEN_WEB_HOST] : [],
    // Proxy /api/* requests to the Express proxy server during development
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5174',
        changeOrigin: true,
        secure: false,
      },
    },
  },
});
