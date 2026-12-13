/* The minimum a page needs to be installable, and nothing more.
 *
 * It caches the icons and the manifest - files that only change when we publish a new one - and it
 * never touches a page. A service worker that serves a cached document is the same failure that cost
 * us a night: tokens landing on an old page whose client cannot read them, and a sign-in that looks
 * dead. So there is no HTML in this cache and no fallback that could invent one.
 */
const CACHE = 'solina-static-1';
const ASSETS = [
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-32.png',
  '/icons/favicon-16.png',
  '/manifest.json'
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  let url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  const isIcon = url.pathname.startsWith('/icons/');
  const isManifest = url.pathname === '/manifest.json';
  if (!isIcon && !isManifest) return;   /* pages, API calls, everything else: straight to the network */
  event.respondWith(
    caches.match(request).then((hit) => hit || fetch(request).then((res) => {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
      return res;
    }))
  );
});
