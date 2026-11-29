// Parcels for sale: the State's tax-forfeited inventory (data/forsale.json) plus parcels you mark yourself
import { items } from './store.js';
import { uid } from './util.js';
import * as P from './parcels.js';

const URL_ = 'data/forsale.json';
const CACHE = 'mm-data';

export class ForSale {
  constructor(map) {
    this.map = map;
    this.state = new Map();   // parcel index -> state listing
    this.mine = new Map();    // parcel index -> your mark
    this.updated = null;
    this.sourceUrl = null;
  }

  async load() {
    let data = null;
    try {
      const r = await fetch(URL_, { cache: 'no-store' });
      if (!r.ok) throw new Error(r.status);
      const c = await caches.open(CACHE).catch(() => null);
      if (c) await c.put(URL_, r.clone());
      data = await r.json();
    } catch {
      const c = await caches.open(CACHE).catch(() => null);
      const hit = c && (await c.match(URL_));
      if (hit) data = await hit.json();
    }
    this.state.clear();
    if (data) {
      this.updated = data.updated;
      this.sourceUrl = data.url;
      for (const row of data.rows) for (const i of P.findByParno(row.parno)) this.state.set(i, row);
    }
    const all = await items.all().catch(() => []);
    this.mine.clear();
    for (const x of all) if (x.kind === 'sale') {
      const hit = P.findByParno(x.parno);
      if (hit.length) this.mine.set(hit[0], x);
    }
    this.render();
  }

  indices() { return [...new Set([...this.state.keys(), ...this.mine.keys()])]; }
  info(i) { return { state: this.state.get(i) || null, mine: this.mine.get(i) || null }; }
  count() { return this.indices().length; }

  async mark(i, note) {
    const p = P.parcel(i);
    const x = { id: uid('sale'), kind: 'sale', parno: p.parno, note: note || '', created: Date.now() };
    await items.put(x);
    this.mine.set(i, x);
    this.render();
  }

  async unmark(i) {
    const x = this.mine.get(i);
    if (!x) return;
    await items.del(x.id);
    this.mine.delete(i);
    this.render();
  }

  render() {
    if (!this.map.getLayer('sale-line')) return;
    const idx = this.indices();
    const f = idx.length ? ['in', ['get', 'i'], ['literal', idx]] : ['==', ['get', 'i'], -1];
    this.map.setFilter('sale-line', f);
    this.map.setFilter('sale-fill', f);
    const feats = idx.map((i) => {
      const p = P.parcel(i);
      const st = this.state.get(i), me = this.mine.get(i);
      const price = st ? `$${st.marketValue.toLocaleString()}` : (me && me.note ? me.note.slice(0, 24) : '');
      return { type: 'Feature', properties: { t: price ? `FOR SALE\n${price}` : 'FOR SALE' }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } };
    });
    this.map.getSource('salepts')?.setData({ type: 'FeatureCollection', features: feats });
  }
}
