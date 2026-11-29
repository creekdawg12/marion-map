// Distance and area measuring by tapping points on the map
import { $, fmtDist, fmtArea, lineLength, ringArea } from './util.js';

export class Measure {
  constructor(map, bar, { onSave } = {}) {
    this.map = map;
    this.bar = bar;
    this.onSave = onSave;
    this.active = false;
    this.mode = 'dist';
    this.pts = [];
    $('.js-m-dist', bar).addEventListener('click', () => this.setMode('dist'));
    $('.js-m-area', bar).addEventListener('click', () => this.setMode('area'));
    $('.js-m-undo', bar).addEventListener('click', () => { this.pts.pop(); this.render(); });
    $('.js-m-clear', bar).addEventListener('click', () => { this.pts = []; this.render(); });
    $('.js-m-save', bar).addEventListener('click', () => this.save());
    $('.js-m-done', bar).addEventListener('click', () => this.stop());
  }

  start(mode = 'dist') {
    this.active = true;
    this.pts = [];
    this.bar.hidden = false;
    document.body.classList.add('measuring');
    this.setMode(mode);
  }

  stop() {
    this.active = false;
    this.pts = [];
    this.bar.hidden = true;
    document.body.classList.remove('measuring');
    this.render();
  }

  setMode(m) {
    this.mode = m;
    $('.js-m-dist', this.bar).classList.toggle('on', m === 'dist');
    $('.js-m-area', this.bar).classList.toggle('on', m === 'area');
    this.render();
  }

  add(lngLat) {
    this.pts.push([lngLat.lng, lngLat.lat]);
    this.render();
  }

  geometry() {
    if (this.mode === 'area' && this.pts.length >= 3) return { type: 'Polygon', coordinates: [[...this.pts, this.pts[0]]] };
    if (this.pts.length >= 2) return { type: 'LineString', coordinates: this.pts };
    return null;
  }

  stats() {
    if (this.mode === 'area') {
      const ring = this.pts.length >= 3 ? [...this.pts, this.pts[0]] : this.pts;
      return { distance: lineLength(ring), area: this.pts.length >= 3 ? ringArea(this.pts) : 0 };
    }
    return { distance: lineLength(this.pts), area: 0 };
  }

  render() {
    const feats = this.pts.map((p) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: p } }));
    const g = this.geometry();
    if (g) feats.unshift({ type: 'Feature', properties: {}, geometry: g });
    this.map.getSource('measure')?.setData({ type: 'FeatureCollection', features: feats });
    const out = $('.js-m-out', this.bar);
    const { distance, area } = this.stats();
    if (!this.pts.length) out.textContent = this.mode === 'area' ? 'Tap the corners of an area' : 'Tap points along a line';
    else if (this.mode === 'area') out.textContent = this.pts.length < 3 ? `${this.pts.length} of 3+ corners` : `${fmtArea(area)} · ${fmtDist(distance)} around`;
    else out.textContent = this.pts.length < 2 ? 'Tap the next point' : fmtDist(distance);
    $('.js-m-save', this.bar).disabled = !g;
    $('.js-m-undo', this.bar).disabled = !this.pts.length;
  }

  save() {
    const g = this.geometry();
    if (!g || !this.onSave) return;
    this.onSave(g, this.stats());
    this.pts = [];
    this.render();
  }
}
