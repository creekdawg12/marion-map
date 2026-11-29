// Slice parcels.geojson and labels.geojson into Mapbox Vector Tiles.
// Usage: node tools/tile.mjs <build_dir>
// Writes <build_dir>/tiles.bin: repeated records of [z u8][x u32][y u32][len u32][mvt bytes]
import fs from 'node:fs';
import path from 'node:path';
import GeoJSONVT from 'geojson-vt';
import vtpbf from 'vt-pbf';

const buildDir = process.argv[2];
if (!buildDir) { console.error('usage: node tools/tile.mjs <build_dir>'); process.exit(1); }

const MINZ = 10, MAXZ = 16, LABEL_MINZ = 13;
const read = (f) => JSON.parse(fs.readFileSync(path.join(buildDir, f), 'utf8'));
const parcels = read('parcels.geojson');
const labels = read('labels.geojson');

const base = { maxZoom: MAXZ, indexMaxZoom: 6, indexMaxPoints: 100000, extent: 4096, buffer: 64 };
const pIdx = new GeoJSONVT(parcels, { ...base, tolerance: 1.5 });
const lIdx = new GeoJSONVT(labels, { ...base, tolerance: 0 });

// Overall bounds
let minx = 180, miny = 90, maxx = -180, maxy = -90;
const visit = (c) => {
  if (typeof c[0] === 'number') {
    if (c[0] < minx) minx = c[0]; if (c[0] > maxx) maxx = c[0];
    if (c[1] < miny) miny = c[1]; if (c[1] > maxy) maxy = c[1];
  } else c.forEach(visit);
};
parcels.features.forEach((f) => visit(f.geometry.coordinates));

const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

const out = fs.openSync(path.join(buildDir, 'tiles.bin'), 'w');
let count = 0, bytes = 0;
const perZoom = {};
for (let z = MINZ; z <= MAXZ; z++) {
  const x0 = lon2x(minx, z), x1 = lon2x(maxx, z);
  const y0 = lat2y(maxy, z), y1 = lat2y(miny, z);
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      const layers = {};
      const pt = pIdx.getTile(z, x, y);
      if (pt && pt.features.length) layers.parcels = pt;
      if (z >= LABEL_MINZ) {
        const lt = lIdx.getTile(z, x, y);
        if (lt && lt.features.length) layers.labels = lt;
      }
      if (!Object.keys(layers).length) continue;
      const buf = Buffer.from(vtpbf.fromGeojsonVt(layers, { version: 2, extent: 4096 }));
      const head = Buffer.alloc(13);
      head.writeUInt8(z, 0); head.writeUInt32LE(x, 1); head.writeUInt32LE(y, 5); head.writeUInt32LE(buf.length, 9);
      fs.writeSync(out, head); fs.writeSync(out, buf);
      count++; bytes += buf.length;
      perZoom[z] = (perZoom[z] || 0) + 1;
    }
  }
}
fs.closeSync(out);
fs.writeFileSync(path.join(buildDir, 'bounds.json'), JSON.stringify([minx, miny, maxx, maxy]));
console.log(`tiles: ${count}, raw MB: ${(bytes / 1e6).toFixed(1)}`, perZoom);
