// Service worker setup, saving map areas for offline use, storage info
import { SOURCES } from './config.js';
import { $, h, esc, tileUrl, lon2tile, lat2tile, fmtDate, isStandalone, isIOS } from './util.js';
import { settings } from './store.js';
import { sheet, toast, confirmBox } from './ui.js';

export const DL_CACHE = 'mm-tiles-dl';
export const RT_CACHE = 'mm-tiles-rt';
const MAX_TILES = 9000;

export function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('SW registration failed', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('App updated. Close and reopen it to load the new version.', 5000);
  });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}

// Raster sources currently drawn on the map
function activeRasterSources(map) {
  const ids = new Set();
  for (const l of map.getStyle().layers) {
    if (l.type !== 'raster') continue;
    if (map.getLayoutProperty(l.id, 'visibility') === 'none') continue;
    ids.add(l.source);
  }
  return [...ids].filter((id) => SOURCES[id]);
}

function plan(map, maxTiles = MAX_TILES) {
  const b = map.getBounds();
  const zoom = map.getZoom();
  const srcIds = activeRasterSources(map);
  const jobs = [];
  for (const id of srcIds) {
    const s = SOURCES[id];
    const offset = s.tileSize === 256 ? 1 : 0;
    const zFrom = Math.max(s.minzoom || 0, Math.round(zoom + offset) - 2);
    const zTo = Math.min(s.maxzoom, s.tileSize === 256 ? 19 : 18);
    for (let z = zFrom; z <= zTo; z++) {
      const x0 = lon2tile(b.getWest(), z), x1 = lon2tile(b.getEast(), z);
      const y0 = lat2tile(b.getNorth(), z), y1 = lat2tile(b.getSouth(), z);
      jobs.push({ id, z, x0, x1, y0, y1, n: (x1 - x0 + 1) * (y1 - y0 + 1), template: s.tiles[0] });
    }
  }
  // Drop the deepest zoom levels until the plan fits
  let total = jobs.reduce((a, j) => a + j.n, 0);
  let capped = false;
  while (total > maxTiles && jobs.length) {
    const deepest = Math.max(...jobs.map((j) => j.z));
    const drop = jobs.filter((j) => j.z === deepest);
    if (drop.length === jobs.length) break;
    for (const j of drop) jobs.splice(jobs.indexOf(j), 1);
    total = jobs.reduce((a, j) => a + j.n, 0);
    capped = true;
  }
  const bytes = jobs.reduce((a, j) => a + j.n * (SOURCES[j.id].tileSize === 512 ? 60000 : 22000), 0);
  return { jobs, total, capped, bytes, bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()], srcIds, maxZ: Math.max(0, ...jobs.map((j) => j.z)) };
}

let running = null;

async function download(p, onProgress) {
  const cache = await caches.open(DL_CACHE);
  const urls = [];
  for (const j of p.jobs) for (let x = j.x0; x <= j.x1; x++) for (let y = j.y0; y <= j.y1; y++) urls.push(tileUrl(j.template, j.z, x, y));
  let done = 0, failed = 0, bytes = 0, i = 0;
  const ctl = { cancelled: false };
  running = ctl;
  const worker = async () => {
    while (i < urls.length && !ctl.cancelled) {
      const url = urls[i++];
      try {
        if (!(await cache.match(url))) {
          const r = await fetch(url, { mode: 'cors', credentials: 'omit' });
          if (r.ok) {
            const blob = await r.clone().blob();
            bytes += blob.size;
            await cache.put(url, r);
          } else failed++;
        }
      } catch { failed++; }
      done++;
      if (done % 4 === 0 || done === urls.length) onProgress(done, urls.length, failed);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  running = null;
  return { done, failed, bytes, cancelled: ctl.cancelled, total: urls.length };
}

export async function storageLine() {
  try {
    const e = await navigator.storage.estimate();
    return `Using ${(e.usage / 1e6).toFixed(0)} MB of ${(e.quota / 1e9).toFixed(1)} GB available to the app`;
  } catch { return ''; }
}

export async function openOffline(map, parcelInfo, baseName) {
  const p = plan(map);
  const areas = settings.get('areas', []);
  const el = h(`<div>
    <div class="sheet-head"><h3>Offline maps</h3><button class="icon-btn js-close">✕</button></div>
    <div class="card ok">✓ Property lines and owner info are saved on this phone${parcelInfo ? ` (${esc(parcelInfo)})` : ''}. They work with no signal.</div>
    <h4>Save the area on screen</h4>
    <p class="hint">Saves ${esc(baseName)} imagery${p.srcIds.length > 1 ? ' and the overlays you have on' : ''} for the area you see now, down to close-up zoom. Zoom in to save a smaller area at full detail.</p>
    <div class="dl-est js-est">${p.total.toLocaleString()} tiles · about ${(p.bytes / 1e6).toFixed(0)} MB${p.capped ? ' · capped below max zoom, zoom in for full detail' : ''}</div>
    <div class="progress js-prog" hidden><div class="bar"></div><span class="js-ptext"></span></div>
    <div class="btn-row"><button class="btn btn-primary js-dl">Save this area</button><button class="btn js-cancel" hidden>Cancel</button></div>
    ${areas.length ? `<h4>Saved areas</h4><div class="areas">${areas.map((a, k) => `<button class="list-row js-area" data-k="${k}"><span class="list-icon">🗺</span><span class="list-text"><b>${esc(a.name)}</b><small>${a.tiles.toLocaleString()} tiles · ${esc(fmtDate(a.t))}</small></span><span class="chev">›</span></button>`).join('')}</div>` : ''}
    <p class="hint js-storage"></p>
    <div class="btn-row"><button class="btn btn-danger js-clear">Clear saved map tiles</button></div>
    ${!isStandalone() && isIOS() ? '<div class="card warn">Add this app to your Home Screen (Share → Add to Home Screen). iPhone can clear saved data from websites you have not used in a while, but not from Home Screen apps.</div>' : ''}
  </div>`);
  storageLine().then((t) => { $('.js-storage', el).textContent = t; });
  $('.js-dl', el).addEventListener('click', async () => {
    if (!p.total) { toast('Nothing to save at this zoom'); return; }
    if (!navigator.onLine) { toast('You need a signal to save an area'); return; }
    $('.js-dl', el).disabled = true;
    $('.js-cancel', el).hidden = false;
    $('.js-prog', el).hidden = false;
    const res = await download(p, (d, n, f) => {
      $('.js-prog .bar', el).style.width = `${(100 * d) / n}%`;
      $('.js-ptext', el).textContent = `${d.toLocaleString()} of ${n.toLocaleString()}${f ? ` · ${f} failed` : ''}`;
    });
    $('.js-cancel', el).hidden = true;
    $('.js-dl', el).disabled = false;
    if (!res.cancelled) {
      const list = settings.get('areas', []);
      list.unshift({ name: `${baseName} area`, t: Date.now(), tiles: res.total - res.failed, bounds: p.bounds, maxZ: p.maxZ });
      settings.set('areas', list.slice(0, 30));
      toast(res.failed ? `Saved, but ${res.failed} tiles failed. Try again to fill gaps.` : 'Area saved for offline use', 3500);
      storageLine().then((t) => { $('.js-storage', el).textContent = t; });
    } else toast('Stopped. Tiles saved so far are kept.');
  });
  $('.js-cancel', el).addEventListener('click', () => { if (running) running.cancelled = true; });
  el.querySelectorAll('.js-area').forEach((b) => b.addEventListener('click', () => {
    const a = settings.get('areas', [])[+b.dataset.k];
    if (!a) return;
    sheet.close();
    map.fitBounds([[a.bounds[0], a.bounds[1]], [a.bounds[2], a.bounds[3]]], { padding: 20 });
  }));
  $('.js-clear', el).addEventListener('click', async () => {
    if (!(await confirmBox('Delete all saved map imagery? Property lines stay saved.', 'Delete', true))) return;
    await caches.delete(DL_CACHE);
    await caches.delete(RT_CACHE);
    settings.set('areas', []);
    toast('Saved map tiles cleared');
    sheet.close();
  });
  sheet.open(el, { tall: true });
}
