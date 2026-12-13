/* The worker exists for two reasons, and both are about him seeing what we published.
 *
 * One: a publish must be visible on the next load. GitHub Pages answers our pages with
 * cache-control: max-age=600 and we cannot change that header, so a browser can hold a ten-minute-old
 * document - the stale logo, the stale gate, the stale list. This worker fetches every page from the
 * network with the HTTP cache bypassed, so what he loads is the file that is serving, not the copy his
 * browser remembered.
 *
 * Two: an offline tap should still land somewhere. The copy that was just fetched is kept, and it is
 * used only when the network itself fails. That is the one case where a remembered page beats no page
 * at all.
 *
 * The static files - icons and the manifest - change only when we publish a new one, so they are
 * served from the cache first. There is no HTML in that cache.
 *
 * The version string is part of every cache name: a new worker deletes what the last one kept, so a
 * deploy cannot leave an old document behind, and skipWaiting plus clients.claim mean the new worker
 * takes over on the next load instead of waiting for every tab to close.
 */
// solina-4: the shell a cold open landed on was the account page, because the page copy this worker kept
// from the previous build had no capture screen in it. The version is part of every cache name, so
// bumping it is what makes the next load fetch the new shell instead of the remembered one.
const VERSION = 'solina-4';
const STATIC_CACHE = VERSION + '-static';
const PAGE_CACHE = VERSION + '-pages';
const ASSETS = [
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  '/icons/apple-touch-icon.png',
  '/icons/favicon-32.png',
  '/icons/favicon-16.png',
  '/manifest.json'
];

const OFFLINE = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8">'
  + '<meta name="viewport" content="width=device-width,initial-scale=1"><title>سولينا</title></head>'
  + '<body style="margin:0;background:#FCFCF9;color:#3A322F;font:16px/1.7 system-ui,-apple-system,Segoe UI,sans-serif;text-align:center;padding:56px 24px">'
  + '<p style="font-size:17px;margin:0 0 8px">مفيش نت دلوقتي.</p>'
  + '<p style="color:#8B8885;font-size:14px;margin:0">اتأكد من الاتصال وجرّب تاني.</p>'
  + '</body></html>';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then((cache) => cache.addAll(ASSETS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.indexOf(VERSION + '-') !== 0).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function offlineResponse() {
  return new Response(OFFLINE, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

/* Network first, HTTP cache bypassed, and the answer is kept only for the day the network is gone. */
async function freshDocument(request) {
  try {
    const response = await fetch(request, { cache: 'no-store' });
    if (response && response.ok) {
      const copy = response.clone();
      caches.open(PAGE_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
    }
    return response;
  } catch (error) {
    const remembered = await caches.match(request, { cacheName: PAGE_CACHE });
    return remembered || offlineResponse();
  }
}

async function cachedAsset(request) {
  const hit = await caches.match(request, { cacheName: STATIC_CACHE });
  if (hit) return hit;
  const response = await fetch(request, { cache: 'no-store' });
  if (response && response.ok) {
    const copy = response.clone();
    caches.open(STATIC_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate' || request.destination === 'document') {
    event.respondWith(freshDocument(request));
    return;
  }
  if (ASSETS.indexOf(url.pathname) !== -1) {
    event.respondWith(cachedAsset(request));
  }
});
