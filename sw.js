// Bump VERSION on every release (keep in sync with app.js) so phones pick up the update.
const VERSION = '1.2.1';
const CACHE = 'greenpower-' + VERSION;
const DATA_CACHE = 'greenpower-history'; // kept across app updates
const ASSETS = ['./', './index.html', './styles.css', './power.js', './app.js', './bill.js', './history.js', './manifest.webmanifest',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))));
});
self.addEventListener('activate', e => { // only our own caches: other apps share the same github.io address
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('greenpower-') && k !== CACHE && k !== DATA_CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', e => { if (e.data === 'skipWaiting') self.skipWaiting(); });
// History: newest from the internet, else the last good copy.
async function history(request) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const r = await fetch(request);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    await cache.put('history', r.clone());
    return r;
  } catch (err) {
    const old = await cache.match('history');
    if (old) return old;
    throw err;
  }
}

self.addEventListener('fetch', e => { // forecasts go straight to SMARD; app.js keeps the last good one
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  if (new URL(e.request.url).pathname.endsWith('/data/history.json')) { e.respondWith(history(e.request)); return; }
  e.respondWith(caches.open(CACHE).then(c => c.match(e.request, { ignoreSearch: true })).then(r => r || fetch(e.request)));
});
