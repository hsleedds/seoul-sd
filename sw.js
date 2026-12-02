// 앱 화면 파일을 저장해 두어 홈 화면 앱처럼 빠르게 열리게 합니다. (항상 최신 파일을 먼저 시도)
const CACHE = 'sd-v12';
const ASSETS = ['./', 'index.html', 'style.css', 'app.js', 'util.js', 'icons.js', 'kakao.js', 'unzip.js', 'api-demo.js', 'api-firebase.js',
  'firebase-config.js', 'manifest.webmanifest', 'icons/logo-256.png', 'icons/favicon-64.png', 'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('index.html')))
  );
});
