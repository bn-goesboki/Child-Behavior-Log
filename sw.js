// Behavior Log service worker: cache the app shell and its libraries so it opens offline once visited.
const CACHE = 'behavior-log-0.7.1';
const SHELL = ['./index.html', './manifest.webmanifest', './icon.svg', 'https://unpkg.com/react@18.3.1/umd/react.production.min.js', 'https://unpkg.com/react-dom@18.3.1/umd/react-dom.production.min.js', 'https://unpkg.com/prop-types@15.8.1/prop-types.min.js', 'https://unpkg.com/recharts@2.12.7/umd/Recharts.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || !(u.origin === self.location.origin || u.hostname === 'unpkg.com')) return;   // API calls are never cached
  const own = u.origin === self.location.origin;
  const fromNet = () => fetch(e.request).then(res => { if (res.ok) caches.open(CACHE).then(c => c.put(e.request, res.clone())); return res; });
  const fromCache = () => caches.match(e.request, { ignoreSearch: own });
  e.respondWith(own ? fromNet().catch(() => fromCache()) : fromCache().then(r => r || fromNet()));   // own files: network first so a new version shows at once; libraries: cache first
});
