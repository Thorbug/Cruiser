'use strict';

const cachePrefix = 'cruiser-offline:' + self.registration.scope + ':';
const cacheName = cachePrefix + 'route-1';
const indexURL = new URL('./index.html', self.registration.scope).href;
const offlineAssets = new Set([
  './index.html', './style.css?v=route-1', './vendor/leaflet.css',
  './vendor/leaflet.js', './xlsx.js?v=route-1', './route-map.js?v=route-1',
  './app.js?v=route-1', './manifest.webmanifest'
].map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll([...offlineAssets].map(url => new Request(url, { cache: 'reload' })))
  ));
});
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(cachePrefix) && key !== cacheName)
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  const scope = new URL(self.registration.scope);
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (event.request.mode === 'navigate' &&
      (url.pathname === scope.pathname || url.href.split('?')[0] === indexURL)) {
    event.respondWith(fetch(event.request).catch(async () => (await caches.open(cacheName)).match(indexURL)));
  } else if (offlineAssets.has(url.href)) {
    event.respondWith((async () => {
      const cache = await caches.open(cacheName);
      return (await cache.match(event.request)) || fetch(event.request);
    })());
  }
});
