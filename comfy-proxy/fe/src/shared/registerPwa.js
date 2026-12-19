import { Capacitor } from '@capacitor/core';

// APK uses bundled Capacitor assets; dev mode must never keep a stale shell.
if (import.meta.env.PROD && !Capacitor.isNativePlatform() && window.isSecureContext && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      .catch(() => { /* Unsupported/private mode: app remains a normal website. */ });
  }, { once: true });
}
