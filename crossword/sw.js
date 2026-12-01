// Keeps the game's files on the device so it opens with no connection. Version changes whenever the game changes.
const CACHE = 'crossword-5994cd47';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('crossword-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// the page asks for this on every open with a connection, so the files come back if anything cleared them
self.addEventListener('message', e => { if (e.data === 'fill') e.waitUntil(caches.open(CACHE).then(c => Promise.all(FILES.map(f => c.match(f).then(hit => hit || c.add(new Request(f, { cache: 'reload' }))))))); });
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
