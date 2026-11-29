// Foreground track recording. iPhone pauses web apps when the screen locks,
// so we hold a screen wake lock while recording and keep the work saved as we go.
import { $, distance, fmtDist, fmtDuration, fmtDate } from './util.js';
import { settings } from './store.js';
import { toast, confirmBox, promptBox } from './ui.js';

export class Recorder {
  constructor(map, locator, userdata, bar) {
    this.map = map;
    this.loc = locator;
    this.ud = userdata;
    this.bar = bar;
    this.active = false;
    this.coords = [];
    this.times = [];
    this.wakeLock = null;
    $('.js-rec-stop', bar).addEventListener('click', () => this.finish());
    $('.js-rec-discard', bar).addEventListener('click', () => this.discard());
    document.addEventListener('visibilitychange', () => {
      if (!this.active) return;
      if (document.visibilityState === 'visible') {
        this.wake();
        const last = this.times[this.times.length - 1];
        if (last && Date.now() - last > 45000) toast('Recording continued. The track has a gap from while the screen was off.', 4200);
      }
    });
  }

  async start() {
    if (this.active) return;
    this.active = true;
    this.coords = [];
    this.times = [];
    this.t0 = Date.now();
    if (this.loc.state === 'off') { this.loc.setState('follow'); this.loc.start(); }
    this.unsub = this.loc.onPosition((pos, p) => this.add(pos, p));
    if (this.loc.pos) this.add(this.loc.pos, { coords: { accuracy: this.loc.acc || 10 } });
    this.bar.hidden = false;
    document.body.classList.add('recording');
    this.tick = setInterval(() => this.updateBar(), 1000);
    this.updateBar();
    const ok = await this.wake();
    toast(ok ? 'Recording. The screen stays on while the app is open.' : 'Recording. Keep the screen on; iPhone pauses recording when it locks.', 4200);
  }

  async wake() {
    try {
      if ('wakeLock' in navigator) {
        this.wakeLock = await navigator.wakeLock.request('screen');
        return true;
      }
    } catch { /* not allowed right now */ }
    return false;
  }

  add(pos, p) {
    if (!this.active) return;
    const acc = p && p.coords ? p.coords.accuracy : 10;
    if (acc > 45) return;
    const last = this.coords[this.coords.length - 1];
    if (last && distance(last, pos) < 4) return;
    this.coords.push([+pos[0].toFixed(7), +pos[1].toFixed(7)]);
    this.times.push(Date.now());
    this.map.getSource('track')?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: this.coords.length > 1 ? this.coords : [this.coords[0], this.coords[0]] } });
    if (this.coords.length % 5 === 0) settings.set('recording', { coords: this.coords, times: this.times, t0: this.t0 });
    this.updateBar();
  }

  dist() {
    let m = 0;
    for (let i = 1; i < this.coords.length; i++) m += distance(this.coords[i - 1], this.coords[i]);
    return m;
  }

  updateBar() {
    $('.js-rec-out', this.bar).textContent = `${fmtDist(this.dist())} · ${fmtDuration(Date.now() - this.t0)}`;
  }

  async finish() {
    if (this.coords.length < 2) {
      if (await confirmBox('Not enough points yet. Stop without saving?', 'Stop')) this.reset();
      return;
    }
    const name = await promptBox('Name this track', `Track ${fmtDate(this.t0)}`);
    if (name === null) return;
    const t = await this.ud.saveTrack(this.coords.slice(), this.times.slice(), name.trim() || undefined);
    this.reset();
    toast(`Saved ${t.name}`);
  }

  async discard() {
    if (await confirmBox('Discard this recording?', 'Discard', true)) this.reset();
  }

  reset() {
    this.active = false;
    clearInterval(this.tick);
    if (this.unsub) this.unsub();
    try { this.wakeLock && this.wakeLock.release(); } catch { /* already released */ }
    this.wakeLock = null;
    this.coords = [];
    this.times = [];
    settings.set('recording', null);
    this.map.getSource('track')?.setData({ type: 'FeatureCollection', features: [] });
    this.bar.hidden = true;
    document.body.classList.remove('recording');
  }

  // A recording left over from a closed or crashed session
  async recover() {
    const r = settings.get('recording', null);
    if (!r || !r.coords || r.coords.length < 2) { settings.set('recording', null); return; }
    if (await confirmBox(`Save the unfinished track from ${fmtDate(r.t0)}?`, 'Save')) {
      await this.ud.saveTrack(r.coords, r.times, `Track ${fmtDate(r.t0)}`);
      toast('Track saved');
    }
    settings.set('recording', null);
  }
}
