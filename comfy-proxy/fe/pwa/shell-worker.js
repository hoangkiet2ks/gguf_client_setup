/* Replaced at build time with an exact allowlist: never cache arbitrary URLs. */
const SHELL_FILES = __SHELL_FILES__;
const CACHE_NAME = '__SHELL_CACHE__';
const allowed = new Set(SHELL_FILES);
self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      await cache.addAll(SHELL_FILES.map(url => new Request(url, { cache: 'reload', credentials: 'omit' })));
    } catch (error) { await caches.delete(CACHE_NAME); throw error; }
  })());
  // No skipWaiting: never replace the shell while a user is editing/uploading.
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('imagegen-shell-') && name !== CACHE_NAME) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  // APIs, tokens, remote fonts, user images/blobs and non-GETs bypass SW entirely.
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.search ||
      url.pathname === '/api' || url.pathname.startsWith('/api/') || request.headers.has('authorization')) return;
  if (!allowed.has(url.pathname)) return;
  const navigation = request.mode === 'navigate' && (url.pathname === '/' || url.pathname === '/index.html');
  if (navigation) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request, { cache: 'no-store' });
        if (response.ok) return response;
      } catch { /* offline: only the build-time shell, never prior API data */ }
      return (await caches.open(CACHE_NAME)).match('/index.html');
    })());
  } else {
    event.respondWith((async () => (await (await caches.open(CACHE_NAME)).match(url.pathname)) || fetch(request))());
  }
});
