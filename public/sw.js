// E17: makes Prima 360 installable and shows a friendly page when offline.
// Deliberately caches nothing but the offline page: customer data never lands in a cache, and every
// release is picked up at once (assets are content-hashed and fetched from the network as usual).
const CACHE = 'prima360-offline-v1';
const OFFLINE = ['/offline.html', '/icons/icon-192.png', '/icons/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate') {
    e.respondWith(fetch(request).catch(() => caches.match('/offline.html')));
    return;
  }
  const url = new URL(request.url);
  if (url.origin === self.location.origin && OFFLINE.includes(url.pathname)) {
    e.respondWith(caches.match(request).then((hit) => hit ?? fetch(request)));
  }
});
