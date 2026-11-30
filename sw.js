// Marion Map service worker: app shell offline, map tiles cached as you browse
const VERSION = '1.0.3';
const SHELL = `mm-shell-${VERSION}`;
const DATA = 'mm-data';
const DL = 'mm-tiles-dl';
const RT = 'mm-tiles-rt';
const RT_MAX = 6000;
const TILE_HOSTS = ['server.arcgisonline.com', 'basemap.nationalmap.gov', 'gis.mississippi.edu', 'hazards.fema.gov'];

const SHELL_FILES = [
  './', 'index.html', 'manifest.webmanifest',
  'css/app.css',
  'js/app.js', 'js/config.js', 'js/util.js', 'js/store.js', 'js/ui.js', 'js/parcels.js',
  'js/location.js', 'js/measure.js', 'js/userdata.js', 'js/track.js', 'js/offline.js', 'js/forsale.js', 'js/listings.js',
  'vendor/maplibre-gl.js', 'vendor/maplibre-gl.css', 'vendor/pmtiles.js', 'vendor/togeojson.umd.js',
  'fonts/NotoSansMedium/0-255.pbf', 'fonts/NotoSansMedium/256-511.pbf', 'fonts/NotoSansMedium/8192-8447.pbf',
  'fonts/NotoSansRegular/0-255.pbf', 'fonts/NotoSansRegular/256-511.pbf', 'fonts/NotoSansRegular/8192-8447.pbf',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_FILES.map((f) => new Request(f, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('mm-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

let puts = 0;
async function trim() {
  const c = await caches.open(RT);
  const keys = await c.keys();
  for (let i = 0; i < keys.length - RT_MAX; i++) await c.delete(keys[i]);
}

async function tile(req) {
  const hit = (await caches.match(req, { cacheName: DL, ignoreVary: true })) || (await caches.match(req, { cacheName: RT, ignoreVary: true }));
  if (hit) return hit;
  const resp = await fetch(req);
  if (resp.ok && (resp.type === 'cors' || resp.type === 'basic')) {
    const c = await caches.open(RT);
    c.put(req, resp.clone()).then(() => { if (++puts % 250 === 0) trim(); }).catch(() => {});
  }
  return resp;
}

async function shell(req) {
  const hit = await caches.match(req, { cacheName: SHELL, ignoreSearch: true });
  if (hit) return hit;
  try {
    return await fetch(req);
  } catch (e) {
    if (req.mode === 'navigate') return caches.match('index.html', { cacheName: SHELL });
    throw e;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.includes('/data/')) return; // parcel data is cached by the app itself
    e.respondWith(shell(req));
    return;
  }
  if (TILE_HOSTS.includes(url.hostname)) e.respondWith(tile(req));
});
