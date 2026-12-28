// Runs engines without a loudspeaker: the dyno, single sounds, and the loops for BeamNG.
import { Engine, OUT } from './sim.js';
import { hasTurbo, hasBlower } from './boost.js';
import { Biquad, Strip, Loudness, Sides, resample } from './dsp.js';
import { calm, inStep, CALM } from './loops.js';

const AVG = ['torque', 've', 'boost', 'map', 'egt', 'spark', 'lambda', 'residual', 'peak', 'fuel', 'retard', 'back', 'metal'];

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
  for (let i = 0; i < n; i++) { const o = e.step(); heard += o[0] ** 2 + o[1] ** 2 + o[2] ** 2 + o[3] ** 2 + o[5] ** 2; bare += e.bare ** 2; }
  return { heard: Math.sqrt(heard / n), bare: Math.sqrt(bare / n) };
}

// Finds the pedal that gives this torque: low down a little of it is nearly full load, so the pedal alone says little about how hard an engine works.
function reach(e, torque, rpm) {
  let lo = 0, hi = 1; const cycle = 120 / rpm * e.fs, was = e.onCycle; let sum = 0, n = 0; e.onCycle = (s) => { sum += s.torque; n++; };
  for (let k = 0; k < 8; k++) {
    e.pedal = (lo + hi) / 2; for (let i = 0, m = Math.max(0.06 * e.fs, 2 * cycle); i < m; i++) e.step(); sum = n = 0; while (n < 2) e.step();
    const off = sum / n - torque; if (Math.abs(off) < 0.05 * Math.abs(torque)) break; // nobody hears the difference
    if (off > 0) hi = e.pedal; else lo = e.pedal;
  }
  e.onCycle = was;
}

// The sound of the engine held at one speed, as separate parts in pascals, for a whole number of engine cycles.
export function steady(spec, rpm, gas, { fs = 48000, seconds = 1, cycles, settle, seed = 1, torque } = {}) {
  const e = new Engine(spec, fs, seed); e.mode = 'hold'; e.target = e.rpm = rpm; e.pedal = e.throttle = gas;
  if (e.turbo) e.charger.prime(Math.min(0.75, 0.12 + 0.7 * gas * rpm / spec.ecu.redline), spec.boost.psi * gas * Math.min(0.9, rpm / spec.ecu.redline * 1.5));
  e.egt = 700 + 500 * gas; e.metal = e.egt;
  const wait = (settle ?? (e.turbo && gas > 0.2 ? 1.1 : 0.55)) * fs; for (let i = 0; i < wait; i++) e.step();
  if (torque !== undefined) reach(e, torque, rpm);
  const cycle = 120 / rpm * fs, count = cycles ?? Math.max(6, Math.round(seconds * fs / cycle)), extra = Math.min(2, count), n = Math.round(count * cycle), all = n + Math.round(extra * cycle);
  // Starts where cylinder 1 fires, in every loop.
  for (let last = e.cyl[0].phi, k = 0; k < cycle * 2; k++) { e.step(); const p = e.cyl[0].phi; if (p < last) break; last = p; }
  const ch = OUT.map(() => new Float32Array(all)); let peak = 0, bare = 0;
  for (let i = 0; i < all; i++) { const o = e.step(); for (let c = 0; c < OUT.length; c++) ch[c][i] = o[c]; bare += e.bare * e.bare; }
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
  const keep = (o) => { if (!on) return; for (let c = 0; c < OUT.length; c++) ch[c].push(o[c]); bare += e.bare * e.bare; };
  turnOver(); e.luck = 77003; e.beat.at = 0; e.beat.long = 2; on = true; const count = 24; for (let c = 0; c < count; c++) turnOver(); const n = ch[0].length; turnOver();
  const real = count * 120 * fs / n;  if (!(Math.abs(real / rpm - 1) < 0.35)) return null;
  // The game plays two loops at a time and turns each to the same speed. Unless the speed in the name is exact, they drift apart, and that buzzes.
  const name = Math.round(real), by = name / real, whole = Math.round(count * 120 * fs / name), y = ch.map((x) => resample(Float32Array.from(x), 1 / by));
  return { ch: y.map((x) => x), n: whole, count, fs, rpm: name, free: true, twin: e.twin, bare: bare / ch[0].length };
}

// How hard the engine works in the loops for the game, as a share of its torque at that speed.
export const LOADS = [0, 0.4, 0.62, 1];

// One engine speed for the game: raw loops. Made one at a time, so that several workers can share the work. load: 0 to 1; most: the torque at full throttle.
export function rawLoop(spec, rpm, load, most = 0, fs = 44100) {
  load = Number(load); const on = load > 0;
  if (!on) spec = { ...spec, ecu: { ...spec.ecu, pops: 0, antilag: false } }; // the game sets off its own pops
  // Long enough that nobody hears it come round, and of all such lengths the one that is closest to a whole number of samples.
  const least = Math.max(rpm < 1600 ? 16 : 12, Math.round(1.7 * rpm / 120)), off = (c) => { const x = c * 120 * fs / rpm; return Math.abs(x - Math.round(x)) / x; }; let cycles = least + (least & 1); for (let c = cycles; c < least * 1.2 + 4; c += 2) if (off(c) < off(cycles) - 1e-9) cycles = c;
  const s = (!on && rpm < spec.ecu.idle * 1.7 && idling(spec, rpm, fs)) || steady(spec, rpm, load === 1 ? 1 : load * 0.5, { fs, cycles, torque: on && load < 1 ? load * most : undefined });
  const loops = { exhaust: seam(together(s), s.n), intake: seam(s.ch[2], s.n), mech: seam(s.ch[3], s.n), boost: seam(s.ch[4], s.n), pipe: seam(s.ch[5], s.n) };
  if (!s.free) for (const k of ['exhaust', 'intake', 'mech', 'pipe']) loops[k] = calm(loops[k], s.count, fs, k === 'exhaust' ? CALM.exhaust : CALM.other); // a free idle swings, so its tones don't stay in place
  return { rpm: s.rpm, on, load, count: s.count, loops, bare: s.bare };
}

const energy = (x) => { let e = 0; for (const v of x) e += v * v; return e / x.length; };

const TOP = -9.5; // dB below full scale, on average

// Turns a loop up and holds its peaks below full scale, without clipping them: the volume dips for a few milliseconds around each. It runs round the end.
function limit(y, g, fs) {
  const n = y.length, w = Math.max(8, Math.round(fs * 0.0025)), need = new Float32Array(n).fill(1); let any = false; for (let i = 0; i < n; i++) { y[i] *= g; const a = Math.abs(y[i]); if (a > 0.96) { any = true; const v = 0.96 / a; for (let k = -w; k <= w; k++) { const j = (i + k + n) % n; if (need[j] > v) need[j] = v; } } }
  if (!any) return; let sum = 0; for (let k = -w; k < w; k++) sum += need[(k + n) % n]; const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { out[i] = y[i] * sum / (2 * w); sum += need[(i + w) % n] - need[(i - w + n) % n]; } y.set(out);
}

// Without the ground, the walls and the echoes of the app, a deep exhaust is all bass, and most speakers hardly play that. So what there is between 250 and
// 1500 Hz is turned up to share, in dB of the whole. Only turned up: tones made up by squeezing the sound are what makes it sound processed.
function presence(y, fs, share) {
  const n = y.length, pass = (chain) => { const z = new Float32Array(n); for (let k = -Math.min(n, 9000); k < n; k++) { let v = y[(k + n) % n]; for (const b of chain) v = b.run(v); if (k >= 0) z[k] = v; } return z; };
  const there = 10 * Math.log10(energy(pass([new Biquad().high(250, 0.707, fs), new Biquad().low(1500, 0.707, fs)])) / (energy(y) + 1e-12) + 1e-12); if (there < share) y.set(pass([new Biquad().peak(620, 0.55, Math.min(9, share - there), fs)]));
}

// All raw loops become what the game plays, one sound for each place on the car: the tips, the pipes under the floor, the mouth of the intake and the
// engine itself. Levelled and coloured like in the app. record: loops of an imported recording to blend in.
export const PLACES = ['exhaust', 'pipe', 'intake', 'engine'];
const WHAT = { exhaust: 'exhaust', pipe: 'pipe', intake: 'intake', engine: 'mech' };
export function finishLoops(spec, raw, fs = 44100, record = null) {
  const S = spec.sound, blend = record ? S.blend / 100 : 0, on = raw.filter((r) => r.load === 1), most = (f) => Math.sqrt(Math.max(...(on.length ? on : raw).map(f), 1e-6)), loud = new Loudness();
  loud.tune({ heard: most((r) => energy(r.loops.exhaust) + energy(r.loops.intake) + energy(r.loops.mech) + energy(r.loops.pipe)), bare: most((r) => r.bare) });
  // How much of the exhaust gets past its silencers, in decibels.
  const past = Math.max(-24, Math.min(0, 10 * Math.log10(most((r) => energy(r.loops.exhaust)) ** 2 / most((r) => r.bare) ** 2)));
  const dull = 1 - Math.exp(-2 * Math.PI * 4500 / fs), blower = hasBlower(spec);
  const made = raw.map((r) => {
    const n = r.loops.exhaust.length; loud.fast = r.bare; const g = loud.update(r.bare, 1, S.range / 100);
    const strips = Object.fromEntries(['exhaust', 'pipe', 'intake', 'mech', 'boost', 'record'].map((k) => [k, new Strip(fs)]));
    for (const k in strips) strips[k].set(k === 'exhaust' ? { ...S[k], depth: S.depth } : S[k]);
    const rec = blend > 0 ? record(r.rpm, r.on, n) : null;
    let rg = 0; if (rec) rg = Math.sqrt(energy(r.loops.exhaust)) * g / (Math.sqrt(energy(rec)) + 1e-9);
    const run = (fn) => { for (let i = 0; i < n; i++) fn(i); const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = fn(i); return y; }; // twice around, so the filters fit the loop
    const exhaust = run((i) => strips.exhaust.run(r.loops.exhaust[i] * g) * Math.cos(blend * Math.PI / 2) + (rec ? strips.record.run(rec[i] * rg) * Math.sin(blend * Math.PI / 2) : 0));
    const pipe = run((i) => 1.5 * strips.pipe.run(r.loops.pipe[i] * g));
    // The game has whistles of its own for turbos, so only the whine of a supercharger is in here: it comes out of the intake.
    const intake = run((i) => 3 * strips.intake.run(r.loops.intake[i] * g) + (blower ? 3 * strips.boost.run(r.loops.boost[i] * g) : 0));
    // Valves and injectors tick, and ticks that are turned up are nothing but a buzz.
    let soft = 0; const engine = run((i) => { soft += dull * (strips.mech.run(r.loops.mech[i] * g) - soft); return 1.4 * soft; });
    presence(exhaust, fs, -13 + 0.25 * past); return { rpm: r.rpm, count: r.count, on: r.on, load: r.load, exhaust, pipe, intake, engine };
  });
  // Full throttle from speed to speed, then every other load with the next one above it.
  for (const k of PLACES) {
    let above = [], last = null; for (const load of [...new Set(made.map((l) => l.load))].sort((a, b) => b - a)) {
      const row = made.filter((l) => l.load === load).sort((a, b) => a.rpm - b.rpm).map((l) => { const to = above.length ? above.reduce((a, b) => (Math.abs(b.rpm - l.rpm) < Math.abs(a.rpm - l.rpm) ? b : a)).cycle : last, o = inStep(l[k], l.count, l.rpm, to); l[k] = o.x; last = o.cycle; return { rpm: l.rpm, cycle: o.cycle }; }); above = row;
    }
  }
  // The game can only turn a loop down, never up, so they have to be as hot as studio recordings. Full throttle at the rev limit comes closest to full
  // scale. From there down it follows the engine, but only so far that nothing is lost under tyres and wind. Lifting off is heard at once: the higher the
  // engine turns, the further the sound falls. An idling engine keeps its voice.
  const idle = spec.ecu.idle, red = spec.ecu.redline, level = (k) => (k === 'intake' && blower ? Math.max(S.intake.level, S.boost.level) : S[WHAT[k]].level);
  const db = (l, k) => 10 * Math.log10(energy(l[k]) + 1e-12), peak = (k) => Math.max(...made.filter((l) => l.load === 1 || !on.length).map((l) => db(l, k)), -90), tip = peak('exhaust');
  const top = { exhaust: TOP + 0.2 * past + S.exhaust.level }; // the others are as far below the tips as they are in the app, but never lost and never on top of them
  top.pipe = Math.max(-22, Math.min(-6, peak('pipe') - tip)) + TOP; top.intake = Math.max(-7, Math.min(-1.5, peak('intake') - tip)) + TOP; top.engine = Math.max(-10, Math.min(-6, peak('engine') - tip)) + TOP;
  for (const k of PLACES) {
    if (level(k) <= -40) { for (const l of made) l[k].fill(0); continue; }
    const best = peak(k), deep = { exhaust: [-3, 9.5, 0.5, -6], pipe: [-6, 8, 0.6, -10], intake: [-7, 10, 0.6, -10], engine: [-7, 3, 0.6, -10] }[k]; // dB at idle speed, dB for lifting off at the limit, how closely it follows the engine, how far at most
    const before = new Map(made.map((l) => [l, db(l, k)]));
    for (const l of made) {
      const x = before.get(l), u = Math.max(0, Math.min(1, (l.rpm - idle) / (red - idle))), still = deep[0] * (1 - u), want = still - deep[1] * (0.25 + 1.25 * S.punch) * (1 - l.load) ** 1.3 * Math.min(1, 0.12 + 1.6 * u);
      const near = (v) => Math.max(deep[3], Math.min(3, v)), full = made.find((f) => f.rpm === l.rpm && f.load === 1), rel = Math.min(near(x - best - want), full ? near(before.get(full) - best - still) : 3); // more pedal is never quieter
      // An intake that has next to nothing to say with the throttle shut isn't turned up until its hiss is as loud as an engine.
      const up = Math.min(-7, top[k] + want + deep[2] * rel) - x; limit(l[k], 10 ** ((k === 'exhaust' ? up : Math.min(up, top[k] - best + 14)) / 20), fs);
    }
  }
  return made;
}
