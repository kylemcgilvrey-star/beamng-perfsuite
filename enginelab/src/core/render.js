// Runs engines without a loudspeaker: the dyno, single sounds, and the loops for BeamNG.
import { Engine, OUT } from './sim.js';
import { hasTurbo, hasBlower } from './boost.js';
import { Strip, Loudness, Sides, soften } from './dsp.js';

const AVG = ['torque', 've', 'boost', 'map', 'egt', 'spark', 'lambda', 'residual', 'peak', 'fuel', 'retard'];

// Holds the engine at a row of speeds, from low to high, and measures. gas from 0 to 1.
export function dyno(spec, { points = 16, from, to, gas = 1, step } = {}) {
  const e = new Engine(spec, 48000), red = spec.ecu.redline; e.mode = 'hold'; e.pedal = e.throttle = gas;
  const lo = from ?? Math.max(spec.ecu.idle, Math.min(1000, red * 0.2)), hi = to ?? red, res = { rpm: [], power: [], knock: [] }; for (const k of AVG) res[k] = [];
  const t = hasTurbo(spec);
  for (let i = 0; i < points; i++) {
    const rpm = Math.round(lo + (hi - lo) * i / (points - 1)); e.target = e.rpm = rpm;
    const settle = Math.max(t ? (i ? 0.45 : 0.9) : (i ? 0.16 : 0.4), 600 / rpm) * e.fs, least = Math.max(4, Math.ceil(0.12 * rpm / 120));
    e.onCycle = null; for (let k = 0; k < settle; k++) e.step();
    let n = 0, knock = 0; const sum = {}; for (const k of AVG) sum[k] = 0;
    e.onCycle = (s) => { n++; for (const k of AVG) sum[k] += s[k] || 0; knock = Math.max(knock, s.knock); };
    while (n < least) e.step();
    res.rpm.push(rpm); for (const k of AVG) res[k].push(sum[k] / n); res.knock.push(knock); res.power.push(sum.torque / n * rpm * Math.PI / 30 / 1000);
    step?.((i + 1) / points);
  }
  const best = (a) => a.reduce((b, v, i) => (v > a[b] ? i : b), 0), it = best(res.torque), ip = best(res.power);
  res.peakTorque = { nm: res.torque[it], rpm: res.rpm[it] }; res.peakPower = { kw: res.power[ip], hp: res.power[ip] * 1.34102, rpm: res.rpm[ip] };
  return res;
}

// How loud an engine gets at most: what the volume is set by. Short, as it also runs in the sound card's own time.
export function loudest(spec, fs = 48000) {
  const e = new Engine(spec, fs), rpm = spec.ecu.redline * 0.75; e.mode = 'hold'; e.target = e.rpm = rpm; e.pedal = e.throttle = 1; e.egt = 1150; e.metal = 1100;
  if (e.turbo) e.charger.prime(0.7, spec.boost.psi * 0.8);
  for (let i = 0; i < fs * 0.22; i++) e.step();
  let heard = 0, bare = 0; const n = Math.round(Math.max(0.12, 480 / rpm) * fs);
  for (let i = 0; i < n; i++) { const o = e.step(); heard += o[0] ** 2 + o[1] ** 2 + o[2] ** 2 + o[3] ** 2; bare += e.bare ** 2; }
  return { heard: Math.sqrt(heard / n), bare: Math.sqrt(bare / n) };
}

// The sound of the engine held at one speed, as separate parts in pascals, for a whole number of engine cycles.
export function steady(spec, rpm, gas, { fs = 48000, seconds = 1, cycles, settle, seed = 1 } = {}) {
  const e = new Engine(spec, fs, seed); e.mode = 'hold'; e.target = e.rpm = rpm; e.pedal = e.throttle = gas;
  if (e.turbo) e.charger.prime(Math.min(0.75, 0.12 + 0.7 * gas * rpm / spec.ecu.redline), spec.boost.psi * gas * Math.min(0.9, rpm / spec.ecu.redline * 1.5));
  e.egt = 700 + 500 * gas; e.metal = e.egt;
  const wait = (settle ?? (e.turbo && gas > 0.2 ? 1.1 : 0.55)) * fs; for (let i = 0; i < wait; i++) e.step();
  const cycle = 120 / rpm * fs, count = cycles ?? Math.max(6, Math.round(seconds * fs / cycle)), extra = Math.min(2, count), n = Math.round(count * cycle), all = n + Math.round(extra * cycle);
  // Starts where cylinder 1 fires, in every loop.
  for (let last = e.cyl[0].phi, k = 0; k < cycle * 2; k++) { e.step(); const p = e.cyl[0].phi; if (p < last) break; last = p; }
  const ch = OUT.map(() => new Float32Array(all)); let peak = 0, bare = 0;
  for (let i = 0; i < all; i++) { const o = e.step(); for (let c = 0; c < 5; c++) ch[c][i] = o[c]; bare += e.bare * e.bare; }
  return { ch, n, count, fs, rpm, stats: { ...e.stats }, peak, twin: e.twin, bare: bare / all };
}

// Both tail pipes in one channel, as heard from beside the car.
export function together({ ch: [l, r], twin }) {
  if (!twin) return l.map((v, i) => (v + r[i]) * 0.7071);
  const s = new Sides(), y = new Float32Array(l.length); for (let i = 0; i < 4800; i++) s.run(l[i % l.length], r[i % l.length]); // until the filters have settled
  for (let i = 0; i < y.length; i++) { s.run(l[i], r[i]); y[i] = s.left + s.right; }
  return y;
}

// Bends the end into the beginning, so the loop has no seam.
export function seam(x, n) {
  const y = x.slice(0, n), f = Math.min(x.length - n, n);
  for (let i = 0; i < f; i++) { const w = 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / f); y[i] = x[i] * w + x[n + i] * (1 - w); }
  return y;
}

export function speeds(spec) {
  const all = [], top = spec.ecu.redline * 1.05;
  for (let r = Math.max(300, spec.ecu.idle * 0.8); r < top / 1.05; r *= r < 1500 ? 1.13 : 1.105) all.push(Math.round(r / 10) * 10);
  all.push(Math.round(top / 10) * 10);
  return all;
}

// An engine that idles is not held by anything: it swings, and that is the lope. So these loops are made of an engine that really idles, at the speed
// the loop is for. The charges burn in the same order of luck in all of them, so that two loops fade into each other in step.
function idling(spec, rpm, fs) {
  const calm = Math.max(0, Math.min(1, (1.75 - rpm / spec.ecu.idle) / 0.55)), e = new Engine({ ...spec, ecu: { ...spec.ecu, idle: rpm, chop: spec.ecu.chop * calm } }, fs), cycle = 120 / rpm * fs;
  e.rpm = rpm; e.ignition = true; e.egt = 700; e.metal = 700; e.luck = 77003; e.starter = true; for (let i = 0; i < fs * 7; i++) { if (i > fs * 0.8) e.starter = false; e.step(); }
  const turnOver = () => { let last = e.cyl[0].phi; for (let k = 0; k < cycle * 3; k++) { keep(e.step()); const p = e.cyl[0].phi; if (p < last) return; last = p; } }, ch = OUT.map(() => []); let bare = 0, on = false;
  const keep = (o) => { if (!on) return; for (let c = 0; c < 5; c++) ch[c].push(o[c]); bare += e.bare * e.bare; };
  turnOver(); e.luck = 77003; e.beat.at = 0; e.beat.long = 2; on = true; const count = 24; for (let c = 0; c < count; c++) turnOver(); const n = ch[0].length; turnOver();
  const real = count * 120 * fs / n;  if (!(Math.abs(real / rpm - 1) < 0.35)) return null;
  return { ch: ch.map((x) => Float32Array.from(x)), n, count, fs, rpm: Math.round(real), twin: e.twin, bare: bare / ch[0].length };
}

// One engine speed for the game: raw loops. Made one at a time, so that several workers can share the work.
export function rawLoop(spec, rpm, on, fs = 44100) {
  if (!on) spec = { ...spec, ecu: { ...spec.ecu, pops: 0, antilag: false } }; // the game sets off its own pops
  const cycles = Math.max(rpm < 1600 ? 16 : 8, Math.round(1.1 * rpm / 120)), s = (!on && rpm < spec.ecu.idle * 1.7 && idling(spec, rpm, fs)) || steady(spec, rpm, on ? 1 : 0, { fs, cycles: cycles + (cycles & 1) });
  const loops = { exhaust: seam(together(s), s.n), intake: seam(s.ch[2], s.n), mech: seam(s.ch[3], s.n), boost: seam(s.ch[4], s.n) };
  return { rpm: s.rpm, on, count: s.count, loops, bare: s.bare };
}

const energy = (x) => { let e = 0; for (const v of x) e += v * v; return e / x.length; };

// All raw loops become what the game plays: mixed, levelled and coloured like in the app. record: loops of an imported recording to blend in.
export function finishLoops(spec, raw, fs = 44100, record = null) {
  const S = spec.sound, blend = record ? S.blend / 100 : 0, on = raw.filter((r) => r.on), most = (f) => Math.sqrt(Math.max(...on.map(f), 1e-6)), loud = new Loudness();
  loud.tune({ heard: most((r) => energy(r.loops.exhaust) + energy(r.loops.intake) + energy(r.loops.mech)), bare: most((r) => r.bare) });
  // How much of the exhaust gets past its silencers, in decibels.
  const past = 10 * Math.log10(most((r) => energy(r.loops.exhaust)) ** 2 / most((r) => r.bare) ** 2);
  const made = raw.map((r) => {
    const n = r.loops.exhaust.length; loud.fast = r.bare; const g = loud.update(r.bare, 1, S.range / 100);
    const strips = Object.fromEntries(['exhaust', 'intake', 'mech', 'boost', 'record'].map((k) => [k, Object.assign(new Strip(fs))]));
    for (const k in strips) strips[k].set(k === 'exhaust' ? { ...S[k], depth: S.depth } : S[k]);
    // The game has whistles of its own for turbos, so only the whine of a supercharger is in here.
    const blower = hasBlower(spec);
    const rec = blend > 0 ? record(r.rpm, r.on, n) : null;
    let rg = 0; if (rec) rg = Math.sqrt(energy(r.loops.exhaust)) * g / (Math.sqrt(energy(rec)) + 1e-9);
    const run = (fn) => { for (let i = 0; i < n; i++) fn(i); const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = fn(i); return y; }; // twice around, so the filters fit the loop
    const exhaust = run((i) => strips.exhaust.run(r.loops.exhaust[i] * g) * Math.cos(blend * Math.PI / 2) + (rec ? strips.record.run(rec[i] * rg) * Math.sin(blend * Math.PI / 2) : 0));
    const engine = run((i) => strips.intake.run(r.loops.intake[i] * g) + strips.mech.run(r.loops.mech[i] * g) + (blower ? strips.boost.run(r.loops.boost[i] * g) : 0));
    return { rpm: r.rpm, on: r.on, exhaust, engine };
  });
  // The game plays these next to loops that were recorded and levelled in a studio, so they have to be as hot. The loudest one comes close to full
  // scale, and no other falls so far behind that it is lost under tyres and wind: at most 8 dB. A silencer still makes it quieter, and so do the
  // levels of the mixer.
  for (const [which, top] of [['exhaust', -10.5 + 0.3 * Math.max(-24, Math.min(0, past)) + S.exhaust.level], ['engine', -13.5 + Math.max(S.intake.level, S.mech.level)]]) {
    const db = (l) => 10 * Math.log10(energy(l[which]) + 1e-12), best = Math.max(...made.filter((l) => l.on).map(db), -60);
    for (const l of made) { const x = db(l), y = l[which], rel = Math.min(0, x - best), g = 10 ** ((Math.min(-6, top) - 8 * (1 - Math.exp(rel / 8)) - x) / 20); for (let i = 0; i < y.length; i++) y[i] = soften(y[i] * g); }
  }
  return made;
}
