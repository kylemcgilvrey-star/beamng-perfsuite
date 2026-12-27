// Runs engines without a loudspeaker: the dyno, single sounds, and the loops for BeamNG.
import { Engine, OUT } from './sim.js';
import { Strip, Loudness, soften } from './dsp.js';

const AVG = ['torque', 've', 'boost', 'map', 'egt', 'spark', 'lambda', 'residual', 'peak', 'fuel', 'retard'];

// Holds the engine at a row of speeds, from low to high, and measures. gas from 0 to 1.
export function dyno(spec, { points = 16, from, to, gas = 1, step } = {}) {
  const e = new Engine(spec, 48000), red = spec.ecu.redline; e.mode = 'hold'; e.pedal = e.throttle = gas;
  const lo = from ?? Math.max(spec.ecu.idle, Math.min(1000, red * 0.2)), hi = to ?? red, res = { rpm: [], power: [], knock: [] }; for (const k of AVG) res[k] = [];
  const t = spec.boost.type === 'turbo';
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

// The sound of the engine held at one speed, as separate parts in pascals, for a whole number of engine cycles.
export function steady(spec, rpm, gas, { fs = 48000, seconds = 1, cycles, settle, seed = 1 } = {}) {
  const e = new Engine(spec, fs, seed); e.mode = 'hold'; e.target = e.rpm = rpm; e.pedal = e.throttle = gas;
  if (e.turbo) e.shaft = e.maxShaft * Math.min(0.75, 0.15 + 0.6 * gas * rpm / spec.ecu.redline);
  e.egt = 700 + 500 * gas; e.metal = e.egt;
  const wait = (settle ?? (e.turbo && gas > 0.2 ? 1.1 : 0.55)) * fs; for (let i = 0; i < wait; i++) e.step();
  const cycle = 120 / rpm * fs, count = cycles ?? Math.max(6, Math.round(seconds * fs / cycle)), extra = Math.min(2, count), n = Math.round(count * cycle), all = n + Math.round(extra * cycle);
  // Starts where cylinder 1 fires, in every loop.
  for (let last = e.cyl[0].phi, k = 0; k < cycle * 2; k++) { e.step(); const p = e.cyl[0].phi; if (p < last) break; last = p; }
  const ch = OUT.map(() => new Float32Array(all)); let peak = 0;
  for (let i = 0; i < all; i++) { const o = e.step(); for (let c = 0; c < 5; c++) ch[c][i] = o[c]; }
  return { ch, n, count, fs, rpm, stats: { ...e.stats }, peak };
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

// One engine speed for the game: raw loops. Made one at a time, so that several workers can share the work.
export function rawLoop(spec, rpm, on, fs = 44100) {
  if (!on) spec = { ...spec, ecu: { ...spec.ecu, pops: 0, antilag: false } }; // the game sets off its own pops
  const cycles = Math.max(rpm < 1600 ? 16 : 8, Math.round(1.1 * rpm / 120)), s = steady(spec, rpm, on ? 1 : 0, { fs, cycles: cycles + (cycles & 1) });
  const add = (a, b) => a.map((v, i) => (v + b[i]) * 0.7071);
  const loops = { exhaust: seam(add(s.ch[0], s.ch[1]), s.n), intake: seam(s.ch[2], s.n), mech: seam(s.ch[3], s.n), boost: seam(s.ch[4], s.n) };
  return { rpm, on, count: s.count, loops };
}

const energy = (x) => { let e = 0; for (const v of x) e += v * v; return e / x.length; };

// All raw loops become what the game plays: mixed, levelled and coloured like in the app. record: loops of an imported recording to blend in.
export function finishLoops(spec, raw, fs = 44100, record = null) {
  const S = spec.sound, blend = record ? S.blend / 100 : 0, total = (r) => energy(r.loops.exhaust) + energy(r.loops.intake) + energy(r.loops.mech), top = Math.sqrt(Math.max(...raw.filter((r) => r.on).map(total), 1e-6));
  return raw.map((r) => {
    const n = r.loops.exhaust.length, loud = new Loudness(fs); loud.fixed = top; loud.fast = total(r); const g = loud.update(total(r), 1, S.dynamics / 100);
    const strips = Object.fromEntries(['exhaust', 'intake', 'mech', 'boost', 'record'].map((k) => [k, Object.assign(new Strip(fs))]));
    for (const k in strips) strips[k].set(S[k]);
    // The game has whistles of its own for turbos, so only the whine of a supercharger is in here.
    const blower = spec.boost.type === 'roots' || spec.boost.type === 'centrifugal';
    const rec = blend > 0 ? record(r.rpm, r.on, n) : null;
    let rg = 0; if (rec) rg = Math.sqrt(energy(r.loops.exhaust)) * g / (Math.sqrt(energy(rec)) + 1e-9);
    const run = (fn) => { for (let i = 0; i < n; i++) fn(i); const y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = soften(fn(i)); return y; }; // twice around, so the filters fit the loop
    const exhaust = run((i) => strips.exhaust.run(r.loops.exhaust[i] * g) * Math.cos(blend * Math.PI / 2) + (rec ? strips.record.run(rec[i] * rg) * Math.sin(blend * Math.PI / 2) : 0));
    const engine = run((i) => strips.intake.run(r.loops.intake[i] * g) + strips.mech.run(r.loops.mech[i] * g) + (blower ? strips.boost.run(r.loops.boost[i] * g) : 0));
    return { rpm: r.rpm, on: r.on, exhaust, engine };
  });
}
