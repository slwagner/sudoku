// Builds the installable copy (pwa/): game.html wrapped as a full document, plus manifest, service worker and icons.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const dir = __dirname, out = path.join(dir, 'pwa');
fs.mkdirSync(out, { recursive: true });
const src = fs.readFileSync(path.join(dir, 'game.html'), 'utf8');
const cut = src.indexOf('<div class="app"');
const head = src.slice(0, cut).replace('<meta name="claude:viewport-fit-sides" content="cover">\n', '');
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Bips">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta name="theme-color" content="#a9b6cc" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#070d1e" media="(prefers-color-scheme: dark)">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="icon" href="icon-180.png">
<style>:root{padding:env(safe-area-inset-top,0px) 0 env(safe-area-inset-bottom,0px)}</style>
${head}</head>
<body>
${src.slice(cut)}</body>
</html>
`;
(async () => {
  const b = await chromium.launch();
  const pip = (x, y) => `<circle cx="${x}" cy="${y}" r="4.6" fill="#15254a"/>`;
  for (const s of [180, 512]) {
    const p = await b.newPage({ viewport: { width: s, height: s } });
    await p.setContent(`<body style="margin:0"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${s}" height="${s}"><rect width="100" height="100" fill="#1b2c5a"/><g transform="rotate(-12 50 50)"><rect x="14" y="31" width="72" height="38" rx="7" fill="#f4edde" stroke="#b9ab8b" stroke-width="1.5"/><line x1="50" y1="33" x2="50" y2="67" stroke="#b9ab8b" stroke-width="1.5"/>${pip(24, 41)}${pip(32, 50)}${pip(40, 59)}${pip(60, 41)}${pip(76, 59)}</g></svg>`);
    await p.screenshot({ path: path.join(out, `icon-${s}.png`) });
  }
  await b.close();
  fs.writeFileSync(path.join(out, 'index.html'), html);
  fs.writeFileSync(path.join(out, 'manifest.webmanifest'), JSON.stringify({
    name: 'Bips', short_name: 'Bips', start_url: './', scope: './', display: 'standalone',
    background_color: '#a9b6cc', theme_color: '#a9b6cc',
    icons: [{ src: 'icon-180.png', sizes: '180x180', type: 'image/png' }, { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }]
  }, null, 2));
  const version = require('crypto').createHash('sha1').update(html).digest('hex').slice(0, 8);
  fs.writeFileSync(path.join(out, 'sw.js'), `// Keeps the game's files on the device so it opens with no connection. Version changes whenever the game changes.
const CACHE = 'bips-${version}';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('bips-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(hit => hit || fetch(e.request)));
});
`);
  console.log('built', version);
})();
