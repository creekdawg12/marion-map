// For-sale listings imported from a Redfin CSV download. Stored only on this device:
// MLS data is licensed for personal use, so it never goes on the public site.
import { settings } from './store.js';
import { h, esc, fmtDate, directionsUrl } from './util.js';
import { sheet, toast, confirmBox } from './ui.js';

const KEY = 'listings';

// Small CSV parser (quoted fields, commas and newlines inside quotes)
function parseCSV(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

export function looksLikeRedfin(text) {
  const head = text.slice(0, 600).toUpperCase();
  return head.includes('LATITUDE') && head.includes('LONGITUDE') && head.includes('PRICE') && head.includes('ADDRESS');
}

function num(v) {
  const n = parseFloat(String(v || '').replace(/[$,\s]/g, ''));
  return isNaN(n) ? null : n;
}

export function shortPrice(p) {
  if (!p) return '';
  if (p >= 1e6) return `$${(p / 1e6).toFixed(p >= 1e7 ? 0 : 1)}M`;
  if (p >= 1000) return `$${Math.round(p / 1000)}K`;
  return `$${p}`;
}

export function parseRedfin(text) {
  const rows = parseCSV(text.replace(/^﻿/, ''));
  const head = rows.shift().map((x) => x.trim().toUpperCase());
  const at = (name) => head.findIndex((x) => x === name || x.startsWith(name));
  const ix = {
    type: at('PROPERTY TYPE'), addr: at('ADDRESS'), city: at('CITY'), state: at('STATE'), zip: at('ZIP'),
    price: at('PRICE'), beds: at('BEDS'), baths: at('BATHS'), sqft: at('SQUARE FEET'), lot: at('LOT SIZE'),
    year: at('YEAR BUILT'), dom: at('DAYS ON MARKET'), status: at('STATUS'), url: at('URL'), mls: at('MLS#'),
    source: at('SOURCE'), lat: at('LATITUDE'), lon: at('LONGITUDE'), sale: at('SALE TYPE'),
  };
  const get = (r, k) => (ix[k] >= 0 ? (r[ix[k]] || '').trim() : '');
  const out = [];
  for (const r of rows) {
    const lat = num(get(r, 'lat')), lon = num(get(r, 'lon'));
    if (lat == null || lon == null || !lat || !lon) continue; // disclaimer rows, missing coordinates
    const sale = get(r, 'sale').toUpperCase(), status = get(r, 'status').toUpperCase();
    if (sale.includes('SOLD') || sale.includes('PAST') || status === 'SOLD') continue; // keep only current listings
    const lotSqft = num(get(r, 'lot'));
    out.push({
      type: get(r, 'type'), address: get(r, 'addr'), city: get(r, 'city'), state: get(r, 'state'), zip: get(r, 'zip'),
      price: num(get(r, 'price')), beds: num(get(r, 'beds')), baths: num(get(r, 'baths')), sqft: num(get(r, 'sqft')),
      acres: lotSqft ? Math.round((lotSqft / 43560) * 100) / 100 : null, year: num(get(r, 'year')), dom: num(get(r, 'dom')),
      status: get(r, 'status'), url: get(r, 'url'), mls: get(r, 'mls'), source: get(r, 'source'),
      lat: +lat.toFixed(6), lon: +lon.toFixed(6),
    });
  }
  return dedupe(out);
}

// The same home is often listed by two MLS boards and Redfin shows both: keep the fuller row
function dedupe(rows) {
  const norm = (a) => a.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const houseNo = (a) => parseInt(a, 10) || 0;
  const filled = (x) => ['beds', 'baths', 'sqft', 'acres', 'year', 'mls', 'url'].filter((k) => x[k] != null && x[k] !== '').length;
  const same = (a, b) => a.price && a.price === b.price && (norm(a.address) === norm(b.address)
    || (houseNo(a.address) > 0 && houseNo(a.address) === houseNo(b.address) && Math.abs(a.lat - b.lat) < 0.01 && Math.abs(a.lon - b.lon) < 0.01));
  const out = [];
  for (const x of rows) {
    const j = out.findIndex((y) => same(x, y));
    if (j < 0) out.push(x);
    else if (filled(x) > filled(out[j])) out[j] = x;
  }
  return out;
}

export class Listings {
  constructor(map, { onParcelAt } = {}) {
    this.map = map;
    this.onParcelAt = onParcelAt;
    this.data = settings.get(KEY, null); // { imported, source, rows }
  }

  get rows() { return (this.data && this.data.rows) || []; }
  count() { return this.rows.length; }
  summary() {
    if (!this.data || !this.rows.length) return 'No listings loaded yet';
    return `${this.rows.length} listings from ${this.data.source || 'Redfin'}, ${fmtDate(this.data.imported)}`;
  }

  render() {
    const feats = this.rows.map((x, k) => ({
      type: 'Feature',
      properties: { k, p: shortPrice(x.price), a: x.acres && x.acres >= 1 ? `${x.acres < 10 ? x.acres.toFixed(1) : Math.round(x.acres)} ac` : '', land: /land|lot/i.test(x.type) ? 1 : 0 },
      geometry: { type: 'Point', coordinates: [x.lon, x.lat] },
    }));
    this.map.getSource('listings')?.setData({ type: 'FeatureCollection', features: feats });
  }

  async importText(text, source = 'Redfin') {
    if (!looksLikeRedfin(text)) { toast('That file is not a Redfin listings download'); return 0; }
    const rows = parseRedfin(text);
    if (!rows.length) { toast('No listings with map locations in that file'); return 0; }
    this.data = { imported: Date.now(), source, rows };
    settings.set(KEY, this.data);
    this.render();
    toast(`Loaded ${rows.length} listings`);
    return rows.length;
  }

  async importFile(file) {
    try { return await this.importText(await file.text()); }
    catch (e) { console.error(e); toast('Could not read that file'); return 0; }
  }

  async clear() {
    if (!(await confirmBox('Remove all imported listings from this phone?', 'Remove', true))) return false;
    this.data = null;
    settings.set(KEY, null);
    this.render();
    return true;
  }

  open(k) {
    const x = this.rows[k];
    if (!x) return;
    const facts = [x.type, x.acres ? `${x.acres} ac` : '', x.beds ? `${x.beds} bd` : '', x.baths ? `${x.baths} ba` : '', x.sqft ? `${x.sqft.toLocaleString()} sq ft` : '', x.year ? `built ${x.year}` : '']
      .filter(Boolean).join(' · ');
    const el = h(`<div>
      <div class="sheet-head"><div class="ph"><h3>${x.price ? `$${x.price.toLocaleString()}` : 'Price not listed'}</h3>
        <div class="ph-sub">${esc(facts)}</div></div><button class="icon-btn js-close" aria-label="Close">✕</button></div>
      <dl class="kv">
        <div class="kv-row"><dt>Address</dt><dd>${esc([x.address, x.city, x.state, x.zip].filter(Boolean).join(', '))}</dd></div>
        ${x.dom != null ? `<div class="kv-row"><dt>On market</dt><dd>${x.dom} days</dd></div>` : ''}
        ${x.status ? `<div class="kv-row"><dt>Status</dt><dd>${esc(x.status)}</dd></div>` : ''}
        ${x.mls ? `<div class="kv-row"><dt>MLS #</dt><dd>${esc(x.mls)}${x.source ? ` (${esc(x.source)})` : ''}</dd></div>` : ''}
      </dl>
      <div class="btn-row">
        ${x.url ? `<a class="btn btn-primary" href="${esc(x.url)}" target="_blank" rel="noopener">View listing</a>` : ''}
        <button class="btn js-parcel">Parcel and owner</button>
        <a class="btn" href="${directionsUrl(x.lat, x.lon)}" target="_blank" rel="noopener">Directions</a>
      </div>
      <p class="fine">Imported ${esc(fmtDate(this.data.imported))} from ${esc(this.data.source || 'Redfin')}. Listing details come from the local MLS for personal use and can change daily. The pin is the listing's map point; check the parcel lines against the listing.</p>
    </div>`);
    el.querySelector('.js-parcel').addEventListener('click', () => { if (this.onParcelAt) this.onParcelAt([x.lon, x.lat]); });
    sheet.open(el, { compact: true });
  }
}
