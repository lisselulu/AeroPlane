// Keeps the app itself usable offline. Network first, so updates show up straight away.
// Map tiles, search and road routes are not saved and need a connection.
const CACHE = 'aero-trips-v1';
<<<<<<< HEAD
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'sample-nz.js', 'icon.svg', 'manifest.webmanifest', 'comfortaa-latin-700.woff2', 'comfortaa-latin-ext-700.woff2', 'nunito-latin-400.woff2', 'nunito-latin-700.woff2', 'nunito-latin-ext-400.woff2', 'nunito-latin-ext-700.woff2',
=======
const SHELL = ['./', 'index.html', 'style.css', 'app.js', 'sample-nz.js', 'icon.svg', 'manifest.webmanifest',
>>>>>>> 729efd5c5cd229c73a5bd97735f9d8441e959ee4
  'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js',
  'https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || (url.origin !== location.origin && url.host !== 'cdn.jsdelivr.net')) return;
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
