// Builds crossword.html (one file: game.html with the puzzles inlined) and the installable copy (pwa/): a full HTML document plus manifest, service worker and icons.
// Puzzles come from puzzles/grids.json (made by make/fill.js) and puzzles/clues.js (written by hand). The build stops if any entry has no clue.
const fs = require('fs'), path = require('path');
const dir = __dirname, out = path.join(dir, 'pwa');
const grids = JSON.parse(fs.readFileSync(path.join(dir, 'puzzles', 'grids.json'), 'utf8')), clues = require('./puzzles/clues.js');
const missing = new Set();
const puzzles = grids.map(g => {
  const words = [], n = g.n;
  for (const line of [...g.rows, ...g.rows.map((_, c) => g.rows.map(r => r[c]).join(''))]) for (const w of line.split('#')) if (w.length > 1) words.push(w);
  const own = {}; for (const w of words) { if (!clues[w]) missing.add(w); own[w] = clues[w]; }
  return { id: g.id, n, rows: g.rows, clues: own };
});
if (missing.size) { console.error('no clue for: ' + [...missing].join(' ')); process.exit(1); }
const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
const src = fs.readFileSync(path.join(dir, 'game.html'), 'utf8').replace('/*PUZZLES*/[]', () => JSON.stringify(puzzles)).replace('__BUILD__', stamp);
fs.writeFileSync(path.join(dir, 'crossword.html'), src);
const cut = src.indexOf('<div class="app">');
const head = src.slice(0, cut).replace('<meta name="claude:viewport-fit-sides" content="cover">\n', '');
const body = src.slice(cut);
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Crossword">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="theme-color" content="#edf0f5" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#10141b" media="(prefers-color-scheme: dark)">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="icon" href="icon-180.png">
<style>:root{padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}body{margin:0}[hidden]{display:none!important}</style>
${head}</head>
<body>
${body}</body>
</html>
`;
fs.writeFileSync(path.join(out, 'index.html'), html);
fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
  name: 'Crossword', short_name: 'Crossword', start_url: './', scope: './', display: 'standalone',
  background_color: '#edf0f5', theme_color: '#edf0f5',
  icons: [{ src: 'icon-180.png', sizes: '180x180', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }]
}, null, 2));
const h = require('crypto').createHash('sha1').update(html);
for (const f of ['manifest.webmanifest', 'icon-180.png', 'icon-512.png']) h.update(fs.readFileSync(path.join(out, f)));
const version = h.digest('hex').slice(0, 8);
fs.writeFileSync(path.join(out, 'sw.js'), `// Keeps the game's files on the device so it opens with no connection. Version changes whenever the game changes.
const CACHE = 'crossword-${version}';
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
`);
console.log('built', puzzles.length, 'puzzles', version, stamp);
