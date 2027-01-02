// Runs engines without a loudspeaker: the dyno, single sounds, and the loops for BeamNG.
import { Engine, OUT } from './sim.js';
import { hasTurbo, hasBlower } from './boost.js';
import { Biquad, Strip, Loudness, Sides, resample } from './dsp.js';
import { hear } from './hear.js';
import { isTwo } from './two.js';
import { calm, even, bite, inStep, CALM } from './loops.js';
import { turboLoops } from './spool.js';

const AVG = ['torque', 've', 'boost', 'map', 'egt', 'spark', 'lambda', 'residual', 'peak', 'fuel', 'retard', 'back', 'metal'];

// Holds the engine at a row of speeds, from low to high, and measures. gas from 0 to 1.
export function dyno(spec, { points = 16, from, to, gas = 1, step } = {}) {
  const e = new Engine(spec, 48000), red = spec.ecu.redline; e.mode = 'hold'; e.pedal = e.throttle = gas;
  const lo = from ?? Math.max(spec.ecu.idle, Math.min(1000, red * 0.2)), hi = to ?? red, res = { rpm: [], power: [], knock: [] }; for (const k of AVG) res[k] = [];
  const t = hasTurbo(spec);
  for (let i = 0; i < points; i++) {
    const rpm = Math.round(lo + (hi - lo) * i / (points - 1)); e.target = e.rpm = rpm;
    const settle = Math.max(t ? (i ? 0.45 : 0.9) : (i ? 0.16 : 0.4), 600 / rpm) * e.fs, least = Math.max(4, Math.ceil(0.12 * rpm / 120)) * (isTwo(spec) ? 4 : 1);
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

// How loud it idles, warm.
function still(spec, fs) {
  const e = new Engine(spec, fs), rpm = spec.ecu.idle; e.mode = 'hold'; e.target = e.rpm = rpm; e.pedal = 0; e.egt = e.metal = 700; for (let i = 0; i < fs * 0.15; i++) e.step();
  let sum = 0; const n = Math.round(240 / rpm * fs); for (let i = 0; i < n; i++) { const o = e.step(); sum += o[0] ** 2 + o[1] ** 2 + o[2] ** 2 + o[3] ** 2 + o[5] ** 2; } return Math.sqrt(sum / n);
}
// How loud an engine gets at most: what the volume is set by. Short, as it also runs in the sound card's own time.
export function loudest(spec, fs = 48000) {
  const e = new Engine(spec, fs), rpm = spec.ecu.redline * 0.75; e.mode = 'hold'; e.target = e.rpm = rpm; e.pedal = e.throttle = 1; e.egt = 1150; e.metal = 1100;
  if (e.turbo) e.charger.prime(0.7, spec.boost.psi * 0.8);
  for (let i = 0; i < fs * 0.22; i++) e.step();
  let heard = 0, bare = 0, tips = 0; const n = Math.round(Math.max(0.12, 480 / rpm) * fs);
  for (let i = 0; i < n; i++) { const o = e.step(); tips += o[0] ** 2 + o[1] ** 2; heard += o[0] ** 2 + o[1] ** 2 + o[2] ** 2 + o[3] ** 2 + o[5] ** 2; bare += e.bare ** 2; }
  return { heard: Math.sqrt(heard / n), bare: Math.sqrt(bare / n), tips: Math.sqrt(tips / n), still: still(spec, fs) };
}

// Finds the pedal that gives this torque: low down a little of it is nearly full load, so the pedal alone says little about how hard an engine works.
function reach(e, torque, rpm) {
  let lo = 0, hi = 1; const cycle = 120 / rpm * e.fs, was = e.onCycle; let sum = 0, n = 0; e.onCycle = (s) => { sum += s.torque; n++; };
  for (let k = 0; k < 8; k++) {
    e.pedal = (lo + hi) / 2; for (let i = 0, m = Math.max(0.06 * e.fs, 2 * cycle); i < m; i++) e.step(); sum = n = 0; while (n < (e.two && e.s.two.scatter ? 12 : 2)) e.step(); // a two-stroke never makes two turns alike
    const off = sum / n - torque; if (Math.abs(off) < 0.05 * Math.abs(torque)) break; // nobody hears the difference
    if (off > 0) hi = e.pedal; else lo = e.pedal;
  }
  e.onCycle = was;
}

// The sound of the engine held at one speed, as separate parts in pascals, for a whole number of engine cycles.
export function steady(spec, rpm, gas, { fs = 48000, seconds = 1, cycles, settle, seed = 1, torque, spun } = {}) {
  const e = new Engine(spec, fs, seed); e.mode = 'hold'; e.target = e.rpm = rpm; e.pedal = e.throttle = gas;
  if (e.turbo) e.charger.prime(spun ?? Math.min(0.75, 0.12 + 0.7 * gas * rpm / spec.ecu.redline), spec.boost.psi * gas * Math.min(0.9, rpm / spec.ecu.redline * 1.5));
  e.egt = 700 + 500 * gas; e.metal = e.egt;
  const wait = (settle ?? (e.turbo && gas > 0.2 ? 1.1 : 0.55)) * fs; for (let i = 0; i < wait; i++) e.step();
  // Low down a turbo takes seconds to get where it will stay. A loop made on the way there gets louder from its beginning to its end and jumps back, which is heard
  // as a pulse every time it comes round. So the wheels are made light until they have arrived.
  if (e.turbo && gas > 0) {
    const w = e.charger.stages, J = w.map((x) => x.J), part = Math.round(Math.max(0.15, 360 / rpm) * fs), mean = () => { let s = 0; for (let i = 0; i < part; i++) { e.step(); s += e.charger.hp.w; } return s / part; }; w.forEach((x) => { x.J /= 6; });
    for (let k = 0, was = mean(); k < 12; k++) { const now = mean(), still = Math.abs(now / was - 1) < 0.004; was = now; if (still) break; } w.forEach((x, i) => { x.J = J[i]; }); for (let i = 0; i < part; i++) e.step();
  }
  if (torque !== undefined) reach(e, torque, rpm);
  const cycle = 120 / rpm * fs, count = cycles ?? Math.max(6, Math.round(seconds * fs / cycle)), extra = Math.min(2, count), n = Math.round(count * cycle), all = n + Math.round(extra * cycle);
  // Starts where cylinder 1 fires, in every loop.
  for (let last = e.cyl[0].phi, k = 0; k < cycle * 2; k++) { e.step(); const p = e.cyl[0].phi; if (p < last) break; last = p; }
  const ch = OUT.map(() => new Float32Array(all)); let peak = 0, bare = 0;
  for (let i = 0; i < all; i++) { const o = e.step(); for (let c = 0; c < OUT.length; c++) ch[c][i] = o[c]; bare += e.bare * e.bare; }
  return { ch, n, count, fs, rpm, stats: { ...e.stats }, peak, twin: e.twin, bare: bare / all, spin: e.turbo ? e.charger.hp.w / e.charger.hp.top : 0, flow: e.turbo ? e.charger.hp.x : 0 };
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

// The speeds that are recorded for the game, each the same step above the last. Between two of them the game turns one recording faster and fades to the
// next, so the closer they are, the less the sound changes in steps. 36 is the most that is known to play: the game's own cars have up to 31.
export const COUNT = 36;
export function speeds(spec) {
  const lo = Math.max(300, spec.ecu.idle * 0.8), hi = spec.ecu.redline * 1.05;
  return [...new Set(Array.from({ length: COUNT }, (_, i) => Math.round(lo * (hi / lo) ** (i / (COUNT - 1)) / 10) * 10))];
}

// An engine that idles is not held by anything: it swings, and that is the lope. So these loops are made of an engine that really idles, at the speed
// the loop is for. The charges burn in the same order of luck in all of them, so that two loops fade into each other in step.
function idling(spec, rpm, fs) {
  const calm = Math.max(0, Math.min(1, (1.75 - rpm / spec.ecu.idle) / 0.55)), e = new Engine({ ...spec, ecu: { ...spec.ecu, idle: rpm, chop: spec.ecu.chop * calm } }, fs), cycle = 120 / rpm * fs;
  e.rpm = rpm; e.ignition = true; e.egt = 700; e.metal = 700; e.luck = 77003; e.starter = true; for (let i = 0; i < fs * 7; i++) { if (i > fs * 0.8) e.starter = false; e.step(); }
  const wraps = isTwo(spec) ? 2 : 1, turnOver = () => { for (let w = 0; w < wraps; w++) once(); }, once = () => { let last = e.cyl[0].phi; for (let k = 0; k < cycle * 3; k++) { keep(e.step()); const p = e.cyl[0].phi; if (p < last) return; last = p; } }, ch = OUT.map(() => []); let bare = 0, on = false;
  const keep = (o) => { if (!on) return; for (let c = 0; c < OUT.length; c++) ch[c].push(o[c]); bare += e.bare * e.bare; };
  turnOver(); e.luck = 77003; e.beat.at = 0; e.beat.long = 2; on = true; const count = 24; for (let c = 0; c < count; c++) turnOver(); const n = ch[0].length; turnOver();
  const real = count * 120 * fs / n;  if (!(Math.abs(real / rpm - 1) < 0.35)) return null;
  // The game plays two loops at a time and turns each to the same speed. Unless the speed in the name is exact, they drift apart, and that buzzes.
  const name = Math.round(real), by = name / real, whole = Math.round(count * 120 * fs / name), y = ch.map((x) => resample(Float32Array.from(x), 1 / by));
  return { ch: y.map((x) => x), n: whole, count, fs, rpm: name, free: true, twin: e.twin, bare: bare / ch[0].length };
}

// How hard the engine works in the loops for the game: off the throttle and on it. The game fades between the two, and knows no more.
export const LOADS = [0, 1];
// A diesel with an engine brake has a third set of loops, for the exhaust alone: what it sounds like while it brakes. From the speed where it can be used.
export const BRAKE = -1;
export const brakes = (spec) => (spec.ecu.jake && spec.fuel.type === 'diesel' && !isTwo(spec) ? speeds(spec).filter((r, i) => r > spec.ecu.idle * 1.5 && i % 2) : []);

// One engine speed for the game: raw loops. Made one at a time, so that several workers can share the work. load: 0 to 1; most: the torque at full throttle.
export function rawLoop(spec, rpm, load, most = 0, fs = 44100) {
  load = Number(load); const on = load > 0, brake = load === BRAKE; spec = { ...spec, ecu: { ...spec.ecu, jake: brake } };
  if (!on) spec = { ...spec, ecu: { ...spec.ecu, pops: 0, antilag: false } }; // the game sets off its own pops
  // Long enough that nobody hears it come round, and of all such lengths the one that is closest to a whole number of samples.
  const least = Math.max(rpm < 1600 ? 16 : 12, Math.round(2.5 * rpm / 120)), off = (c) => { const x = c * 120 * fs / rpm; return Math.abs(x - Math.round(x)) / x; }; let cycles = least + (least & 1); for (let c = cycles; c < least * 1.2 + 4; c += 2) if (off(c) < off(cycles) - 1e-9) cycles = c;
  const s = (!on && !brake && rpm < spec.ecu.idle * 1.7 && idling(spec, rpm, fs)) || steady(spec, rpm, load === 1 ? 1 : brake ? 0 : load * 0.5, { fs, cycles, ...(brake ? { settle: 1.6, spun: 0.4 } : {}), torque: on && load < 1 ? load * most : undefined });
  const loops = { exhaust: seam(together(s), s.n), intake: seam(s.ch[2], s.n), mech: seam(s.ch[3], s.n), boost: seam(s.ch[4], s.n), pipe: seam(s.ch[5], s.n) };
  // A free idle swings, so its tones don't stay in place and it is left alone. Above it the hiss goes bit by bit: all at once would be heard as a step.
  const much = on || brake ? 1 : Math.max(0, Math.min(1, (rpm / spec.ecu.idle - 1.7) / 1.3));
  if (!s.free) for (const k of ['exhaust', 'intake', 'mech', 'pipe']) { const c = k === 'exhaust' ? CALM.exhaust : CALM.other; if (much > 0) loops[k] = calm(loops[k], s.count, fs, { ...c, most: c.most * much, fill: c.fill * much }); }
  return { rpm: s.rpm, on, load, count: s.count, loops, bare: s.bare, spin: s.spin || 0, flow: s.flow || 0, nm: s.stats?.torque || 0 };
}

const energy = (x) => { let e = 0; for (const v of x) e += v * v; return e / x.length; };

// How loud the loudest loop is on average, in dB below full scale. An engine is all beats: their peaks stand 11 to 13 dB above that and need the room.
// The game's tone controls (LIFT) make up for it.
const TOP = -12.5;
// The app evens the volume out a good deal, as one sits next to a loudspeaker. In a car that takes the life out of it, so the game gets more of the real
// difference between idling, rolling and flat out: this much of what the app takes away is taken away here.
// The slider "Punch in the game" sets it: 0.4 with no punch, 0.9 with all of it.
const evened = (S) => 0.4 + 0.5 * (S.punch ?? 0.6);
// Peaks further than this above the mean are rounded off, bit by bit from 8 dB on. Real recordings of loud engines have 11 to 13.
const CREST = 12.5;
function rounded(y) { const r = Math.sqrt(energy(y)), a = r * 10 ** (8 / 20), b = r * 10 ** (CREST / 20) - a; return y.map((v) => { const x = Math.abs(v); return x <= a ? v : Math.sign(v) * (a + b * Math.tanh((x - a) / b)); }); }
// How far (dB) the octaves from 500 Hz to 8 kHz are below the whole sound in recordings of cars at full throttle, at low speeds and at the redline.
const BITE = [[-14, -13, -17, -20, -25], [-8, -8, -10, -13, -18]];
// How much quieter (dB) a quarter of the way up the revs is than the redline. That is what makes an engine scream when it gets there.
const CLIMB = 4;

// Turns a loop up and holds its peaks below full scale, without clipping them: the volume dips for a few milliseconds around each. It runs round the end.
function limit(y, g, fs) {
  const n = y.length, w = Math.max(8, Math.round(fs * 0.0025)), need = new Float32Array(n).fill(1); let any = false; for (let i = 0; i < n; i++) { y[i] *= g; const a = Math.abs(y[i]); if (a > 0.96) { any = true; const v = 0.96 / a; for (let k = -w; k <= w; k++) { const j = (i + k + n) % n; if (need[j] > v) need[j] = v; } } }
  if (!any) return; let sum = 0; for (let k = -w; k < w; k++) sum += need[(k + n) % n]; const out = new Float32Array(n);
  for (let i = 0; i < n; i++) { out[i] = y[i] * sum / (2 * w); sum += need[(i + w) % n] - need[(i - w + n) % n]; } y.set(out);
}

// Runs a chain of filters round the loop until they have settled, so that it stays without a seam.
function round(x, make, before = 12000) { const n = x.length, f = make(), y = new Float32Array(n); for (let k = -before; k < 0; k++) f(x[((k % n) + n) % n]); for (let i = 0; i < n; i++) y[i] = f(x[i]); return y; }

// The game holds every sound below 0 dB, but lets its two tone controls add to it. Two shelves that meet lift all of it, with a small dip where they
// do, which the loops make up for. LIFT: what beamng.js writes into the part. The tips get a little more of the high tones (tips), for their edge.
export const LIFT = { db: 8.5, tips: 10.5, low: 600, high: 1000 };
const dip = (fs) => new Biquad().peak(775, 0.8, 2.5, fs);

// All raw loops become the two sounds the game has for an engine: the exhaust at the tips and the engine under the bonnet. Each goes the whole way that
// the sound goes in the app, to somebody who stands behind the tips, and to somebody in front of the open hood, through the same mixer. Only the limiter at
// the end is left out: it holds down a whole mix with its room, and here it pressed every loop flat. record: loops of an imported recording to blend in.
export const PLACES = ['exhaust', 'engine'];
const SPOTS = { exhaust: [0, 0.3, -3], pipe: [0, 0.3, -1.5], intake: [0, 1.25, 0.1], mech: [0, 0.95, 0], boost: [0.4, 0.9, 0] };
const BEHIND = hear(SPOTS, [0.4, 0.8, -3.9]), FRONT = hear(SPOTS, [0.5, 1.5, 1.8]), BUS = 2.8;
export function finishLoops(spec, all, fs = 44100, record = null) {
  const raw = all.filter((r) => r.load !== BRAKE), braking = all.filter((r) => r.load === BRAKE);
  const S = spec.sound, blend = record ? S.blend / 100 : 0, loud = new Loudness(), blower = hasBlower(spec); loud.tune(loudest(spec, fs), spec.ecu);
  const gainOf = (r) => loud.at(r.rpm, 1 - (1 - S.range / 100) * evened(S));
  const made = raw.map((r) => {
    const g = gainOf(r);
    const n = r.loops.exhaust.length, tame = loud.tame;
    const rec = blend > 0 ? record(r.rpm, r.on, n) : null, rg = rec ? Math.sqrt(energy(r.loops.exhaust)) / (Math.sqrt(energy(rec)) + 1e-9) : 0;
    // The ground lifts the low tones only right at the tips, and the game's camera is further away: half of that.
    const part = (x, name, much, at) => round(x, () => { const s = new Strip(fs); s.throat.loop = n; s.throat.at = ((-12000 % n) + n) % n; const dark = new Biquad().low(Math.min(at.cut, fs * 0.45), 0.5, fs); s.set(name === 'exhaust' ? { ...S.exhaust, depth: S.depth / 2, throat: S.throat } : S[name]); return (v) => dark.run(s.run(v * much) * 0.9) * at.gain * BUS; });
    const sum = (...list) => { const y = new Float32Array(n); for (const [x, by] of list) for (let i = 0; i < n; i++) y[i] += x[i] * by; return y; };
    const tips = [[part(r.loops.exhaust, 'exhaust', g * tame, BEHIND.exhaust), Math.cos(blend * Math.PI / 2)], [part(r.loops.pipe, 'pipe', g, BEHIND.pipe), 1]]; if (rec) tips.push([part(rec, 'record', g * tame * rg, BEHIND.exhaust), Math.sin(blend * Math.PI / 2)]);
    // A turbo doesn't follow the revs, so it is a sound of its own (spool.js). Only the whine of a supercharger is in here.
    const bay = [[part(r.loops.intake, 'intake', g, FRONT.intake), 1], [part(r.loops.mech, 'mech', g, FRONT.mech), 1]]; if (blower) bay.push([part(r.loops.boost, 'boost', g, FRONT.boost), 1.7]);
    const [exhaust, engine] = [tips, bay].map((l) => round(sum(...l), () => { const d = dip(fs); return (v) => d.run(v); }));
    const u = Math.min(1, r.rpm / spec.ecu.redline), least = BITE[0].map((v, i) => v + (BITE[1][i] - v) * u - (r.load ? 0 : 6));
    return { rpm: r.rpm, count: r.count, on: r.on, load: r.load, exhaust: rounded(bite(exhaust, fs, least, 0.6, 16)), engine: rounded(engine) };
  });
  for (const k of PLACES) for (const load of new Set(made.map((l) => l.load))) even(made.filter((l) => l.load === load), k, fs, k === 'exhaust' ? 0.5 : 0.7, k === 'exhaust' ? 5 : 9);
  // A quiet exhaust brakes the pulses of a hard working engine far more than those of one that rolls. Off the gas it may boom, but not drown out full throttle.
  const db = (x) => 10 * Math.log10(energy(x) + 1e-12), pulls = made.filter((l) => l.load === 1).map((l) => ({ rpm: l.rpm, db: db(l.exhaust) }));
  // Flat out, an engine that revs higher is not the quieter one: in recordings of cars it stays about as loud as it was, or gets louder.
  let top = -99; for (const l of made.filter((l) => l.load === 1).sort((a, b) => a.rpm - b.rpm)) { const is = db(l.exhaust), by = Math.max(0, top - 1 - is) * 0.7; top = Math.max(top, is); if (by) { const g = 10 ** (by / 20); l.exhaust = l.exhaust.map((v) => v * g); pulls.find((p) => p.rpm === l.rpm).db += by; } }
  for (const l of made) if (l.load === 1) { const low = CLIMB * Math.max(0, Math.min(1, (1 - l.rpm / spec.ecu.redline) / 0.75)), g = 10 ** (-low / 20); l.exhaust = l.exhaust.map((v) => v * g); pulls.find((p) => p.rpm === l.rpm).db -= low; }
  if (pulls.length) for (const l of made) if (l.load === 0 && l.rpm > spec.ecu.idle * 1.7) { const over = db(l.exhaust) + 6 + 5 * (S.punch ?? 0.6) - pulls.reduce((a, b) => (Math.abs(b.rpm - l.rpm) < Math.abs(a.rpm - l.rpm) ? b : a)).db; if (over > 0) { const by = 10 ** (-over * 0.85 / 20); l.exhaust = l.exhaust.map((v) => v * by); } }
  // A big engine pulls hard from low down and is heard to: flat out it is never much more than 7 dB below its loudest.
  // In the game the wind, the tires and the road are there too: what would get lost under them comes most of the way back up.
  const high = Math.max(...made.map((l) => db(l.exhaust))); for (const l of made) { const lost = high - (l.load ? 7 : l.rpm > spec.ecu.idle * 1.7 ? 14 : 7.5) - db(l.exhaust); if (lost > 0) { const g = 10 ** (Math.min(lost, 30) * (l.rpm > spec.ecu.idle * 1.7 ? 0.65 : 0.85) / 20); l.exhaust = l.exhaust.map((v) => v * g); } }
  // Full throttle from speed to speed, then off the throttle with the one above it.
  for (const k of PLACES) {
    let above = [], last = null; for (const load of [...new Set(made.map((l) => l.load))].sort((a, b) => b - a)) {
      const row = made.filter((l) => l.load === load).sort((a, b) => a.rpm - b.rpm).map((l) => { const to = above.length ? above.reduce((a, b) => (Math.abs(b.rpm - l.rpm) < Math.abs(a.rpm - l.rpm) ? b : a)).cycle : last, o = inStep(l[k], l.count, l.rpm, to); l[k] = o.x; last = o.cycle; return { rpm: l.rpm, cycle: o.cycle }; }); above = row;
    }
  }
  // Both are turned up by the same amount, until the loudest is as hot as a studio recording. All differences stay as they are in the app.
  const most = Math.max(...made.flatMap((l) => PLACES.map((k) => db(l[k])))), up = 10 ** ((TOP - Math.max(most, -40)) / 20);
  // Only what is far quieter than the tips comes up a little: in the app one can put an ear to it, in the game the camera stays outside.
  for (const l of made) { const under = db(l.exhaust) - db(l.engine) - (spec.fuel.type === 'diesel' ? 3 : 8); /* a diesel's knock is heard all around it */ limit(l.exhaust, up, fs); limit(l.engine, up * (under > 0 && under < 60 ? 10 ** (under * 0.65 / 20) : 1), fs); }
  // The engine brake: as much louder or quieter than full throttle as the pipes make it, but no more than 2 dB louder, or it would drown the whole car.
  for (const r of braking) {
    const near = (l) => l.reduce((a, b) => (Math.abs(b.rpm - r.rpm) < Math.abs(a.rpm - r.rpm) ? b : a)), full = near(raw.filter((l) => l.load === 1)), heard = near(made.filter((l) => l.load === 1)), n = r.loops.exhaust.length, g = gainOf(full) * loud.tame;
    const tone = (x) => round(x, () => { const s = new Strip(fs), d = dip(fs); s.throat.loop = x.length; s.throat.at = ((-12000 % x.length) + x.length) % x.length; s.set({ ...S.exhaust, depth: S.depth / 2, throat: S.throat }); return (v) => d.run(s.run(v * g) * BEHIND.exhaust.gain * BUS); }), y = rounded(tone(r.loops.exhaust)), more = Math.max(-9, Math.min(2, db(y) - db(tone(full.loops.exhaust)))), to = db(heard.exhaust) + more - db(y);
    limit(y, 10 ** (to / 20), fs); made.push({ rpm: r.rpm, count: r.count, on: false, load: BRAKE, exhaust: y, engine: new Float32Array(n), nm: r.nm });
  }
  return made;
}
// The turbo's own loops, by its speed instead of the engine's.
export const finishTurbo = (spec, all, fs = 44100) => { const raw = all.filter((r) => r.load !== BRAKE); const t = turboLoops(spec, raw, FRONT, TOP, fs); return t && { ...t, lift: liftOff(spec, t.up, fs) }; };

// What a turbo does when the throttle shuts at full boost: the blow-off valve, or without one the flutter of the air that runs back through the wheel. The
// game plays it once per lift, but would start it again when it is over, so a minute of silence follows. Its tone controls don't reach this sound: LIFT is
// in here. The wheel's own note stays out, as its loops go on meanwhile. loud: how much louder than full scale it ought to be, for the game's volume.
export function liftOff(spec, up, fs = 44100) {
  const e = new Engine({ ...spec, ecu: { ...spec.ecu, jake: false, pops: 0, antilag: false } }, fs), from = spec.ecu.redline * 0.8; e.mode = 'hold'; e.target = e.rpm = from; e.pedal = e.throttle = 1; e.egt = e.metal = 1150; e.charger.prime(0.72, spec.boost.psi * 0.9);
  for (let i = 0; i < fs * 1.2; i++) e.step(); for (const w of e.charger.stages) w.voice = { run: () => 0 }; for (let i = 0; i < fs * 0.1; i++) e.step(); e.pedal = 0;
  const s = new Strip(fs), dark = new Biquad().low(Math.min(FRONT.boost.cut, fs * 0.45), 0.5, fs), n = Math.round(fs * 2.4), y = new Float32Array(n); s.set(spec.sound.boost); let most = 1e-9;
  for (let i = 0; i < n; i++) { e.target = Math.max(from * 0.6, from * (1 - 0.15 * i / fs)); const fade = Math.min(1, i / (fs * 0.004), (n - i) / (fs * 0.5)); y[i] = dark.run(s.run(e.step()[4])) * fade; most = Math.max(most, Math.abs(y[i])); }
  // A rush of air has few high peaks. They are rounded off where it should be louder than a file can be.
  const loud = most * up * 10 ** (LIFT.db / 20) / 0.96, push = Math.max(1, Math.min(2.5, loud)), x = new Float32Array(n + fs * 60); for (let i = 0; i < n; i++) x[i] = 0.96 * (push > 1 ? Math.tanh(y[i] / most * push) / Math.tanh(push) : y[i] / most); return { sound: x, loud: loud / push };
}
