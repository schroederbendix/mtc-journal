/* PROJECT UNSTOPPABLE service worker: opens offline. Bump VERSION (and ?v= in the html files) on every change. */
const VERSION = 'unstoppable-v1';
const SHELL = ['./', './index.html', './app.css', './core.js', './app.js', './config.js', './manifest.webmanifest', './icon-192.png', './apple-touch-icon.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
// only this app's old copies: the 1:1 journal keeps its own cache on the same address
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('unstoppable-') && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if(req.method !== 'GET' || url.origin !== location.origin || url.pathname.endsWith('/coach.html')) return;
  e.respondWith(fetch(req.url, {cache: 'no-cache', credentials: 'same-origin'}).then(res => {
    // saved without ?p=CODE
    if(res.ok){ const copy = res.clone(); caches.open(VERSION).then(c => c.put(url.origin + url.pathname, copy)).catch(() => {}); }
    return res;
  }).catch(() => caches.open(VERSION).then(c => c.match(url.origin + url.pathname)).then(r => r || (req.mode === 'navigate' ? caches.open(VERSION).then(c => c.match('./index.html')) : Response.error()))));
});
