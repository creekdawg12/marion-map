// Parcel data: download once, keep in Cache Storage for offline, serve tiles from memory
import { DATA } from './config.js';

const DATA_CACHE = 'mm-data';
let rows = null, cols = null, meta = null, keys = null;
const C = {};

async function openCache() {
  try { return await caches.open(DATA_CACHE); } catch { return null; }
}

async function fetchMeta() {
  const cache = await openCache();
  try {
    const resp = await fetch(DATA.meta, { cache: 'no-store' });
    if (!resp.ok) throw new Error(resp.status);
    if (cache) await cache.put(DATA.meta, resp.clone());
    return await resp.json();
  } catch (e) {
    const hit = cache && (await cache.match(DATA.meta));
    if (hit) return hit.json();
    throw new Error('Parcel data not available offline yet. Open the app once with a signal.');
  }
}

async function withProgress(resp, onProgress) {
  const total = Number(resp.headers.get('content-length')) || 0;
  if (!onProgress || !resp.body || !total) return resp;
  const reader = resp.body.getReader();
  const chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    got += value.length;
    onProgress(Math.min(1, got / total));
  }
  return new Response(new Blob(chunks), { headers: resp.headers });
}

async function cachedFetch(url, onProgress) {
  const cache = await openCache();
  const hit = cache && (await cache.match(url));
  if (hit) return hit;
  let resp = await fetch(url);
  if (!resp.ok) throw new Error(`Could not load ${url} (${resp.status})`);
  resp = await withProgress(resp, onProgress);
  if (cache) await cache.put(url, resp.clone()).catch(() => {});
  return resp;
}

async function dropOldVersions(version) {
  const cache = await openCache();
  if (!cache) return;
  for (const req of await cache.keys()) {
    const u = new URL(req.url);
    const v = u.searchParams.get('v');
    if (v && v !== version) await cache.delete(req);
  }
}

export async function loadParcels(onProgress) {
  meta = await fetchMeta();
  const v = encodeURIComponent(meta.version);
  const [pm, at] = await Promise.all([
    cachedFetch(`${DATA.pmtiles}?v=${v}`, onProgress),
    cachedFetch(`${DATA.attrs}?v=${v}`),
  ]);
  const buf = await pm.arrayBuffer();
  const attrs = await at.json();
  cols = attrs.cols;
  rows = attrs.rows;
  cols.forEach((c, k) => { C[c] = k; });
  dropOldVersions(meta.version);
  const source = {
    getKey: () => 'parcels',
    getBytes: async (offset, length) => ({ data: buf.slice(offset, offset + length) }),
  };
  return { archive: new pmtiles.PMTiles(source), meta, bytes: buf.byteLength };
}

export const getMeta = () => meta;
export const loaded = () => !!rows;
export const count = () => (rows ? rows.length : 0);

export function parcel(i) {
  const r = rows && rows[i];
  if (!r) return null;
  const o = { i };
  cols.forEach((c, k) => { o[c] = r[k]; });
  return o;
}

const norm = (s) => String(s || '').toUpperCase().replace(/[.,&/\\#'"()-]+/g, ' ').replace(/\s+/g, ' ').trim();

function buildKeys() {
  keys = rows.map((r) => norm(`${r[C.owner]} | ${r[C.parno]} | ${r[C.ppin]} | ${r[C.site]} | ${r[C.sub]}`));
}

export function searchParcels(q, limit = 60) {
  if (!rows) return { total: 0, items: [] };
  const nq = norm(q);
  if (nq.length < 2) return { total: 0, items: [] };
  if (!keys) buildKeys();
  const toks = nq.split(' ');
  const compact = nq.replace(/\s/g, '');
  const hits = [];
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    let ok = true;
    for (const t of toks) if (!k.includes(t)) { ok = false; break; }
    if (!ok) continue;
    const r = rows[i];
    let s = 0;
    const owner = norm(r[C.owner]);
    if (owner.startsWith(toks[0])) s += 4;
    if (owner.split(' ').includes(toks[0])) s += 2;
    if (norm(r[C.parno]).replace(/\s/g, '') === compact || String(r[C.ppin]) === nq) s += 20;
    s += Math.min(2, (r[C.acres] || 0) / 80);
    hits.push([s, i]);
  }
  hits.sort((a, b) => b[0] - a[0]);
  return { total: hits.length, items: hits.slice(0, limit).map((x) => x[1]) };
}

export function parcelsByOwner(owner) {
  if (!rows || !owner) return [];
  const out = [];
  for (let i = 0; i < rows.length; i++) if (rows[i][C.owner] === owner) out.push(i);
  return out;
}

// "S12 T2N R14W", "12-2N-14W", "Sec 12 T02N R14W"
export function parseSTR(q) {
  const s = q.toUpperCase().replace(/SEC(TION)?/g, 'S').replace(/[^0-9NSEWTR ]+/g, ' ').trim();
  const m = s.match(/^S?\s*0*(\d{1,2})\s+T?\s*0*(\d{1,2})\s*([NS])\s+R?\s*0*(\d{1,2})\s*([EW])$/);
  return m ? `${m[1]}-${m[2]}${m[3]}-${m[4]}${m[5]}` : null;
}

export function parcelsBySTR(str) {
  if (!rows || !str) return [];
  const out = [];
  const want = str.replace(/^0+/, '');
  for (let i = 0; i < rows.length; i++) if (rows[i][C.str] === want) out.push(i);
  return out;
}

export function boundsOf(indices) {
  let a = 180, b = 90, c = -180, d = -90;
  for (const i of indices) {
    const r = rows[i];
    a = Math.min(a, r[C.minx]); b = Math.min(b, r[C.miny]); c = Math.max(c, r[C.maxx]); d = Math.max(d, r[C.maxy]);
  }
  return [[a, b], [c, d]];
}

export function sumAcres(indices) {
  return indices.reduce((s, i) => s + (rows[i][C.acres] || 0), 0);
}

// Parcel numbers come written many ways ("167-32-000-04-089", "1673200004089.00"); compare digits only
export function parnoKey(parno) {
  const [main, dec = ''] = String(parno || '').trim().split('.');
  return `${main.replace(/\D/g, '')}.${(dec.replace(/\D/g, '') || '00').padEnd(2, '0').slice(0, 2)}`;
}
let byKey = null;
export function findByParno(parno) {
  if (!rows) return [];
  if (!byKey) {
    byKey = new Map();
    rows.forEach((r, i) => {
      const k = parnoKey(r[C.parno]);
      if (!byKey.has(k)) byKey.set(k, []);
      byKey.get(k).push(i);
    });
  }
  return byKey.get(parnoKey(parno)) || [];
}
