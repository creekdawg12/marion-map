// GPS blue dot, accuracy circle, compass heading and follow modes
import { circle, distance } from './util.js';
import { toast } from './ui.js';
import { settings } from './store.js';

// Button cycles: off -> follow -> heading (map turns with you) -> follow ...
// Dragging the map drops to 'on': the dot stays, the map stops following.
export class Locator {
  constructor(map, button, { onDenied = null, home = null } = {}) {
    this.map = map;
    this.btn = button;
    this.onDenied = onDenied;
    this.home = home;         // [lon, lat]; auto-start only recenters when you are near here
    this.auto = false;
    this.state = 'off';
    this.pos = null;          // [lon, lat]
    this.acc = null;          // meters
    this.heading = null;      // degrees from true north
    this.watchId = null;
    this.listeners = new Set();
    this.orientationOn = false;
    this.raf = null;
    this.easing = false;

    const el = document.createElement('div');
    el.className = 'me';
    el.innerHTML = '<div class="me-cone"></div><div class="me-dot"></div>';
    this.marker = new maplibregl.Marker({ element: el, rotationAlignment: 'map', pitchAlignment: 'map' });
    this.el = el;

    this.animate = this.animate.bind(this);
    this.onOrient = this.onOrient.bind(this);
    button.addEventListener('click', () => this.cycle());
    map.on('dragstart', () => { if (this.following()) this.setState('on'); });
    map.on('rotatestart', (e) => { if (e.originalEvent && this.state === 'heading') this.setState('follow'); });
    map.on('moveend', () => { if (this.easing) { this.easing = false; this.kick(); } });
  }

  following() { return this.state === 'follow' || this.state === 'heading'; }
  onPosition(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  async cycle() {
    if (this.state === 'off') { this.setState('follow'); this.start(); if (this.pos) this.fly(); return; }
    if (this.state === 'on') { this.setState('follow'); this.fly(); return; }
    if (this.state === 'follow') {
      const ok = await this.enableCompass();
      if (ok) { this.setState('heading'); this.kick(); }
      else { toast('Compass not available'); this.fly(); }
      return;
    }
    if (this.state === 'heading') { this.setState('follow'); this.easing = true; this.map.easeTo({ bearing: 0, duration: 400 }); }
  }

  setState(s) {
    this.state = s;
    this.btn.dataset.state = s;
    document.body.dataset.locate = s;
  }

  // Called at launch when location was on last time: show the dot, recenter only if you're nearby
  startAuto() {
    this.auto = true;
    this.setState('follow');
    this.start(true);
  }

  start(quiet = false) {
    if (!('geolocation' in navigator)) { if (!quiet) toast('Location is not available on this device'); this.setState('off'); return; }
    if (!quiet) this.enableCompass(); // must run inside the tap on iOS
    if (this.watchId != null) return;
    this.watchId = navigator.geolocation.watchPosition(
      (p) => this.update(p),
      (err) => {
        if (err.code === 1) {
          settings.set('locUsed', false);
          this.stop();
          if (!quiet || !this.auto) { if (this.onDenied) this.onDenied(); else toast('Location permission denied', 4500); }
        } else if (!this.pos && !quiet) toast('Waiting for GPS…');
      },
      { enableHighAccuracy: true, maximumAge: 1500, timeout: 30000 },
    );
  }

  stop() {
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
    this.marker.remove();
    this.map.getSource('accuracy')?.setData({ type: 'FeatureCollection', features: [] });
    this.pos = null;
    this.setState('off');
  }

  update(p) {
    const first = !this.pos;
    this.pos = [p.coords.longitude, p.coords.latitude];
    this.acc = p.coords.accuracy;
    const gpsHeading = p.coords.heading;
    if (!this.orientationOn && gpsHeading != null && !isNaN(gpsHeading) && (p.coords.speed || 0) > 0.8) this.setHeading(gpsHeading);
    this.marker.setLngLat(this.pos);
    if (first) this.marker.addTo(this.map);
    this.map.getSource('accuracy')?.setData(circle(this.pos, Math.max(3, Math.min(this.acc, 3000))));
    if (first) settings.set('locUsed', true);
    if (first && this.following()) {
      const far = this.auto && this.home && distance(this.pos, this.home) > 60000;
      if (far) this.setState('on'); else this.fly();
      this.auto = false;
    } else this.kick();
    for (const fn of this.listeners) fn(this.pos, p);
  }

  fly() {
    if (!this.pos) return;
    this.easing = true;
    const z = this.map.getZoom();
    this.map.easeTo({ center: this.pos, zoom: z < 14 ? 16 : z, duration: 800 });
  }

  kick() {
    if (!this.raf && this.following() && !this.easing) this.raf = requestAnimationFrame(this.animate);
  }

  // Smoothly glide the camera toward the GPS position (and compass bearing in heading mode)
  animate() {
    this.raf = null;
    if (!this.following() || !this.pos || this.easing) return;
    const m = this.map;
    const c = m.getCenter();
    const dx = this.pos[0] - c.lng, dy = this.pos[1] - c.lat;
    let db = 0;
    const turn = this.state === 'heading' && this.heading != null;
    if (turn) db = ((this.heading - m.getBearing() + 540) % 360) - 180;
    const done = Math.abs(dx) < 2e-7 && Math.abs(dy) < 2e-7 && Math.abs(db) < 0.4;
    if (done) return;
    const opts = { center: [c.lng + dx * 0.22, c.lat + dy * 0.22] };
    if (turn) opts.bearing = m.getBearing() + db * 0.22;
    m.jumpTo(opts);
    this.raf = requestAnimationFrame(this.animate);
  }

  async enableCompass() {
    if (this.orientationOn) return true;
    try {
      if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
        const r = await DeviceOrientationEvent.requestPermission();
        if (r !== 'granted') return false;
      }
    } catch {
      return false;
    }
    if ('ondeviceorientationabsolute' in window) window.addEventListener('deviceorientationabsolute', this.onOrient);
    else if ('ondeviceorientation' in window) window.addEventListener('deviceorientation', this.onOrient);
    else return false;
    this.orientationOn = true;
    return true;
  }

  onOrient(e) {
    let hdg = null;
    if (typeof e.webkitCompassHeading === 'number') hdg = e.webkitCompassHeading;
    else if (e.absolute && typeof e.alpha === 'number') hdg = 360 - e.alpha;
    if (hdg == null || isNaN(hdg)) return;
    const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    this.setHeading((hdg + so + 360) % 360);
  }

  setHeading(hdg) {
    if (this.heading != null) {
      const d = ((hdg - this.heading + 540) % 360) - 180;
      if (Math.abs(d) < 1) return;
      hdg = (this.heading + d * 0.6 + 360) % 360;
    }
    this.heading = hdg;
    this.el.classList.add('has-heading');
    this.marker.setRotation(hdg);
    if (this.state === 'heading') this.kick();
  }
}
