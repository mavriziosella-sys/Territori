// Service worker: fa funzionare l'app anche senza rete.
// - App (pagina, script, librerie): prima la rete, se manca usa la copia salvata.
// - Mappa: conserva le zone già viste (OpenStreetMap vieta di scaricarle in blocco).
// - Dati Supabase: mai in cache qui; li gestisce l'app (copia locale + coda modifiche).
const VERSIONE = 'territori-v5';
const APP = ['./', 'index.html', 'app.js', 'config.js', 'manifest.webmanifest',
  'vendor/leaflet.js', 'vendor/leaflet.css', 'vendor/supabase.js',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'dati/confine_congregazione.json', 'dati/zone_disabitate.json'];
const MAX_TILE = 4000;

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSIONE).then(c => c.addAll(APP)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k.startsWith('territori-') && k !== VERSIONE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function primaRete(req) {
  const cache = await caches.open(VERSIONE);
  try {
    // no-cache: chiede sempre al server se il file è cambiato (GitHub Pages altrimenti lo tiene 10 minuti)
    const res = await fetch(req, { cache: 'no-cache' });
    if (res.ok) cache.put(req, res.clone());
    return res;
  } catch (e) {
    return (await cache.match(req, { ignoreSearch: true })) || (await cache.match('index.html')) || Response.error();
  }
}

let contaPut = 0;
async function primaCache(req, nome, limite) {
  const cache = await caches.open(nome);
  const hit = await cache.match(req);
  if (hit) return hit;
  try {
    const res = await fetch(req);
    if (res.ok || res.type === 'opaque') {
      await cache.put(req, res.clone());
      if (limite && ++contaPut % 100 === 0) {
        const keys = await cache.keys();
        for (const k of keys.slice(0, Math.max(0, keys.length - limite))) await cache.delete(k);
      }
    }
    return res;
  } catch (e) {
    return hit || Response.error();
  }
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'tile.openstreetmap.org' || url.hostname === 'server.arcgisonline.com') { e.respondWith(primaCache(req, 'mappa', MAX_TILE)); return; }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') { e.respondWith(primaCache(req, 'font')); return; }
  if (url.origin === self.location.origin) { e.respondWith(primaRete(req)); return; }
});
