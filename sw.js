// עבודה בלי אינטרנט: הקבצים נשמרים במטמון. קודם מנסים רשת, ואם אין – מהמטמון. תמונות מוצפנות: קודם מהמטמון.
const C = 'mk-v1';
self.addEventListener('install', (e) => { self.skipWaiting(); e.waitUntil(caches.open(C).then((c) => c.addAll(['./', 'index.html', 'style.css', 'app.js', 'data.bin', 'lock.json', 'manifest.json', 'icon-192.png']).catch(() => {}))); });
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  const key = u.pathname.endsWith('/') ? './' : u.pathname.split('/').pop();
  if (u.pathname.includes('/i/')) {
    e.respondWith(caches.match(e.request).then((r) => r || fetch(e.request).then((res) => { const cl = res.clone(); caches.open(C).then((c) => c.put(e.request, cl)); return res; })));
    return;
  }
  e.respondWith(fetch(e.request).then((res) => { if (res.ok) { const cl = res.clone(); caches.open(C).then((c) => c.put(key, cl)); } return res; })
    .catch(() => caches.match(key).then((r) => r || caches.match(e.request, { ignoreSearch: true }))));
});
