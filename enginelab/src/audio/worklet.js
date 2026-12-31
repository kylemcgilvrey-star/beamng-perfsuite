// Runs the engine on the sound card's own clock. Everything heard and shown comes from here.
import { Engine } from '../core/sim.js';
import { Strip, Loudness, Sides, Desk, soften } from '../core/dsp.js';
import { tempo } from '../core/cold.js';
import { loudest } from '../core/render.js';
import { Sampler } from '../core/recording.js';

const NAMES = ['exhaust', 'exhaust', 'intake', 'mech', 'boost', 'pipe'];
const REC = NAMES.length; // the recording comes after them

class EngineNode extends AudioWorkletProcessor {
  constructor() {
    super();
    this.engine = null; this.strips = null; this.loud = new Loudness(); this.heard = 0; this.gain = 0; this.speed = 1; this.frac = 0; this.wish = 0; this.ease = 1; this.a = new Float64Array(REC + 1); this.b = new Float64Array(REC + 1);
    this.sides = new Sides(); this.sampler = null; this.recGain = 1; this.exE = 1e-6; this.reE = 1e-6; this.least = 0.35; this.sent = 0; this.busy = 0; this.since = 0; this.sweep = null; this.pull = null;
    this.port.onmessage = ({ data }) => this.take(data);
  }
  take(d) {
    if (d.least) this.least = d.least;
    if (d.spec) {
      if (!this.engine) { this.engine = new Engine(d.spec, sampleRate); this.strips = NAMES.map(() => new Strip(sampleRate)).concat(new Strip(sampleRate)); }
      else if (d.physics) this.engine.build(d.spec);
      else this.engine.s.sound = d.spec.sound;
      NAMES.forEach((n, i) => this.strips[i].set(n === 'exhaust' ? { ...d.spec.sound[n], depth: d.spec.sound.depth, throat: d.spec.sound.throat } : d.spec.sound[n])); this.strips[REC].set(d.spec.sound.record);
      if (d.fresh) this.loud.tune(loudest(d.spec, sampleRate));
    }
    const e = this.engine; if (!e) return;
    if (d.control) for (const [k, v] of Object.entries(d.control)) {
      if (k === 'gear') e.shift(v > 0);
      else if (k === 'mode') { if (v === 'hold' && e.mode !== 'hold') e.target = Math.max(e.rpm, e.s.ecu.idle); if (v === 'drive' && e.mode !== 'drive') { e.car.v = 0; e.car.gear = 1; e.car.shift = 0; } e.mode = v; }
      else if (k === 'brake') e.car.brake = v;
      else if (k === 'speed') this.speed = v;
      else if (k === 'pull') this.pull = v ? { rpm: Math.max(e.s.ecu.idle, e.s.ecu.redline * 0.18), rate: v } : null;
      else if (k === 'chill') e.chill();
      else if (k === 'kill') { e.rpm = 0; e.ignition = false; }
      else if (['pedal', 'ignition', 'starter', 'launch', 'target'].includes(k)) e[k] = v;
    }
    if (d.detail !== undefined) { this.wish = d.detail; e.detail(d.detail || 1); }
    if (d.starter !== undefined) { this.crankSound = d.starter; this.crankAt = -1; e.recorded = !!d.starter; e.cranked = d.starter ? Math.max(150, d.starter.rpm) : 0; e.kick = d.starter?.every ? { every: d.starter.every, stroke: d.starter.stroke } : null; }
    if (d.bank !== undefined) this.sampler = d.bank ? new Sampler(d.bank, sampleRate) : null;
  }
  // The gas in the pipes is cut into slices, and a computer that can't keep up gets thicker ones: better that than gaps in the sound.
  pace(load) {
    const e = this.engine, now = e.gas.fine; if (this.wish) return; this.calm = load < 0.4 * this.ease ? (this.calm || 0) + 1 : 0;
    if (load > 0.78 && now > this.least) { this.ease = now < 1 ? this.ease : 0.8; e.detail(Math.max(this.least, now * Math.max(0.6, 0.65 / load))); } else if (this.calm > 8 && now < 1) { this.calm = 0; this.ease *= 0.8; e.detail(Math.min(1, now * 1.25)); } // each try to go back up is made more reluctantly
  }
  settle() { this.pace(this.left ? Math.max(1, this.busy / this.since / 1000) : this.busy / this.since / 1000); this.busy = 0; this.since = 0; this.left = 0; }
  tick(o) {
    const e = this.engine, r = e.step(), S = e.s.sound;
    for (let i = 0; i < REC; i++) o[i] = r[i];
    if (e.twin) { this.sides.run(r[0], r[1]); o[0] = this.sides.left; o[1] = this.sides.right; }
    o[REC] = this.sampler && S.blend > 0 && e.rpm > 60 ? this.sampler.step(e.rpm, Math.max(0, (e.throttle - 0.02) * 1.6)) : 0;
  }
  // The recorded starter: from its click on while it turns, and running down in a blink when it lets go.
  crank(out, n) {
    const S = this.crankSound, e = this.engine; if (!S) return;
    const on = e.starter && this.speed > 0; if (on && !this.cranks) { this.crankAt = 0; this.crankLoud = 1; this.crankPace = 1; } this.cranks = on; if (this.crankAt < 0) return;
    const wrap = S.x.length - 1, back = 1 - Math.exp(-1 / (sampleRate * 0.06)), slow = Math.min(1, this.speed);
    for (let i = 0; i < n; i++) {
      if (!on) { this.crankLoud -= this.crankLoud * back; this.crankPace *= 1 - 0.00004; if (this.crankLoud < 0.002) { this.crankAt = -1; return; } }
      const k = Math.floor(this.crankAt), f = this.crankAt - k; out[i] = soften(out[i] + (S.x[k] + (S.x[k + 1] - S.x[k]) * f) * 0.42 * this.crankLoud);
      this.crankAt += this.crankPace * tempo(e.pace || 1) * S.fs / sampleRate * slow; if (this.crankAt >= wrap) this.crankAt = S.from;
    }
  }
  process(_, outputs) {
    const e = this.engine; if (!e) return true;
    const t0 = Date.now(), n = outputs[0][0].length, blend = this.sampler ? e.s.sound.blend / 100 : 0, cosb = Math.cos(blend * Math.PI / 2), sinb = Math.sin(blend * Math.PI / 2), g0 = this.gain, g1 = this.goal || 0, dt = n / sampleRate;
    // The sound has the right of way over everything else. An engine that is too much for this computer would never let go, and the window would stand
    // still. So it gets nine tenths of the time at most: what it owes beyond a tenth of a second is made up for by leaving out blocks.
    if (this.owed > 0.1) { this.owed -= dt * 0.9; this.since += dt; this.gain = 0; this.left = (this.left || 0) + 1; if (this.since > 0.4) this.settle(); return true; }
    this.lived = (this.lived || 0) + dt; let sum = 0, bare = 0, exE = 0, reE = 0;
    if (this.pull) { // a full-throttle run on the dyno
      const p = this.pull; e.mode = 'hold'; e.pedal = 1; p.rpm += p.rate * dt * this.speed; e.target = p.rpm; if (p.rpm >= e.s.ecu.redline) { this.pull = null; e.pedal = 0; e.mode = 'free'; this.port.postMessage({ pulled: true }); }
    }
    for (let i = 0; i < n; i++) {
      this.frac += this.speed; let k = 0;
      while (this.frac >= 1 && k++ < 2) { this.frac -= 1; const t = this.a; this.a = this.b; this.b = t; this.tick(this.b); }
      bare += e.bare * e.bare;
      const w = this.speed === 1 ? 1 : Math.min(1, this.frac), g = g0 + (g1 - g0) * i / n, a = this.a, b = this.b;
      for (let c = 0; c < REC; c++) {
        let x = a[c] * (1 - w) + b[c] * w; sum += c === 4 ? 0 : x * x; if (c < 2) exE += x * x;
        x = this.strips[c].run(x * (c < 2 ? g * this.loud.tame : g)) * (c < 2 ? cosb : 1);
        if (c < 2 && blend > 0) { const rec = a[REC] * (1 - w) + b[REC] * w; if (!c) reE += rec * rec; x += (c ? this.lastRec : (this.lastRec = this.strips[REC].run(rec * this.recGain * g))) * sinb; }
        outputs[c][0][i] = x * 0.9;
      }
    }
    this.crank(outputs[3][0], n);
    if (blend > 0) { this.exE += (exE / n / 2 - this.exE) * 0.01; this.reE += (reE / n - this.reE) * 0.01; this.recGain = Math.sqrt(this.exE / (this.reE + 1e-9)); }
    this.gain = g1; this.goal = this.loud.update(bare / n, dt, e.s.sound.range / 100);
    this.heard += (sum / n - this.heard) * Math.min(1, dt / 0.12);
    const took = Date.now() - t0; this.busy += took; this.owed = Math.max(0, (this.owed || 0) + took / 1000 - dt * 0.9); this.since += dt; this.sent += dt;
    if (!Number.isFinite(sum) || !Number.isFinite(e.rpm)) { const s = e.s; this.engine = new Engine(s, sampleRate, 1, e.gas.fine); this.loud.fast = 0; this.goal = 0; this.port.postMessage({ reset: true }); return true; }
    if (this.sent > 1 / 40) {
      this.sent = 0; const st = e.stats, spl = 20 * Math.log10(Math.sqrt(this.heard) / 2e-5 + 1e-9);
      this.port.postMessage({ t: currentTime, lived: this.lived, rpm: e.rpm, crank: e.crank, throttle: e.throttle, ...st, spl, mode: e.mode, gear: e.car.gear, v: e.car.v, shifting: e.car.shift > 0, launch: e.launch, cut: e.cut > 0, cam: e.cam, bangs: e.bangs || 0, ignition: e.ignition, block: e.coolant - 273, idle: e.idleAir,
        cyl: e.cyl.map((c) => [c.p, c.T, c.on ? c.xb : -1, c.ring > 1e4 ? 1 : 0]), trace: this.wantTrace !== false ? { p: e.trace.p.slice(), v: e.trace.v.slice(), ex: e.trace.ex.slice(), in: e.trace.in.slice() } : null, detail: e.gas.fine, load: this.since > 1 ? this.busy / this.since / 1000 : undefined, pull: this.pull ? this.pull.rpm : 0 });
      if (this.since > (this.left ? 0.4 : 1)) this.settle();
    }
    return true;
  }
}
registerProcessor('engine', EngineNode);

// The whole mix with its room on its way to the loudspeakers.
class DeskNode extends AudioWorkletProcessor {
  constructor() { super(); this.desk = new Desk(sampleRate); }
  process([[l, r = l]], [[a, b]]) { if (l) for (let i = 0; i < l.length; i++) { this.desk.run(l[i], r[i]); a[i] = this.desk.a; if (b) b[i] = this.desk.b; } return true; }
}
registerProcessor('desk', DeskNode);
