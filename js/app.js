// Marion Map: property lines, owners and field tools for Marion County, MS
import { APP_NAME, APP_VERSION, COUNTY, BASEMAPS, OVERLAYS, LINKS, buildStyle, parcelLayers } from './config.js';
import { $, $$, h, esc, distance, bearing, cardinal, fmtDist, fmtAcres, fmtMoney, fmtCoord, parseCoords, copyText,
  directionsUrl, isIOS, isStandalone, throttle, debounce } from './util.js';
import { settings } from './store.js';
import { sheet, panel, toast, promptBox } from './ui.js';
import * as P from './parcels.js';
import { Locator } from './location.js';
import { Measure } from './measure.js';
import { UserData } from './userdata.js';
import { Recorder } from './track.js';
import { registerSW, openOffline } from './offline.js';
import { ForSale } from './forsale.js';
import { Listings } from './listings.js';

registerSW();

// ---------- Map ----------
const view = settings.get('view', null);
const map = new maplibregl.Map({
  container: 'map',
  style: buildStyle(),
  center: view ? view.center : COUNTY.center,
  zoom: view ? view.zoom : COUNTY.zoom,
  bearing: view ? view.bearing || 0 : 0,
  maxPitch: 0,
  attributionControl: false,
  fadeDuration: 120,
  refreshExpiredTiles: false,
  maxTileCacheZoomLevels: 6,
  dragRotate: true,
});
map.touchPitch.disable();
map.keyboard.enable();
map.addControl(new maplibregl.ScaleControl({ unit: 'imperial', maxWidth: 110 }), 'bottom-left');
map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
map.on('moveend', debounce(() => {
  const c = map.getCenter();
  settings.set('view', { center: [+c.lng.toFixed(6), +c.lat.toFixed(6)], zoom: +map.getZoom().toFixed(2), bearing: +map.getBearing().toFixed(1) });
}, 400));
// Keep the map usable when an online layer fails: just log
map.on('error', (e) => { if (e && e.error && !/Failed to fetch|NetworkError|Load failed|AbortError/i.test(String(e.error.message))) console.warn(e.error); });

const protocol = new pmtiles.Protocol();
maplibregl.addProtocol('pmtiles', protocol.tile);

// ---------- Layer state ----------
const state = {
  basemap: settings.get('basemap', 'sat'),
  ov: Object.fromEntries(OVERLAYS.map((o) => [o.id, settings.get(`ov.${o.id}`, o.on)])),
  op: settings.get('opacity', {}),
  parcelsReady: false,
};
if (!BASEMAPS[state.basemap]) state.basemap = 'sat';

function setVis(id, on) {
  if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
}

function applyLayers() {
  const showing = new Set(BASEMAPS[state.basemap].layers);
  for (const b of Object.values(BASEMAPS)) for (const l of b.layers) setVis(l, showing.has(l));
  for (const o of OVERLAYS) {
    for (const l of o.layers) setVis(l, state.ov[o.id]);
    if (o.opacity != null) for (const l of o.layers) if (map.getLayer(l)) map.setPaintProperty(l, 'raster-opacity', state.op[o.id] ?? o.opacity);
  }
  ud.setVisible(state.ov.mine);
}

// ---------- Modules ----------
const locator = new Locator(map, $('#btn-locate'), { onDenied: () => openLocationHelp(true), home: COUNTY.center });
const ud = new UserData(map, { getPos: () => locator.pos });
const measure = new Measure(map, $('#measure-bar'), {
  onSave: async (geom, stats) => {
    const s = await ud.saveShape(geom, stats);
    toast(`Saved ${s.name}`);
  },
});
const recorder = new Recorder(map, locator, ud, $('#rec-bar'));
const forSale = new ForSale(map);
const listings = new Listings(map, { onParcelAt: (ll) => parcelAt(ll) });
ud.importCSV = async (text) => {
  const n = await listings.importText(text);
  if (n) showListings();
  return n;
};

function showListings() {
  if (!state.ov.listings) { state.ov.listings = true; settings.set('ov.listings', true); applyLayers(); }
  const r = listings.rows;
  if (!r.length) return;
  const b = r.reduce((a, x) => [Math.min(a[0], x.lon), Math.min(a[1], x.lat), Math.max(a[2], x.lon), Math.max(a[3], x.lat)], [180, 90, -180, -90]);
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 50, maxZoom: 14 });
}

// Open the parcel under a point (flies there first so the parcel tiles are drawn)
function parcelAt(ll) {
  if (!state.parcelsReady) return;
  const go = (tries) => {
    const pt = map.project(ll);
    const f = map.queryRenderedFeatures([pt.x, pt.y], { layers: ['parcels-fill'] });
    if (f.length) openParcel(f[0].properties.i, ll);
    else if (tries > 0) setTimeout(() => go(tries - 1), 400); // parcel tiles may still be drawing
    else toast('No parcel found at that point');
  };
  map.flyTo({ center: ll, zoom: Math.max(map.getZoom(), 16), duration: 700 });
  map.once('moveend', () => setTimeout(() => go(5), 200));
}

locator.onPosition(throttle(() => {
  const chip = $('#gps-chip');
  chip.hidden = false;
  chip.textContent = `±${Math.round(locator.acc * 3.28084)} ft`;
  chip.classList.toggle('poor', locator.acc > 30);
}, 1000));

// ---------- Startup ----------
const statusEl = $('#status');
function status(text) {
  if (!text) { statusEl.hidden = true; return; }
  statusEl.hidden = false;
  $('.status-text', statusEl).textContent = text;
}

async function startParcels() {
  status('Loading property lines…');
  try {
    const { archive, meta, bytes } = await P.loadParcels((f) => status(`Loading property lines… ${Math.round(f * 100)}%`));
    protocol.add(archive);
    map.addSource('parcels', { type: 'vector', url: 'pmtiles://parcels' });
    for (const l of parcelLayers()) map.addLayer(l, 'ud-fill');
    state.parcelsReady = true;
    state.parcelInfo = `${(bytes / 1e6).toFixed(1)} MB, ${meta.parcels.toLocaleString()} parcels`;
    applyLayers();
    status(null);
    forSale.load().catch((e) => console.warn('for-sale list', e));
  } catch (e) {
    console.error(e);
    status(null);
    const el = h(`<div><div class="sheet-head"><h3>Property lines didn't load</h3><button class="icon-btn js-close">✕</button></div>
      <p class="hint">${esc(e.message || String(e))}</p><div class="btn-row"><button class="btn btn-primary js-retry">Try again</button></div></div>`);
    $('.js-retry', el).addEventListener('click', () => { sheet.close(); startParcels(); });
    sheet.open(el);
  }
}

function collapseAttribution() {
  const a = document.querySelector('.maplibregl-ctrl-attrib');
  if (a) { a.classList.remove('maplibregl-compact-show'); a.removeAttribute('open'); }
}

map.on('load', async () => {
  collapseAttribution();
  setTimeout(collapseAttribution, 1500);
  listings.render();
  applyLayers();
  await ud.load();
  applyLayers();
  startParcels();
  autoLocate();
  recorder.recover();
  if (!settings.get('welcomed', false)) setTimeout(openWelcome, 600);
});

// Turn location on at launch if it was working last time (or the browser says it's allowed)
async function autoLocate() {
  if (!settings.get('autoLocate', true) || !('geolocation' in navigator)) return;
  let perm = 'unknown';
  try { perm = (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { /* not supported */ }
  if (perm === 'denied') return;
  if (perm === 'granted' || settings.get('locUsed', false)) locator.startAuto();
}

function openLocationHelp(denied = false) {
  const ios = isIOS();
  const el = h(`<div>
    <div class="sheet-head"><h3>${denied ? 'Location is blocked' : 'Using your location'}</h3><button class="icon-btn js-close" aria-label="Close">✕</button></div>
    <p class="hint">The blue dot uses your phone's GPS. It works with no cell signal, so it keeps working in the woods.</p>
    ${ios ? `<ol class="steps">
      <li><b>Settings → Privacy &amp; Security → Location Services</b>: turn it on.</li>
      <li>On that same screen, tap <b>Safari Websites</b>, choose <b>While Using the App</b>, and turn on <b>Precise Location</b>.</li>
      <li><b>Settings → Apps → Safari → Location</b> (older iPhones: Settings → Safari → Location): choose <b>Allow</b> so it stops asking.</li>
      <li>Come back here and tap the arrow button.</li>
    </ol>` : `<ol class="steps">
      <li>Turn on location for your phone.</li>
      <li>Allow location for this site in your browser's site settings.</li>
      <li>Come back here and tap the arrow button.</li>
    </ol>`}
    <p class="fine">Location only runs while the app is open on screen. The app never sends your position anywhere.</p>
  </div>`);
  sheet.open(el);
}

// ---------- Selection ----------
function selectParcels(indices) {
  if (!state.parcelsReady) return;
  const f = indices && indices.length ? ['in', ['get', 'i'], ['literal', indices]] : ['==', ['get', 'i'], -1];
  map.setFilter('parcel-sel', f);
  map.setFilter('parcel-sel-fill', f);
}

const kv = (label, value, cls = '') => (value && /[A-Za-z0-9]/.test(String(value)) ? `<div class="kv-row ${cls}"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>` : '');

function relLine(lngLat) {
  if (!locator.pos) return '';
  const d = distance(locator.pos, lngLat);
  return d < 4 ? 'You are here' : `${fmtDist(d)} ${cardinal(bearing(locator.pos, lngLat))} of you`;
}

async function elevation(lngLat, target) {
  if (!navigator.onLine) return;
  try {
    const r = await fetch(`https://epqs.nationalmap.gov/v1/json?x=${lngLat[0]}&y=${lngLat[1]}&units=Feet&wkid=4326&includeDate=false`);
    const j = await r.json();
    const v = parseFloat(j.value);
    if (!isNaN(v) && v > -1000) target.textContent = `· Elev ${Math.round(v).toLocaleString()} ft`;
  } catch { /* offline or service busy */ }
}

function pointActions(lngLat) {
  return `<div class="tap-point"><span>📍</span><button class="link js-copy-pt">${esc(fmtCoord(lngLat, settings.get('coordFmt', 'dd')))}</button>
    <span class="js-elev"></span><span class="rel">${esc(relLine(lngLat))}</span></div>`;
}

function wirePoint(el, lngLat) {
  $('.js-copy-pt', el)?.addEventListener('click', async () => {
    if (await copyText(`${lngLat[1].toFixed(6)}, ${lngLat[0].toFixed(6)}`)) toast('Coordinates copied');
  });
  const ev = $('.js-elev', el);
  if (ev) elevation(lngLat, ev);
  $('.js-wp', el)?.addEventListener('click', () => ud.addWaypoint({ lng: lngLat[0], lat: lngLat[1] }));
}

function fitUnderSheet(bounds, maxZoom = 17) {
  requestAnimationFrame(() => {
    const sh = document.getElementById('sheet');
    const hgt = sh.hidden ? 0 : sh.getBoundingClientRect().height;
    const wide = window.innerWidth >= 700;
    const padding = wide ? { top: 80, bottom: 40, left: 450, right: 60 }
      : { top: 76, bottom: Math.min(hgt + 14, window.innerHeight - 200), left: 30, right: 30 };
    map.fitBounds(bounds, { padding, maxZoom, duration: 700 });
  });
}

function openParcel(i, lngLat, { fit = false } = {}) {
  const p = P.parcel(i);
  if (!p) return;
  const at = lngLat || [p.lon, p.lat];
  const meta = P.getMeta() || {};
  const values = [p.land && `Land ${fmtMoney(p.land)}`, p.impr && `Improvements ${fmtMoney(p.impr)}`, p.total && `Total ${fmtMoney(p.total)}`].filter(Boolean).join(' · ');
  const el = h(`<div class="parcel-sheet">
    <div class="sheet-head"><div class="ph"><h3>${esc(p.owner || 'Owner not listed')}</h3>
      <div class="ph-sub">${esc(fmtAcres(p.acres))}${p.gov ? ' <span class="tag gov">Government-owned</span>' : ''}</div></div>
      <button class="icon-btn js-close" aria-label="Close">✕</button></div>
    <dl class="kv">
      ${kv('Mailing address', p.mailing)}
      ${kv('Property address', p.site)}
      ${p.parno ? `<div class="kv-row"><dt>Parcel #</dt><dd><button class="link js-copy-par">${esc(p.parno)}</button></dd></div>` : ''}
      ${kv('PPIN', p.ppin)}
      ${kv('Sec-Twp-Rng', p.str)}
      ${kv('Deed', p.deed)}
      ${kv('Subdivision', p.sub)}
      ${kv('Legal', p.legal, 'legal')}
      ${p.taxAcres && Math.abs(p.taxAcres - p.acres) > 0.05 ? kv('Tax roll acres', fmtAcres(p.taxAcres)) : ''}
      ${kv(`Appraised value${p.year ? ` (${p.year})` : ''}`, values)}
    </dl>
    ${saleCard(i)}
    ${pointActions(at)}
    <div class="btn-row">
      <button class="btn btn-primary js-wp">Add waypoint</button>
      <button class="btn js-owner">Owner's other land</button>
      ${forSale.info(i).mine || forSale.info(i).state ? '' : '<button class="btn js-mark">Mark for sale</button>'}
      <a class="btn js-records" href="${LINKS.landRoll}" target="_blank" rel="noopener">County records</a>
      <a class="btn" href="${directionsUrl(p.lat, p.lon)}" target="_blank" rel="noopener">Directions</a>
    </div>
    <p class="fine">Appraised value is the county assessor's "true value" from the tax roll. Taxes are figured on 10% of it for a homestead, 15% for other property, times the local millage. Lines come from county tax maps and are not a survey. Data: ${esc(meta.source || 'MDEQ / MARIS')}, which runs about a year behind the county's own records.</p>
  </div>`);
  wirePoint(el, at);
  $('.js-copy-par', el)?.addEventListener('click', async () => { if (await copyText(p.parno)) toast('Parcel number copied'); });
  $('.js-records', el).addEventListener('click', () => { if (p.parno) copyText(p.parno).then((ok) => ok && toast('Parcel number copied. Paste it into the county search.', 3500)); });
  $('.js-owner', el).addEventListener('click', () => openOwner(p.owner, i));
  $('.js-mark', el)?.addEventListener('click', async () => {
    const note = await promptBox('Mark this parcel for sale. Asking price or a note (optional):', '', 'Mark');
    if (note === null) return;
    await forSale.mark(i, note.trim());
    if (!state.ov.forsale) { state.ov.forsale = true; settings.set('ov.forsale', true); applyLayers(); }
    toast('Marked for sale');
    openParcel(i, at);
  });
  $('.js-unmark', el)?.addEventListener('click', async () => {
    await forSale.unmark(i);
    toast('For-sale mark removed');
    openParcel(i, at);
  });
  sheet.open(el, { onClose: () => selectParcels([]), compact: true });
  selectParcels([i]);
  if (fit) fitUnderSheet([[p.minx, p.miny], [p.maxx, p.maxy]]);
}

function saleCard(i) {
  const { state: st, mine } = forSale.info(i);
  if (st) {
    return `<div class="sale-card"><b>For sale by the State of Mississippi</b> (tax-forfeited land). Market value $${st.marketValue.toLocaleString()}.
      Listed under ${esc(st.listedOwner.replace(/\.+$/, ''))}. Buyers apply through the Secretary of State.${forSale.updated ? ` List checked ${esc(forSale.updated)}.` : ''}
      <div class="btn-row"><a class="btn btn-small" href="${esc(forSale.sourceUrl || 'https://www.sos.ms.gov/public-lands/tax-forfeited-lands/tax-forfeited-inventory')}" target="_blank" rel="noopener">State inventory</a></div></div>`;
  }
  if (mine) {
    return `<div class="sale-card"><b>You marked this for sale</b>${mine.note ? `: ${esc(mine.note)}` : ''}
      <div class="btn-row"><button class="btn btn-small js-unmark">Remove mark</button></div></div>`;
  }
  return '';
}

function openOwner(owner, from) {
  const list = P.parcelsByOwner(owner);
  if (!list.length) return;
  const rows = list.map(P.parcel).sort((a, b) => b.acres - a.acres);
  const el = h(`<div>
    <div class="sheet-head"><div class="ph"><h3>${esc(owner)}</h3>
      <div class="ph-sub">${list.length} parcel${list.length === 1 ? '' : 's'} · ${esc(fmtAcres(P.sumAcres(list)))} in Marion County</div></div>
      <button class="icon-btn js-close">✕</button></div>
    <div class="list">${rows.map((p) => `<button class="list-row" data-i="${p.i}"><span class="list-icon">▭</span><span class="list-text"><b>${esc(fmtAcres(p.acres))}</b><small>${esc([p.parno, p.site || p.str].filter(Boolean).join(' · '))}</small></span><span class="chev">›</span></button>`).join('')}</div>
    <p class="fine">Matched on the exact owner name. The same owner can appear under slightly different spellings.</p>
  </div>`);
  $$('.list-row', el).forEach((b) => b.addEventListener('click', () => openParcel(+b.dataset.i, null, { fit: true })));
  sheet.open(el, { onClose: () => selectParcels([]), compact: true });
  selectParcels(list);
  fitUnderSheet(P.boundsOf(list), 16);
}

function openPoint(lngLat, title = 'Dropped pin') {
  const el = h(`<div><div class="sheet-head"><div class="ph"><h3>${esc(title)}</h3><div class="ph-sub">Outside the parcel layer</div></div><button class="icon-btn js-close">✕</button></div>
    ${pointActions(lngLat)}
    <div class="btn-row"><button class="btn btn-primary js-wp">Add waypoint</button><a class="btn" href="${directionsUrl(lngLat[1], lngLat[0])}" target="_blank" rel="noopener">Directions</a></div></div>`);
  wirePoint(el, lngLat);
  sheet.open(el);
}

// ---------- Map taps ----------
let suppressClick = 0;
map.on('click', (e) => {
  if (Date.now() < suppressClick || Date.now() - ud.lastMarkerTap < 400) return;
  if (measure.active) { measure.add(e.lngLat); return; }
  if (document.body.classList.contains('placing')) return;
  const pad = 10;
  const box = [[e.point.x - pad, e.point.y - pad], [e.point.x + pad, e.point.y + pad]];
  if (state.ov.listings && listings.count()) {
    const hit = map.queryRenderedFeatures([[e.point.x - 14, e.point.y - 14], [e.point.x + 14, e.point.y + 14]], { layers: ['listing-dot'] });
    if (hit.length) {
      listings.open(hit[0].properties.k);
      const pf = state.parcelsReady ? map.queryRenderedFeatures([e.point.x, e.point.y], { layers: ['parcels-fill'] }) : [];
      if (pf.length) selectParcels([pf[0].properties.i]);
      return;
    }
  }
  if (state.ov.mine) {
    const mine = map.queryRenderedFeatures(box, { layers: ['ud-line', 'ud-fill'] });
    if (mine.length) { ud.openFeature(mine[0].properties.id); return; }
  }
  if (state.parcelsReady) {
    const f = map.queryRenderedFeatures([e.point.x, e.point.y], { layers: ['parcels-fill'] });
    if (f.length) {
      // Tax maps sometimes overlap; the smallest parcel under the finger is the most specific
      const best = f.map((x) => x.properties.i).sort((a, b) => (P.parcel(a)?.acres || 0) - (P.parcel(b)?.acres || 0))[0];
      openParcel(best, [e.lngLat.lng, e.lngLat.lat]);
      return;
    }
  }
  if (sheet.isOpen()) { sheet.close(); return; }
  openPoint([e.lngLat.lng, e.lngLat.lat]);
});

// Long-press (or right-click) drops a waypoint
(() => {
  const canvas = map.getCanvasContainer();
  let timer = null, start = null;
  const clear = () => { clearTimeout(timer); timer = null; };
  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1 || measure.active) { clear(); return; }
    const t = e.touches[0];
    start = { x: t.clientX, y: t.clientY };
    clear();
    timer = setTimeout(() => {
      timer = null;
      const r = canvas.getBoundingClientRect();
      const ll = map.unproject([start.x - r.left, start.y - r.top]);
      suppressClick = Date.now() + 700;
      if (navigator.vibrate) navigator.vibrate(15);
      ud.addWaypoint(ll);
    }, 550);
  }, { passive: true });
  canvas.addEventListener('touchmove', (e) => {
    if (!timer) return;
    const t = e.touches[0];
    if (e.touches.length > 1 || Math.hypot(t.clientX - start.x, t.clientY - start.y) > 9) clear();
  }, { passive: true });
  canvas.addEventListener('touchend', clear);
  canvas.addEventListener('touchcancel', clear);
  map.on('movestart', (e) => { if (e.originalEvent && e.originalEvent.type !== 'touchstart') clear(); });
  map.on('contextmenu', (e) => { if (!('ontouchstart' in window)) ud.addWaypoint(e.lngLat); });
})();

// ---------- Compass ----------
const compass = $('#btn-compass');
const needle = $('.needle', compass);
map.on('rotate', () => {
  const b = map.getBearing();
  compass.hidden = Math.abs(b) < 0.5 && locator.state !== 'heading';
  needle.style.transform = `rotate(${-b}deg)`;
});
compass.addEventListener('click', () => {
  if (locator.state === 'heading') locator.setState('follow');
  map.easeTo({ bearing: 0, duration: 400 });
});

// ---------- Buttons ----------
$('#btn-layers').addEventListener('click', openLayers);
$('#btn-search').addEventListener('click', openSearch);
$('#btn-menu').addEventListener('click', openMenu);
$('#btn-measure').addEventListener('click', () => {
  if (measure.active) { measure.stop(); return; }
  sheet.close();
  stopPlacing();
  measure.start('dist');
});
$('#btn-add').addEventListener('click', () => startPlacing());

let placeCallback = null;
function startPlacing(cb = null, label = 'Move the map to put the crosshair on the spot') {
  if (measure.active) measure.stop();
  sheet.close();
  placeCallback = typeof cb === 'function' ? cb : null;
  $('#place-bar .m-out').textContent = label;
  document.body.classList.add('placing');
  $('#place-bar').hidden = false;
}
function stopPlacing() {
  document.body.classList.remove('placing');
  $('#place-bar').hidden = true;
}
function placeAt(ll) {
  const cb = placeCallback;
  placeCallback = null;
  stopPlacing();
  if (cb) cb(ll); else ud.addWaypoint(ll);
}
$('.js-p-cancel').addEventListener('click', () => { placeCallback = null; stopPlacing(); });
$('.js-p-drop').addEventListener('click', () => placeAt(map.getCenter()));
$('.js-p-me').addEventListener('click', () => {
  if (!locator.pos) { toast('Turn on your location first (arrow button)'); return; }
  placeAt({ lng: locator.pos[0], lat: locator.pos[1] });
});
ud.startPlacing = startPlacing;

// ---------- Layers ----------
function openLayers() {
  const el = h(`<div>
    <div class="sheet-head"><h3>Map layers</h3><button class="icon-btn js-close" aria-label="Close">✕</button></div>
    <div class="basemaps">${Object.entries(BASEMAPS).map(([id, b]) => `<button class="bm${id === state.basemap ? ' on' : ''}" data-bm="${id}"><span class="bm-thumb bm-${id}"></span><b>${esc(b.name)}</b><small>${esc(b.desc)}</small></button>`).join('')}</div>
    <div class="ov-list">${OVERLAYS.map((o) => `
      <label class="ov"><span class="ov-text"><b>${esc(o.name)}</b><small>${esc(o.desc)}</small></span>
        <input type="checkbox" class="switch" data-ov="${o.id}"${state.ov[o.id] ? ' checked' : ''}></label>
      ${o.opacity != null ? `<div class="ov-op" data-op-row="${o.id}"${state.ov[o.id] ? '' : ' hidden'}><span>Opacity</span><input type="range" class="no-drag" data-op="${o.id}" min="0.15" max="1" step="0.05" value="${state.op[o.id] ?? o.opacity}"></div>` : ''}`).join('')}
    </div>
    <h4>Market listings</h4>
    <div class="card js-lsum">${esc(listings.summary())}</div>
    <div class="btn-row">
      <label class="btn btn-small">Load Redfin file<input type="file" class="js-limport" accept=".csv,text/csv,text/comma-separated-values" hidden></label>
      ${listings.count() ? '<button class="btn btn-small js-lshow">Show all</button><button class="btn btn-small btn-danger js-lclear">Remove</button>' : ''}
    </div>
    <p class="fine">On Redfin, search Marion County, sign in, and tap Download at the bottom of the list. Listings stay on this phone.</p>
    <div class="legend"><span><i class="sw sw-yellow"></i>Property line</span><span><i class="sw sw-green"></i>Government-owned</span><span><i class="sw sw-cyan"></i>Selected</span><span><i class="sw sw-red"></i>For sale</span><span><i class="dot dot-orange"></i>Land listing</span><span><i class="dot dot-purple"></i>Home listing</span></div>
    <button class="btn btn-block js-offline">⤓ Offline maps</button>
    <p class="fine">State layers (6-inch imagery, LiDAR, contours, sections) come from MARIS servers and need a signal unless you save the area. They can be slow to draw.</p>
  </div>`);
  $$('.bm', el).forEach((b) => b.addEventListener('click', () => {
    state.basemap = b.dataset.bm;
    settings.set('basemap', state.basemap);
    $$('.bm', el).forEach((x) => x.classList.toggle('on', x === b));
    applyLayers();
  }));
  $$('[data-ov]', el).forEach((c) => c.addEventListener('change', () => {
    const id = c.dataset.ov;
    state.ov[id] = c.checked;
    settings.set(`ov.${id}`, c.checked);
    const row = el.querySelector(`[data-op-row="${id}"]`);
    if (row) row.hidden = !c.checked;
    applyLayers();
  }));
  $$('[data-op]', el).forEach((r) => r.addEventListener('input', () => {
    state.op[r.dataset.op] = +r.value;
    settings.set('opacity', state.op);
    applyLayers();
  }));
  $('.js-offline', el).addEventListener('click', () => openOffline(map, state.parcelInfo, BASEMAPS[state.basemap].name));
  $('.js-limport', el).addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const n = await listings.importFile(f);
    if (n) { sheet.close(); showListings(); }
  });
  $('.js-lshow', el)?.addEventListener('click', () => { sheet.close(); showListings(); });
  $('.js-lclear', el)?.addEventListener('click', async () => { if (await listings.clear()) openLayers(); });
  sheet.open(el, { tall: true });
}

// ---------- Search ----------
let searchPin = null;
function dropSearchPin(lngLat) {
  if (searchPin) searchPin.remove();
  const el = document.createElement('div');
  el.className = 'search-pin';
  searchPin = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat(lngLat).addTo(map);
}

function openSearch() {
  sheet.close();
  const el = h(`<div class="panel-inner search-panel">
    <div class="search-head">
      <input class="search-input js-q" type="search" placeholder="Owner, parcel #, address, coords, S-T-R" autocomplete="off" autocorrect="off" autocapitalize="characters" spellcheck="false" enterkeyhint="search">
      <button class="btn-text js-close">Cancel</button>
    </div>
    <div class="results js-results"></div>
  </div>`);
  const input = $('.js-q', el);
  const out = $('.js-results', el);
  input.value = settings.get('lastQuery', '');
  const run = () => {
    const q = input.value.trim();
    settings.set('lastQuery', q);
    const parts = [];
    if (!q) {
      out.innerHTML = `<div class="tips"><p>Try:</p><ul><li>An owner, like <b>SMITH JOHN</b></li><li>A parcel number or PPIN</li><li>A road or address</li><li>Coordinates, like <b>31.2501, -89.8352</b></li><li>A section, like <b>12-2N-14W</b></li></ul></div>`;
      return;
    }
    const c = parseCoords(q);
    if (c) parts.push(`<button class="result" data-act="coord" data-lon="${c[0]}" data-lat="${c[1]}"><span class="r-icon">⌖</span><span class="r-text"><b>Go to ${esc(fmtCoord(c))}</b><small>Coordinates</small></span></button>`);
    const str = P.parseSTR(q);
    if (str) {
      const n = P.parcelsBySTR(str).length;
      parts.push(`<button class="result" data-act="str" data-str="${esc(str)}"><span class="r-icon">▦</span><span class="r-text"><b>Section ${esc(str)}</b><small>${n ? `${n} parcels list this section` : 'No parcels list this section'}</small></span></button>`);
    }
    for (const x of ud.search(q)) {
      parts.push(`<button class="result" data-act="mine" data-id="${x.id}"><span class="r-icon">★</span><span class="r-text"><b>${esc(x.name)}</b><small>${x.kind === 'wpt' ? 'Waypoint' : x.kind === 'trk' ? 'Track' : 'Shape'}</small></span></button>`);
    }
    if (!P.loaded()) parts.push('<p class="empty">Property data is still loading…</p>');
    else {
      const r = P.searchParcels(q);
      for (const i of r.items) {
        const p = P.parcel(i);
        parts.push(`<button class="result" data-act="parcel" data-i="${i}"><span class="r-icon${p.gov ? ' gov' : ''}">▭</span><span class="r-text"><b>${esc(p.owner || '(no owner)')}</b><small>${esc([fmtAcres(p.acres), p.parno, p.site].filter(Boolean).join(' · '))}</small></span></button>`);
      }
      if (r.total > r.items.length) parts.push(`<p class="empty">Showing ${r.items.length} of ${r.total.toLocaleString()} matches. Add more words to narrow it down.</p>`);
      if (!r.total && !c && !str && !ud.search(q).length) parts.push('<p class="empty">No matches. Owner names are listed last name first.</p>');
    }
    out.innerHTML = parts.join('');
  };
  input.addEventListener('input', debounce(run, 120));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { input.blur(); } });
  out.addEventListener('click', (e) => {
    const b = e.target.closest('.result');
    if (!b) return;
    const act = b.dataset.act;
    panel.close();
    if (act === 'coord') {
      const ll = [+b.dataset.lon, +b.dataset.lat];
      map.flyTo({ center: ll, zoom: Math.max(15, map.getZoom()) });
      dropSearchPin(ll);
      map.once('moveend', () => {
        const pt = map.project(ll);
        const f = state.parcelsReady ? map.queryRenderedFeatures([pt.x, pt.y], { layers: ['parcels-fill'] }) : [];
        if (f.length) openParcel(f[0].properties.i, ll); else openPoint(ll, 'Coordinates');
      });
    } else if (act === 'str') {
      const list = P.parcelsBySTR(b.dataset.str);
      if (list.length) { selectParcels(list); map.fitBounds(P.boundsOf(list), { padding: 50, maxZoom: 15 }); toast(`Section ${b.dataset.str}: ${list.length} parcels highlighted`); }
    } else if (act === 'mine') {
      const x = ud.get(b.dataset.id);
      ud.zoomTo(x);
      setTimeout(() => ud.openFeature(x.id), 400);
    } else if (act === 'parcel') {
      openParcel(+b.dataset.i, null, { fit: true });
    }
  });
  panel.open(el);
  run();
  setTimeout(() => { input.focus(); input.select(); }, 80);
}

// ---------- Menu ----------
const plural = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
function openMenu() {
  const fmt = settings.get('coordFmt', 'dd');
  const n = (k) => ud.byKind(k).length;
  const el = h(`<div>
    <div class="sheet-head"><h3>${APP_NAME}</h3><button class="icon-btn js-close" aria-label="Close">✕</button></div>
    <div class="menu">
      <button class="menu-row js-mydata"><span>★</span><b>My waypoints &amp; tracks</b><small>${plural(n('wpt'), 'waypoint')} · ${plural(n('trk'), 'track')} · ${plural(n('shape'), 'shape')}</small></button>
      <button class="menu-row js-rec"><span>⏺</span><b>${recorder.active ? 'Recording… (tap to view)' : 'Record a track'}</b><small>Keeps the screen on while you walk</small></button>
      <button class="menu-row js-measure"><span>📏</span><b>Measure distance or area</b><small>Tap points on the map</small></button>
      <button class="menu-row js-offline"><span>⤓</span><b>Offline maps</b><small>Save areas for no-signal use</small></button>
      <button class="menu-row js-home"><span>⌂</span><b>Zoom to Marion County</b><small>Whole-county view</small></button>
      <label class="menu-row static"><span>◎</span><b>Show my location at start</b>
        <input type="checkbox" class="switch js-autoloc"${settings.get('autoLocate', true) ? ' checked' : ''}></label>
      <button class="menu-row js-lochelp"><span>⚙︎</span><b>Location not working?</b><small>iPhone settings to check</small></button>
      <div class="menu-row static"><span>⌖</span><b>Coordinates</b>
        <div class="seg seg-sm no-drag">${[['dd', '31.25°'], ['ddm', 'DDM'], ['dms', 'DMS']].map(([k, l]) => `<button data-fmt="${k}" class="${k === fmt ? 'on' : ''}">${l}</button>`).join('')}</div></div>
      <button class="menu-row js-help"><span>?</span><b>How to use</b><small>Quick tips</small></button>
      <button class="menu-row js-about"><span>ⓘ</span><b>About &amp; data sources</b><small>Version ${APP_VERSION}</small></button>
    </div>
  </div>`);
  $('.js-mydata', el).addEventListener('click', () => { sheet.close(); ud.openList(); });
  $('.js-rec', el).addEventListener('click', () => { sheet.close(); if (!recorder.active) recorder.start(); });
  $('.js-measure', el).addEventListener('click', () => { sheet.close(); stopPlacing(); measure.start('dist'); });
  $('.js-offline', el).addEventListener('click', () => openOffline(map, state.parcelInfo, BASEMAPS[state.basemap].name));
  $('.js-home', el).addEventListener('click', () => {
    sheet.close();
    const m = P.getMeta();
    if (m && m.bounds) map.fitBounds([[m.bounds[0], m.bounds[1]], [m.bounds[2], m.bounds[3]]], { padding: 30 });
    else map.flyTo({ center: COUNTY.center, zoom: COUNTY.zoom });
  });
  $$('[data-fmt]', el).forEach((b) => b.addEventListener('click', () => {
    settings.set('coordFmt', b.dataset.fmt);
    $$('[data-fmt]', el).forEach((x) => x.classList.toggle('on', x === b));
  }));
  $('.js-autoloc', el).addEventListener('change', (e) => settings.set('autoLocate', e.target.checked));
  $('.js-lochelp', el).addEventListener('click', () => openLocationHelp(false));
  $('.js-help', el).addEventListener('click', openWelcome);
  $('.js-about', el).addEventListener('click', openAbout);
  sheet.open(el, { tall: true });
}

function openWelcome() {
  const installTip = isIOS() && !isStandalone()
    ? '<div class="card warn"><b>Install it:</b> tap Share <span class="share-ico">⬆︎</span> then <b>Add to Home Screen</b>. It opens full screen and keeps its offline data.</div>' : '';
  const el = h(`<div class="welcome">
    <div class="sheet-head"><h3>Marion Map</h3><button class="icon-btn js-close" aria-label="Close">✕</button></div>
    <p class="lead">Property lines and landowners for Marion County, with GPS, waypoints and offline maps.</p>
    <ul class="tips-list">
      <li><b>Tap a parcel</b> for the owner, acres, parcel number and deed.</li>
      <li><b>Long-press</b> anywhere, or tap <b>+</b>, to drop a waypoint.</li>
      <li><b>Arrow button</b> shows where you are. Tap again and the map turns with you.</li>
      <li><b>Search</b> finds owners, parcel numbers, addresses, coordinates and sections.</li>
      <li><b>Layers</b> has 6-inch state imagery, LiDAR hillshade, contours, section lines and flood zones.</li>
      <li>Property lines work with <b>no signal</b>. Save imagery for an area in <b>Offline maps</b>.</li>
    </ul>
    ${installTip}
    <div class="btn-row"><button class="btn btn-primary js-close js-ok">Get started</button></div>
  </div>`);
  $('.js-ok', el).addEventListener('click', () => settings.set('welcomed', true));
  sheet.open(el, { onClose: () => settings.set('welcomed', true) });
}

function openAbout() {
  const m = P.getMeta() || {};
  const el = h(`<div class="about">
    <div class="sheet-head"><h3>About</h3><button class="icon-btn js-close" aria-label="Close">✕</button></div>
    <p>${APP_NAME} ${APP_VERSION}. A personal map for Marion County, Mississippi.</p>
    <h4>Data</h4>
    <ul class="src">
      <li><b>Parcels and owners:</b> ${esc(m.source || 'MDEM Cadastral Framework (MDEQ / MARIS)')}${m.parcels ? `, ${m.parcels.toLocaleString()} parcels` : ''}. Updated yearly; about a year behind the county.</li>
      <li><b>Satellite:</b> Esri World Imagery.</li>
      <li><b>6-inch imagery, LiDAR hillshade, contours, sections:</b> MARIS (Mississippi Automated Resource Information System).</li>
      <li><b>Topo and elevation:</b> USGS The National Map.</li>
      <li><b>Flood zones:</b> FEMA National Flood Hazard Layer.</li>
    </ul>
    <h4>Good to know</h4>
    <ul class="src">
      <li>Tax map lines are approximate and are not a survey.</li>
      <li>Green means government-owned, not open to the public. Check MDWFP rules before hunting any public land.</li>
      <li>Waypoints and tracks stay on this phone. Export a GPX now and then as a backup.</li>
      <li>For current ownership, check the county: <a href="${LINKS.landRoll}" target="_blank" rel="noopener">land roll</a> · <a href="${LINKS.taxMaps}" target="_blank" rel="noopener">tax maps</a>.</li>
    </ul>
    ${m.built ? `<p class="fine">Parcel file built ${esc(m.built)} · version ${esc(m.version)}</p>` : ''}
  </div>`);
  sheet.open(el, { tall: true });
}

// Close sheets with Escape on desktop
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (panel.isOpen()) panel.close();
  else if (sheet.isOpen()) sheet.close();
  else if (measure.active) measure.stop();
  else stopPlacing();
});

// Expose for debugging in the console
window.marionMap = { map, ud, locator, P, state };
