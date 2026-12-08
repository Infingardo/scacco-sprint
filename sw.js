const CACHE = 'scacco-sprint-v23';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './icon.svg',
  './master.css', './master.js?v=23', './board-tools.js?v=23', './master-data.json', './vendor/chess.js',
  './engine/stockfish-19-lite-single.js', './engine/stockfish-19-lite-single.wasm',
  './vendor/fonts/archivo-italic-latin-ext.woff2', './vendor/fonts/archivo-italic-latin.woff2',
  './vendor/fonts/archivo-latin-ext.woff2', './vendor/fonts/archivo-latin.woff2',
  './vendor/fonts/noto-sans-symbols-2-symbols.woff2'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS.map(path => new Request(path,{cache:'reload'})))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith('scacco-sprint-') && key !== CACHE)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const sdk = url.origin === 'https://cdn.jsdelivr.net' && url.pathname.startsWith('/npm/') && url.pathname.endsWith('/+esm');
  if (url.origin !== location.origin && !sdk) return;
  const navigation = request.mode === 'navigate';
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (!navigation) {
      const cached = await cache.match(request);
      if (cached) return cached;
    }
    try {
      const response = await fetch(request, {cache:'no-cache'});
      if (sdk && response.ok) await cache.put(request,response.clone());
      return response;
    } catch (error) {
      const offline = await cache.match(request) || (navigation && await cache.match('./index.html'));
      return offline || Response.error();
    }
  })());
});
