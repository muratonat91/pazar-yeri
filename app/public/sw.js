// Uygulama gibi kurulum: ozetli dosyalar onbellekten, sayfa once agdan gelir. API yanitlari hic saklanmaz.
const C = 'pz-1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== C && x.startsWith('pz-')).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(self.registration.scope) || u.pathname.includes('/api/')) return;
  const keep = async (r) => { if (r.ok) (await caches.open(C)).put(e.request, r.clone()); return r; };
  if (/\/assets\//.test(u.pathname)) e.respondWith(caches.match(e.request).then((x) => x || fetch(e.request).then(keep)));
  else if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then(keep).catch(() => caches.match(e.request).then((x) => x || new Response('<meta charset="utf-8"><meta name="viewport" content="width=device-width"><p style="font:18px sans-serif;padding:24px">İnternet bağlantısı yok. Bağlanınca sayfayı yenileyin.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } }))));
});
