// Small helpers: DOM, formatting, geodesy, coordinate parsing, tile math
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function h(html) {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}

export const uid = (p = 'x') => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function throttle(fn, ms) {
  let last = 0, t;
  return (...a) => {
    const now = Date.now();
    clearTimeout(t);
    if (now - last >= ms) { last = now; fn(...a); }
    else t = setTimeout(() => { last = Date.now(); fn(...a); }, ms - (now - last));
  };
}

// ---------- Geodesy ----------
const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

// WGS84 meters per degree at a latitude (accurate for county-scale work)
function scales(lat) {
  const a = 6378137, e2 = 0.00669437999014;
  const s = Math.sin(rad(lat)), w = 1 - e2 * s * s;
  const M = (a * (1 - e2)) / Math.pow(w, 1.5), N = a / Math.sqrt(w);
  return [(Math.PI / 180) * N * Math.cos(rad(lat)), (Math.PI / 180) * M];
}

export function distance(a, b) {
  const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
  const sphere = 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
  if (sphere > 50000) return sphere;
  const [kx, ky] = scales((a[1] + b[1]) / 2);
  return Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * ky);
}

export function bearing(a, b) {
  const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
  const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

export function cardinal(d) {
  return ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'][Math.round(d / 22.5) % 16];
}

export function lineLength(coords) {
  let m = 0;
  for (let i = 1; i < coords.length; i++) m += distance(coords[i - 1], coords[i]);
  return m;
}

// Area of a lon/lat ring in square meters, using WGS84 scales at the ring's latitude
export function ringArea(ring) {
  if (ring.length < 3) return 0;
  const lat0 = ring.reduce((s, p) => s + p[1], 0) / ring.length;
  const [kx, ky] = scales(lat0);
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j][0] * kx) * (ring[i][1] * ky) - (ring[i][0] * kx) * (ring[j][1] * ky);
  }
  return Math.abs(a / 2);
}

export function circle(center, radiusM, steps = 48) {
  const ring = [];
  const kx = 111320 * Math.cos(rad(center[1])), ky = 110540;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * 2 * Math.PI;
    ring.push([center[0] + (radiusM * Math.cos(t)) / kx, center[1] + (radiusM * Math.sin(t)) / ky]);
  }
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring] } };
}

// ---------- Formatting ----------
export function fmtDist(m) {
  const ft = m * 3.28084;
  if (ft < 1000) return `${Math.round(ft).toLocaleString()} ft`;
  const mi = m / 1609.344;
  return `${mi < 10 ? mi.toFixed(2) : mi.toFixed(1)} mi`;
}

export function fmtArea(m2) {
  const ac = m2 / 4046.8564224;
  if (ac < 1) return `${ac.toFixed(2)} ac (${Math.round(m2 * 10.7639).toLocaleString()} sq ft)`;
  return `${ac < 100 ? ac.toFixed(2) : ac.toFixed(1)} ac`;
}

export const fmtMoney = (n) => (n ? `$${Number(n).toLocaleString()}` : '');

export function fmtAcres(a) {
  if (!a && a !== 0) return '';
  return `${a < 10 ? a.toFixed(2) : a < 100 ? a.toFixed(1) : Math.round(a).toLocaleString()} ac`;
}

export function fmtDuration(ms) {
  const s = Math.floor(ms / 1000), hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60;
  return hh ? `${hh}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}` : `${mm}:${String(ss).padStart(2, '0')}`;
}

export function fmtDate(t) {
  return new Date(t).toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function dms(v, pos, neg, mode) {
  const hemi = v >= 0 ? pos : neg;
  const a = Math.abs(v);
  const d = Math.floor(a);
  if (mode === 'ddm') return `${d}° ${((a - d) * 60).toFixed(3)}′ ${hemi}`;
  const m = Math.floor((a - d) * 60);
  const s = ((a - d) * 60 - m) * 60;
  return `${d}° ${m}′ ${s.toFixed(1)}″ ${hemi}`;
}

export function fmtCoord(lngLat, mode = 'dd') {
  const [lon, lat] = Array.isArray(lngLat) ? lngLat : [lngLat.lng, lngLat.lat];
  if (mode === 'dms' || mode === 'ddm') return `${dms(lat, 'N', 'S', mode)}, ${dms(lon, 'E', 'W', mode)}`;
  return `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
}

// Parse "31.25, -89.83", "31.25 89.83" (west assumed), DMS or DDM with N/S/E/W
export function parseCoords(input) {
  const s = input.trim().toUpperCase().replace(/[°º′'″"]/g, ' ').replace(/,/g, ' ').replace(/\s+/g, ' ');
  if (!/^[-+0-9. NSEW]+$/.test(s)) return null;
  const hemi = s.match(/[NSEW]/g) || [];
  let parts;
  if (hemi.length === 2) {
    const toks = s.split(/([NSEW])/).map((t) => t.trim()).filter(Boolean);
    parts = [];
    let pending = null;
    for (const t of toks) {
      if (/^[NSEW]$/.test(t)) {
        const last = parts[parts.length - 1];
        if (last && !last.h) last.h = t; else pending = t;
      } else {
        parts.push({ nums: t.split(' ').map(Number), h: pending });
        pending = null;
      }
    }
    if (parts.length !== 2 || parts.some((p) => !p.h || p.nums.some(isNaN))) return null;
    const val = (p) => {
      const [d = 0, m = 0, sec = 0] = p.nums;
      let v = Math.abs(d) + m / 60 + sec / 3600;
      if (p.h === 'S' || p.h === 'W') v = -v;
      return v;
    };
    let lat, lon;
    for (const p of parts) (p.h === 'N' || p.h === 'S' ? (lat = val(p)) : (lon = val(p)));
    if (lat == null || lon == null) return null;
    return valid([lon, lat]);
  }
  const nums = s.split(' ').map(Number);
  if (nums.length !== 2 || nums.some(isNaN)) return null;
  let [lat, lon] = nums;
  if ((Math.abs(lat) > 90 && Math.abs(lon) <= 90) || (lat < 0 && lon > 0)) [lat, lon] = [lon, lat]; // typed lon, lat
  if (lon > 0 && lat > 0 && lon > 60 && lon < 130) lon = -lon; // typed without the minus sign
  return valid([lon, lat]);
}
const valid = (c) => (Math.abs(c[1]) <= 90 && Math.abs(c[0]) <= 180 ? c : null);

// ---------- Tiles (matches MapLibre's URL templating) ----------
export const lon2tile = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
export const lat2tile = (lat, z) => {
  const r = rad(lat);
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

function mercCoords(x, y, z) {
  const resolution = (2 * Math.PI * 6378137 / 256) / Math.pow(2, z);
  return [x * resolution - 2 * Math.PI * 6378137 / 2.0, y * resolution - 2 * Math.PI * 6378137 / 2.0];
}

export function tileUrl(template, z, x, y) {
  const yy = Math.pow(2, z) - y - 1;
  const min = mercCoords(x * 256, yy * 256, z), max = mercCoords((x + 1) * 256, (yy + 1) * 256, z);
  return template
    .replace(/{z}/g, String(z)).replace(/{x}/g, String(x)).replace(/{y}/g, String(y))
    .replace(/{bbox-epsg-3857}/g, `${min[0]},${min[1]},${max[0]},${max[1]}`);
}

// ---------- Files ----------
export async function shareOrDownload(filename, text, mime) {
  const blob = new Blob([text], { type: mime });
  try {
    const file = new File([blob], filename, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return true;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return false;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  return true;
}

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

export const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export function directionsUrl(lat, lon) {
  return isIOS() ? `https://maps.apple.com/?daddr=${lat},${lon}&dirflg=d` : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
}
