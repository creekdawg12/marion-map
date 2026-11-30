// Waypoints, tracks and saved shapes: map rendering, editors, list, import and export
import { WAYPOINT_TYPES, COLORS } from './config.js';
import { items, settings } from './store.js';
import { $, $$, h, esc, uid, debounce, distance, bearing, cardinal, fmtDist, fmtArea, fmtCoord, fmtDate, fmtDuration,
  lineLength, ringArea, shareOrDownload, copyText, directionsUrl } from './util.js';
import { sheet, panel, toast, confirmBox } from './ui.js';

const typeOf = (id) => WAYPOINT_TYPES.find((t) => t.id === id) || WAYPOINT_TYPES[0];

export class UserData {
  constructor(map, { getPos }) {
    this.map = map;
    this.getPos = getPos;
    this.list = [];
    this.markers = new Map();
    this.visible = true;
    this.lastMarkerTap = 0;
    map.on('zoom', () => document.body.classList.toggle('wp-labels', map.getZoom() >= 12.5));
    document.body.classList.toggle('wp-labels', map.getZoom() >= 12.5);
  }

  async load() {
    try { this.list = (await items.all()).filter((x) => ['wpt', 'trk', 'shape'].includes(x.kind)); } catch (e) { console.warn(e); this.list = []; }
    this.render();
  }

  get(id) { return this.list.find((x) => x.id === id); }
  byKind(kind) { return this.list.filter((x) => x.kind === kind).sort((a, b) => b.created - a.created); }

  async save(item) {
    item.updated = Date.now();
    const i = this.list.findIndex((x) => x.id === item.id);
    if (i >= 0) this.list[i] = item; else this.list.push(item);
    await items.put(item);
    this.render();
  }

  async remove(id) {
    this.list = this.list.filter((x) => x.id !== id);
    await items.del(id);
    this.render();
  }

  setVisible(v) {
    this.visible = v;
    this.render();
  }

  // ---------- Map rendering ----------
  render() {
    const wpts = this.visible ? this.list.filter((x) => x.kind === 'wpt') : [];
    const keep = new Set(wpts.map((w) => w.id));
    for (const [id, m] of this.markers) if (!keep.has(id)) { m.remove(); this.markers.delete(id); }
    for (const w of wpts) {
      let m = this.markers.get(w.id);
      if (!m) {
        const el = document.createElement('div');
        el.className = 'wp';
        el.addEventListener('click', (e) => { e.stopPropagation(); this.lastMarkerTap = Date.now(); this.openWaypoint(w.id); });
        m = new maplibregl.Marker({ element: el, anchor: 'center' }).setLngLat([w.lon, w.lat]).addTo(this.map);
        this.markers.set(w.id, m);
      }
      m.setLngLat([w.lon, w.lat]);
      const el = m.getElement();
      el.style.setProperty('--c', w.color || COLORS[0]);
      el.innerHTML = `<div class="wp-icon">${typeOf(w.type).icon}</div><div class="wp-label">${esc(w.name)}</div>`;
    }
    const feats = [];
    if (this.visible) {
      for (const x of this.list) {
        if (x.kind === 'trk') feats.push({ type: 'Feature', properties: { id: x.id, color: x.color || '#ff3b30' }, geometry: { type: 'LineString', coordinates: x.coords } });
        if (x.kind === 'shape') feats.push({ type: 'Feature', properties: { id: x.id, color: x.color || '#00e5ff' }, geometry: x.geom });
      }
    }
    this.map.getSource('userdata')?.setData({ type: 'FeatureCollection', features: feats });
  }

  // ---------- Waypoints ----------
  async addWaypoint(lngLat, opts = {}) {
    const n = this.byKind('wpt').length + 1;
    const w = {
      id: uid('w'), kind: 'wpt', name: opts.name || `Waypoint ${n}`, type: opts.type || settings.get('lastType', 'pin'),
      color: opts.color || settings.get('lastColor', COLORS[0]), notes: '', lon: +lngLat.lng.toFixed(7), lat: +lngLat.lat.toFixed(7), created: Date.now(),
    };
    await this.save(w);
    this.openWaypoint(w.id, true);
    return w;
  }

  relTo(lon, lat) {
    const me = this.getPos();
    if (!me) return '';
    const d = distance(me, [lon, lat]);
    if (d < 3) return 'You are here';
    return `${fmtDist(d)} ${cardinal(bearing(me, [lon, lat]))} of you`;
  }

  openWaypoint(id, isNew = false) {
    const w = this.get(id);
    if (!w) return;
    const fmt = settings.get('coordFmt', 'dd');
    const el = h(`<div class="wp-sheet">
      <div class="sheet-head">
        <div class="wp-big" style="--c:${esc(w.color)}">${typeOf(w.type).icon}</div>
        <input class="title-input js-name" value="${esc(w.name)}" maxlength="60" aria-label="Waypoint name">
        <button class="icon-btn js-close" aria-label="Close">✕</button>
      </div>
      <div class="meta-line"><button class="link js-copy">${esc(fmtCoord([w.lon, w.lat], fmt))}</button><span class="js-rel">${esc(this.relTo(w.lon, w.lat))}</span></div>
      <div class="type-grid no-drag">${WAYPOINT_TYPES.map((t) => `<button class="type-btn${t.id === w.type ? ' on' : ''}" data-type="${t.id}" title="${t.name}"><span>${t.icon}</span><small>${t.name}</small></button>`).join('')}</div>
      <div class="swatches">${COLORS.map((c) => `<button class="swatch${c === w.color ? ' on' : ''}" data-color="${c}" style="--c:${c}" aria-label="Color"></button>`).join('')}</div>
      <textarea class="field js-notes" rows="2" placeholder="Notes">${esc(w.notes || '')}</textarea>
      <div class="meta-small">Added ${esc(fmtDate(w.created))}</div>
      <div class="btn-row">
        <a class="btn" href="${directionsUrl(w.lat, w.lon)}" target="_blank" rel="noopener">Directions</a>
        <button class="btn js-move">Move</button>
        <button class="btn btn-danger js-del">Delete</button>
        <button class="btn btn-primary js-close">Done</button>
      </div>
    </div>`);
    const persist = debounce(() => this.save(w), 300);
    $('.js-name', el).addEventListener('input', (e) => { w.name = e.target.value.trim() || 'Waypoint'; persist(); });
    $('.js-notes', el).addEventListener('input', (e) => { w.notes = e.target.value; persist(); });
    $$('.type-btn', el).forEach((b) => b.addEventListener('click', () => {
      w.type = b.dataset.type; settings.set('lastType', w.type);
      $$('.type-btn', el).forEach((x) => x.classList.toggle('on', x === b));
      $('.wp-big', el).textContent = typeOf(w.type).icon;
      if (w.name.match(/^(Waypoint|Pin|Stand|Blind|Feeder|Camera|Food plot|Deer|Turkey|Hog|Blood trail|Water|Parking|Gate|Camp|Corner|Flag|Hazard)( \d+)?$/)) {
        const n = this.byKind('wpt').filter((x) => x.type === w.type).length;
        w.name = `${typeOf(w.type).name} ${n}`;
        $('.js-name', el).value = w.name;
      }
      this.save(w);
    }));
    $$('.swatch', el).forEach((b) => b.addEventListener('click', () => {
      w.color = b.dataset.color; settings.set('lastColor', w.color);
      $$('.swatch', el).forEach((x) => x.classList.toggle('on', x === b));
      $('.wp-big', el).style.setProperty('--c', w.color);
      this.save(w);
    }));
    $('.js-copy', el).addEventListener('click', async () => { if (await copyText(`${w.lat.toFixed(6)}, ${w.lon.toFixed(6)}`)) toast('Coordinates copied'); });
    $('.js-move', el).addEventListener('click', () => {
      if (!this.startPlacing) return;
      this.map.easeTo({ center: [w.lon, w.lat], duration: 300 });
      this.startPlacing((ll) => {
        w.lon = +ll.lng.toFixed(7); w.lat = +ll.lat.toFixed(7);
        this.save(w);
        toast(`Moved ${w.name}`);
      }, `Drag the map to move "${w.name}"`);
    });
    $('.js-del', el).addEventListener('click', async () => {
      if (await confirmBox(`Delete "${w.name}"?`, 'Delete', true)) { await this.remove(w.id); sheet.close(); }
    });
    sheet.open(el);
    if (isNew) setTimeout(() => { const i = $('.js-name', el); i.focus(); i.select(); }, 250);
  }

  // ---------- Tracks and shapes ----------
  async saveTrack(coords, times, name) {
    const t = { id: uid('t'), kind: 'trk', name: name || `Track ${fmtDate(times[0] || Date.now())}`, color: '#ff3b30', notes: '', coords, times,
      distance: lineLength(coords), created: times[0] || Date.now() };
    await this.save(t);
    return t;
  }

  async saveShape(geom, stats, name) {
    const n = this.byKind('shape').length + 1;
    const s = { id: uid('s'), kind: 'shape', name: name || (geom.type === 'Polygon' ? `Area ${n}` : `Line ${n}`), color: '#00e5ff', notes: '',
      geom, distance: stats.distance, area: stats.area, created: Date.now() };
    await this.save(s);
    return s;
  }

  stats(x) {
    if (x.kind === 'trk') {
      const dur = x.times && x.times.length > 1 ? x.times[x.times.length - 1] - x.times[0] : 0;
      return `${fmtDist(x.distance || lineLength(x.coords))}${dur ? ' · ' + fmtDuration(dur) : ''}`;
    }
    if (x.kind === 'shape') {
      if (x.geom.type === 'Polygon') return `${fmtArea(x.area || ringArea(x.geom.coordinates[0]))} · ${fmtDist(x.distance || 0)} around`;
      return fmtDist(x.distance || lineLength(x.geom.coordinates));
    }
    return '';
  }

  openFeature(id) {
    const x = this.get(id);
    if (!x) return;
    if (x.kind === 'wpt') return this.openWaypoint(id);
    const el = h(`<div>
      <div class="sheet-head">
        <div class="wp-big line" style="--c:${esc(x.color)}">${x.kind === 'trk' ? '〰' : x.geom.type === 'Polygon' ? '▱' : '📏'}</div>
        <input class="title-input js-name" value="${esc(x.name)}" maxlength="60" aria-label="Name">
        <button class="icon-btn js-close" aria-label="Close">✕</button>
      </div>
      <div class="big-stat">${esc(this.stats(x))}</div>
      <div class="swatches">${COLORS.map((c) => `<button class="swatch${c === x.color ? ' on' : ''}" data-color="${c}" style="--c:${c}"></button>`).join('')}</div>
      <textarea class="field js-notes" rows="2" placeholder="Notes">${esc(x.notes || '')}</textarea>
      <div class="meta-small">${x.kind === 'trk' ? 'Recorded' : 'Saved'} ${esc(fmtDate(x.created))}</div>
      <div class="btn-row">
        <button class="btn js-zoom">Zoom to</button>
        <button class="btn js-gpx">Export GPX</button>
        <button class="btn btn-danger js-del">Delete</button>
        <button class="btn btn-primary js-close">Done</button>
      </div></div>`);
    const persist = debounce(() => this.save(x), 300);
    $('.js-name', el).addEventListener('input', (e) => { x.name = e.target.value.trim() || 'Untitled'; persist(); });
    $('.js-notes', el).addEventListener('input', (e) => { x.notes = e.target.value; persist(); });
    $$('.swatch', el).forEach((b) => b.addEventListener('click', () => {
      x.color = b.dataset.color;
      $$('.swatch', el).forEach((s) => s.classList.toggle('on', s === b));
      $('.wp-big', el).style.setProperty('--c', x.color);
      this.save(x);
    }));
    $('.js-zoom', el).addEventListener('click', () => this.zoomTo(x));
    $('.js-gpx', el).addEventListener('click', () => this.exportGPX([x]));
    $('.js-del', el).addEventListener('click', async () => {
      if (await confirmBox(`Delete "${x.name}"?`, 'Delete', true)) { await this.remove(x.id); sheet.close(); }
    });
    sheet.open(el);
  }

  coordsOf(x) {
    if (x.kind === 'wpt') return [[x.lon, x.lat]];
    if (x.kind === 'trk') return x.coords;
    return x.geom.type === 'Polygon' ? x.geom.coordinates[0] : x.geom.coordinates;
  }

  zoomTo(x) {
    const c = this.coordsOf(x);
    if (c.length === 1) { this.map.flyTo({ center: c[0], zoom: Math.max(this.map.getZoom(), 16) }); return; }
    const b = c.reduce((acc, p) => [Math.min(acc[0], p[0]), Math.min(acc[1], p[1]), Math.max(acc[2], p[0]), Math.max(acc[3], p[1])], [180, 90, -180, -90]);
    this.map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 90, bottom: 260, left: 40, right: 40 }, maxZoom: 17 });
  }

  search(q) {
    const s = q.trim().toLowerCase();
    if (!s) return [];
    return this.list.filter((x) => (x.name || '').toLowerCase().includes(s) || (x.notes || '').toLowerCase().includes(s)).slice(0, 20);
  }

  // ---------- List panel ----------
  openList(tab = 'wpt') {
    const me = this.getPos();
    const row = (x) => {
      const icon = x.kind === 'wpt' ? typeOf(x.type).icon : x.kind === 'trk' ? '〰' : x.geom.type === 'Polygon' ? '▱' : '📏';
      let sub = x.kind === 'wpt' ? (me ? `${fmtDist(distance(me, [x.lon, x.lat]))} ${cardinal(bearing(me, [x.lon, x.lat]))}` : fmtDate(x.created)) : this.stats(x);
      return `<button class="list-row" data-id="${x.id}"><span class="list-icon" style="--c:${esc(x.color)}">${icon}</span>
        <span class="list-text"><b>${esc(x.name)}</b><small>${esc(sub)}</small></span><span class="chev">›</span></button>`;
    };
    const kinds = [['wpt', 'Waypoints'], ['trk', 'Tracks'], ['shape', 'Shapes']];
    const el = h(`<div class="panel-inner">
      <div class="panel-head"><button class="icon-btn js-close" aria-label="Back">‹</button><h2>My data</h2>
        <label class="btn btn-small">Import<input type="file" class="js-import" accept=".gpx,.kml,.geojson,.json,.csv,text/csv,application/gpx+xml,application/vnd.google-earth.kml+xml,application/geo+json,application/json" hidden></label>
        <button class="btn btn-small js-export">Export</button></div>
      <div class="seg">${kinds.map(([k, n]) => `<button data-tab="${k}" class="${k === tab ? 'on' : ''}">${n} <small>${this.byKind(k).length}</small></button>`).join('')}</div>
      <div class="list js-list"></div>
      <p class="hint">Saved on this phone. Export now and then to keep a backup (GPX works in onX, Gaia and Google Earth). Import also takes a Redfin listings download (.csv).</p>
    </div>`);
    const fill = (k) => {
      const arr = this.byKind(k);
      if (k === 'wpt' && me) arr.sort((a, b) => distance(me, [a.lon, a.lat]) - distance(me, [b.lon, b.lat]));
      $('.js-list', el).innerHTML = arr.length ? arr.map(row).join('')
        : `<p class="empty">${k === 'wpt' ? 'No waypoints yet. Long-press the map or tap + to drop one.' : k === 'trk' ? 'No tracks yet. Start one from the menu.' : 'No shapes yet. Measure a line or area and tap Save.'}</p>`;
      $$('.list-row', el).forEach((b) => b.addEventListener('click', () => {
        const x = this.get(b.dataset.id);
        panel.close();
        this.zoomTo(x);
        setTimeout(() => this.openFeature(x.id), 350);
      }));
    };
    $$('.seg button', el).forEach((b) => b.addEventListener('click', () => {
      $$('.seg button', el).forEach((x) => x.classList.toggle('on', x === b));
      fill(b.dataset.tab);
    }));
    $('.js-import', el).addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      const n = await this.importFile(f);
      if (n) { panel.close(); this.openList(tab); }
    });
    $('.js-export', el).addEventListener('click', () => this.exportMenu());
    fill(tab);
    panel.open(el);
  }

  exportMenu() {
    const el = h(`<div><div class="sheet-head"><h3>Export my data</h3><button class="icon-btn js-close">✕</button></div>
      <p class="hint">GPX opens in most GPS and mapping apps. GeoJSON keeps areas as polygons.</p>
      <div class="btn-col"><button class="btn btn-primary js-gpx">Export GPX (${this.list.length} items)</button><button class="btn js-geojson">Export GeoJSON</button></div></div>`);
    $('.js-gpx', el).addEventListener('click', () => this.exportGPX(this.list));
    $('.js-geojson', el).addEventListener('click', () => this.exportGeoJSON(this.list));
    sheet.open(el);
  }

  // ---------- Export ----------
  exportGPX(list) {
    if (!list.length) { toast('Nothing to export yet'); return; }
    const x = (s) => esc(s);
    const iso = (t) => new Date(t).toISOString();
    const out = ['<?xml version="1.0" encoding="UTF-8"?>',
      '<gpx version="1.1" creator="Marion Map" xmlns="http://www.topografix.com/GPX/1/1">',
      `<metadata><name>Marion Map export</name><time>${iso(Date.now())}</time></metadata>`];
    for (const w of list.filter((i) => i.kind === 'wpt')) {
      out.push(`<wpt lat="${w.lat}" lon="${w.lon}"><time>${iso(w.created)}</time><name>${x(w.name)}</name>${w.notes ? `<desc>${x(w.notes)}</desc>` : ''}<sym>${x(typeOf(w.type).name)}</sym><type>${x(w.type)}</type></wpt>`);
    }
    for (const t of list.filter((i) => i.kind !== 'wpt')) {
      const coords = this.coordsOf(t);
      const ring = t.kind === 'shape' && t.geom.type === 'Polygon';
      const pts = coords.map((c, k) => `<trkpt lat="${c[1]}" lon="${c[0]}">${t.times && t.times[k] ? `<time>${iso(t.times[k])}</time>` : ''}</trkpt>`).join('');
      out.push(`<trk><name>${x(t.name)}</name>${t.notes ? `<desc>${x(t.notes)}</desc>` : ''}<type>${ring ? 'area' : t.kind === 'trk' ? 'track' : 'line'}</type><trkseg>${pts}</trkseg></trk>`);
    }
    out.push('</gpx>');
    const name = list.length === 1 ? `${list[0].name.replace(/[^\w -]+/g, '').trim() || 'export'}.gpx` : `marion-map-${new Date().toISOString().slice(0, 10)}.gpx`;
    shareOrDownload(name, out.join('\n'), 'application/gpx+xml');
  }

  exportGeoJSON(list) {
    if (!list.length) { toast('Nothing to export yet'); return; }
    const feats = list.map((i) => ({
      type: 'Feature',
      properties: { name: i.name, kind: i.kind, type: i.type, notes: i.notes, color: i.color, created: new Date(i.created).toISOString() },
      geometry: i.kind === 'wpt' ? { type: 'Point', coordinates: [i.lon, i.lat] } : i.kind === 'trk' ? { type: 'LineString', coordinates: i.coords } : i.geom,
    }));
    shareOrDownload(`marion-map-${new Date().toISOString().slice(0, 10)}.geojson`, JSON.stringify({ type: 'FeatureCollection', features: feats }), 'application/geo+json');
  }

  // ---------- Import ----------
  async importFile(file) {
    try {
      const text = await file.text();
      const name = file.name.toLowerCase();
      if ((name.endsWith('.csv') || /^\uFEFF?"?[A-Z ]+"?,/.test(text.slice(0, 40))) && this.importCSV) return this.importCSV(text);
      let gj;
      if (name.endsWith('.gpx') || text.includes('<gpx')) gj = toGeoJSON.gpx(new DOMParser().parseFromString(text, 'text/xml'));
      else if (name.endsWith('.kml') || text.includes('<kml')) gj = toGeoJSON.kml(new DOMParser().parseFromString(text, 'text/xml'));
      else gj = JSON.parse(text);
      const feats = gj.type === 'FeatureCollection' ? gj.features : gj.type === 'Feature' ? [gj] : [{ type: 'Feature', properties: {}, geometry: gj }];
      const added = [];
      const now = Date.now();
      const push = (g, p, k) => {
        const nm = (p.name || p.Name || p.title || '').toString().slice(0, 60);
        const notes = (p.desc || p.description || p.notes || p.cmt || '').toString().slice(0, 500);
        const color = /^#[0-9a-f]{6}$/i.test(p.color || p.stroke || p['marker-color'] || '') ? (p.color || p.stroke || p['marker-color']) : null;
        if (g.type === 'Point') {
          const known = WAYPOINT_TYPES.find((t) => t.id === p.type || t.name.toLowerCase() === String(p.sym || '').toLowerCase());
          added.push({ id: uid('w'), kind: 'wpt', name: nm || `Imported ${k + 1}`, type: known ? known.id : 'pin', color: color || COLORS[0], notes, lon: g.coordinates[0], lat: g.coordinates[1], created: now + k });
        } else if (g.type === 'LineString') {
          const c = g.coordinates.map((q) => [q[0], q[1]]);
          if (c.length < 2) return;
          const isArea = p.type === 'area' || (p.kind === 'shape' && c.length > 3 && c[0][0] === c[c.length - 1][0] && c[0][1] === c[c.length - 1][1]);
          if (isArea) added.push({ id: uid('s'), kind: 'shape', name: nm || 'Imported area', color: color || '#00e5ff', notes, geom: { type: 'Polygon', coordinates: [c] }, distance: lineLength(c), area: ringArea(c), created: now + k });
          else if (p.kind === 'shape' || p.type === 'line') added.push({ id: uid('s'), kind: 'shape', name: nm || 'Imported line', color: color || '#00e5ff', notes, geom: { type: 'LineString', coordinates: c }, distance: lineLength(c), area: 0, created: now + k });
          else {
            const times = (p.coordinateProperties && p.coordinateProperties.times) || null;
            added.push({ id: uid('t'), kind: 'trk', name: nm || 'Imported track', color: color || '#ff3b30', notes, coords: c, times: Array.isArray(times) ? times.map((t) => Date.parse(t) || 0) : null, distance: lineLength(c), created: now + k });
          }
        } else if (g.type === 'Polygon') {
          const ring = g.coordinates[0].map((q) => [q[0], q[1]]);
          added.push({ id: uid('s'), kind: 'shape', name: nm || 'Imported area', color: color || '#00e5ff', notes, geom: { type: 'Polygon', coordinates: [ring] }, distance: lineLength(ring), area: ringArea(ring), created: now + k });
        } else if (g.type === 'MultiLineString' || g.type === 'MultiPolygon' || g.type === 'MultiPoint') {
          const single = g.type.replace('Multi', '');
          g.coordinates.forEach((c) => push({ type: single, coordinates: c }, p, k));
        } else if (g.type === 'GeometryCollection') g.geometries.forEach((gg) => push(gg, p, k));
      };
      feats.forEach((f, k) => f && f.geometry && push(f.geometry, f.properties || {}, k));
      if (!added.length) { toast('No waypoints, tracks or areas found in that file'); return 0; }
      await items.putMany(added);
      this.list.push(...added);
      this.render();
      toast(`Imported ${added.length} item${added.length === 1 ? '' : 's'}`);
      this.zoomToItems(added);
      return added.length;
    } catch (e) {
      console.error(e);
      toast('Could not read that file');
      return 0;
    }
  }

  zoomToItems(list) {
    const pts = list.flatMap((x) => this.coordsOf(x));
    if (!pts.length) return;
    const b = pts.reduce((acc, p) => [Math.min(acc[0], p[0]), Math.min(acc[1], p[1]), Math.max(acc[2], p[0]), Math.max(acc[3], p[1])], [180, 90, -180, -90]);
    if (b[0] === b[2] && b[1] === b[3]) this.map.flyTo({ center: [b[0], b[1]], zoom: 15 });
    else this.map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 60, maxZoom: 16 });
  }
}
