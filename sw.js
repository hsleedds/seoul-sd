// 앱 화면 파일을 저장해 두어 홈 화면 앱처럼 빠르게 열리게 합니다. (항상 최신 파일을 먼저 시도)
const CACHE = 'sd-v30';
const ASSETS = ['./', 'index.html', 'style.css', 'app.js', 'util.js', 'icons.js', 'kakao.js', 'unzip.js', 'zip.js', 'api-demo.js', 'api-firebase.js',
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
    fetch(req, { cache: 'no-cache' }).then((res) => { // 브라우저 임시저장을 건너뛰고 서버에 새 버전 확인
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('index.html')))
  );
});

// 새 메시지 알림 (Firebase 메시지 형식: { notification: {title, body, ...} })
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { notification: { title: '서울치대 SD', body: e.data && e.data.text() } }; }
  const n = d.notification || {};
  e.waitUntil(self.registration.showNotification(n.title || '서울치대 SD', {
    body: n.body || '새 메시지', icon: n.icon || 'icons/icon-192.png', badge: 'icons/icon-192.png', tag: n.tag || 'sd-chat', renotify: true, data: d.data || {},
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) if ('focus' in c) return c.focus();
    return clients.openWindow('./');
  }));
});
