// Turns a recording of a real engine into loops at known speeds: finds the engine speed over time from the sound itself, cuts out pieces,
// straightens them to a steady speed and closes them into loops. The same kind of bank comes out of a folder of loops or a BeamNG mod.
import { fft, resample } from './dsp.js';

const FS = 11025;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function frames(x, size, pad, hop) {
  const out = [], n = Math.max(1, Math.floor(x.length / hop));
  for (let f = 0; f < n; f++) {
    const re = new Float64Array(pad), im = new Float64Array(pad), at = Math.round(f * hop - size / 2);
    for (let i = 0; i < size; i++) { const v = x[at + i]; if (v !== undefined) re[i] = v * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / size)); }
    fft(re, im);
    const s = new Float32Array(pad / 2); for (let i = 0; i < pad / 2; i++) s[i] = Math.log(re[i] * re[i] + im[i] * im[i] + 1e-7);
    out.push(s);
  }
  return out;
}

// Engine speed over time. from, to: where to look. pins: known speeds, [[seconds, rpm], ...]. Returns { hop (seconds), rpm: [...], sure: [...] } with sure from 0 to 1.
export function track(sound, fs, cylinders, { from = 500, to = 10000, pins = [] } = {}) {
  const x = resample(sound, fs / FS), hop = Math.round(FS * 0.04), long = frames(x, 4096, 8192, hop), short = frames(x, 1536, 8192, hop), hz = FS / 8192;
  const grid = []; for (let r = from; r <= to; r *= 1.012) grid.push(r);
  const G = grid.length, N = long.length, cost = [], back = [], score = [], top = short.map((s) => { let m = -16; for (let i = 8; i < s.length * 0.4; i++) m = Math.max(m, s[i]); return m; });
  const at = (s, f) => { const p = f / hz, i = Math.floor(p), w = p - i; return i + 1 < s.length ? s[i] * (1 - w) + s[i + 1] * w : -16; };
  for (let f = 0; f < N; f++) {
    const row = new Float64Array(G);
    for (let g = 0; g < G; g++) {
      const fire = grid[g] * cylinders / 120, s = fire < 70 ? long[f] : short[f]; let v = 0, w = 0;
      // Strong at every multiple of the firing rate and weak halfway between: only the right speed has both.
      for (let k = 1; k <= 7 && (k + 0.5) * fire < FS * 0.45; k++) { const q = 1 / Math.sqrt(k); v += q * clamp(at(s, k * fire) - 0.5 * (at(s, (k - 0.5) * fire) + at(s, (k + 0.5) * fire)), -4, 6); w += q; }
      // An engine that fires unevenly is only the same again after a whole cycle, so look for that rhythm as well.
      const turn = grid[g] / 120, l = turn < 17 ? long[f] : short[f]; let c = 0, m = 0;
      if (turn > (turn < 17 ? 8 : 20)) for (let k = 2; k <= Math.min(24, cylinders * 2.5); k++) { c += clamp(at(l, k * turn) - 0.5 * (at(l, (k - 0.5) * turn) + at(l, (k + 0.5) * turn)), -3, 4); m++; }
      let loud = 0, h = 0; for (let k = 1; k <= 5 && k * fire < FS * 0.45; k++) { loud += clamp(at(s, k * fire) - top[f], -9, 0) / k; h += 1 / k; }
      row[g] = (w ? v / w : -4) + (m ? 0.9 * c / m : 0) + 0.28 * loud / (h || 1);
      for (const [when, rpm] of pins) if (Math.abs(when - f * hop / FS) < 0.06) row[g] -= Math.min(60, 400 * Math.abs(Math.log(grid[g] / rpm)));
    }
    score.push(row);
    const c = new Float64Array(G), b = new Int16Array(G);
    for (let g = 0; g < G; g++) {
      let best = -1e9, from_ = g;
      if (f) for (let d = -9; d <= 9; d++) { const j = g + d; if (j < 0 || j >= G) continue; const v = cost[f - 1][j] - 0.035 * d * d; if (v > best) { best = v; from_ = j; } } else best = 0;
      c[g] = best + row[g]; b[g] = from_;
    }
    cost.push(c); back.push(b);
  }
  let g = cost[N - 1].reduce((b, v, i, a) => (v > a[b] ? i : b), 0); const rpm = new Array(N), sure = new Array(N);
  for (let f = N - 1; f >= 0; f--) {
    const s = score[f], a = s[g - 1] ?? s[g], c = s[g + 1] ?? s[g], den = a - 2 * s[g] + c, fine = den < 0 ? clamp(0.5 * (a - c) / den, -0.5, 0.5) : 0;
    rpm[f] = grid[g] * 1.012 ** fine; sure[f] = clamp(s[g] / 3, 0, 1); g = back[f][g];
  }
  // A light smoothing, so the loops don't wobble.
  const smooth = rpm.map((_, i) => { let s = 0, w = 0; for (let k = -2; k <= 2; k++) if (rpm[i + k]) { const q = 3 - Math.abs(k); s += q * rpm[i + k]; w += q; } return s / w; });
  return { hop: hop / FS, rpm: smooth, sure };
}

// Closes a piece into a loop of whole cycles. Looks for the exact length where it fits itself best.
function close(x, cycles, perCycle) {
  const want = Math.round(cycles * perCycle), room = x.length - want, tail = Math.min(room, Math.round(perCycle * Math.min(1.5, cycles / 3)));
  if (tail < 32) { return x.slice(0, want); }
  let best = -2, n = want; const reach = Math.min(Math.round(perCycle * 0.09), room - tail);
  for (let d = -reach; d <= Math.max(0, reach); d += Math.max(1, Math.floor(perCycle / 600))) {
    let a = 0, b = 0, c = 0; const L = want + d; if (L + tail > x.length) break;
    for (let i = 0; i < tail; i += 2) { a += x[i] * x[L + i]; b += x[i] * x[i]; c += x[L + i] * x[L + i]; }
    const v = a / (Math.sqrt(b * c) + 1e-9); if (v > best) { best = v; n = L; }
  }
  const y = x.slice(0, n);
  for (let i = 0; i < tail; i++) { const w = 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / tail); y[i] = x[i] * w + x[n + i] * (1 - w); }
  return y;
}

// One cycle as 256 points, to line loops up with each other.
function shape(loop) { const y = new Float32Array(256), n = loop.data.length, per = n / loop.cycles; for (let c = 0; c < Math.min(8, loop.cycles); c++) for (let i = 0; i < 256; i++) y[i] += loop.data[Math.floor((c + i / 256) * per) % n]; return y; }
function align(loops) {
  let ref = null;
  for (const l of loops) {
    const s = shape(l);
    if (ref) {
      let best = -Infinity, at = 0; for (let d = 0; d < 256; d++) { let v = 0; for (let i = 0; i < 256; i++) v += ref[i] * s[(i + d) & 255]; if (v > best) { best = v; at = d; } }
      const k = Math.round(at / 256 * l.data.length / l.cycles), y = new Float32Array(l.data.length); for (let i = 0; i < y.length; i++) y[i] = l.data[(i + k) % y.length]; l.data = y;
      for (let i = 0; i < 256; i++) ref[i] = s[(i + at) & 255];
    } else ref = s;
  }
}

function finish(loops, cylinders, name) {
  if (!loops.length) throw new Error('No steady engine sound was found in this recording.');
  loops.sort((a, b) => a.rpm - b.rpm);
  align(loops.filter((l) => l.on)); align(loops.filter((l) => !l.on));
  let top = 0; for (const l of loops) { let e = 0; for (const v of l.data) e += v * v; l.rms = Math.sqrt(e / l.data.length); top = Math.max(top, l.rms); }
  for (const l of loops) { const g = 0.2 / (top || 1); for (let i = 0; i < l.data.length; i++) l.data[i] *= g; l.rms *= g; }
  return { name, cylinders, loops };
}

// A recording of an engine revving up, down or held. scale corrects the found speed, if it is off by a factor.
export function fromRecording(sound, fs, { cylinders = 8, name = 'Recording', from, to, pins, scale = 1, trace } = {}) {
  if (sound.length < fs * 0.4) throw new Error('The recording is too short: at least half a second is needed.');
  if (sound.length > fs * 180) sound = sound.subarray(0, fs * 180);
  const t = trace || track(sound, fs, cylinders, { from, to, pins }), rpm = t.rpm.map((r) => r * scale), n = rpm.length;
  // Turns since the start, for every frame.
  const turned = [0]; for (let i = 1; i < n; i++) turned.push(turned[i - 1] + (rpm[i] + rpm[i - 1]) / 240 * t.hop);
  const slope = rpm.map((r, i) => (rpm[Math.min(n - 1, i + 3)] - rpm[Math.max(0, i - 3)]) / (t.hop * 6) / r); // share of its speed per second
  const loops = [], lo = Math.min(...rpm), hi = Math.max(...rpm);
  const targets = []; for (let r = lo * 1.01; r < hi * 1.04; r *= 1.1) targets.push(Math.min(r, hi * 0.99));
  for (const on of [true, false]) for (const goal of targets) {
    let best = null;
    for (let i = 1; i < n - 1; i++) {
      const d = Math.abs(Math.log(rpm[i] / goal)); if (d > 0.05 || t.sure[i] < 0.12) continue;
      const dir = slope[i] > 0.06 ? 1 : slope[i] < -0.06 ? -1 : 0; if (on ? dir < 0 : dir > 0) continue;
      const cost = d * 8 + Math.abs(slope[i]) * 0.6 - t.sure[i] + (dir === 0 && !on ? 0.4 : 0); if (!best || cost < best.cost) best = { cost, i, steady: dir === 0 };
    }
    if (!best) continue;
    // As many cycles around it as stay near this speed.
    let a = best.i, b = best.i; const most = Math.max(12, goal / 120 * 1.2), near = (i) => Math.abs(Math.log(rpm[i] / goal)) < 0.11;
    while (turned[b] - turned[a] < most) { const l = a > 0 && near(a - 1), r = b < n - 1 && near(b + 1); if (!l && !r) break; if (l) a--; if (r) b++; }
    const cycles = Math.floor(turned[b] - turned[a] - 0.6); if (cycles < 3) continue;
    // Straightened: read at the pace the engine turned.
    const per = 120 / goal * fs, len = Math.floor((turned[b] - turned[a]) * per), y = new Float32Array(len);
    for (let i = 0, f = a; i < len; i++) {
      const c = turned[a] + i / per; while (f < b - 1 && turned[f + 1] < c) f++;
      const s = (f + clamp((c - turned[f]) / (turned[f + 1] - turned[f] || 1), 0, 1)) * t.hop * fs, k = Math.floor(s), w = s - k; y[i] = (sound[k] || 0) * (1 - w) + (sound[k + 1] || 0) * w;
    }
    const data = close(y, cycles, per); loops.push({ rpm: Math.round(goal), on, cycles, fs, data, steady: best.steady });
  }
  const bank = finish(loops, cylinders, name); bank.trace = { hop: t.hop, rpm: rpm.map(Math.round), sure: t.sure.map((v) => Math.round(v * 100) / 100) }; bank.range = [Math.round(lo), Math.round(hi)];
  return bank;
}

// Loops whose speed is known: { rpm, on, x, fs }. How many cycles are in each is worked out from its length and its sound.
export function fromLoops(list, { cylinders = 8, name = 'Recording' } = {}) {
  return finish(list.filter((l) => l.x.length > l.fs * 0.04).map((l) => {
    const per = 120 / l.rpm * l.fs; let cycles = Math.max(1, Math.round(l.x.length / per));
    return { rpm: l.rpm, on: l.on, cycles, fs: l.fs, data: Float32Array.from(l.x) };
  }), cylinders, name);
}

// What a file name says about a loop: B4_on_3500.wav, 100_2000.wav, engine off 4500rpm.wav.
export function readName(file) {
  const base = file.split(/[\\/]/).pop().replace(/\.[a-z0-9]+$/i, ''), nums = [...base.matchAll(/(\d{3,5})(?!\d)/g)].map((m) => Number(m[1])).filter((v) => v >= 300 && v <= 20000), k = base.match(/(\d+(?:\.\d+)?)\s*k(?:rpm)?(?![a-z])/i);
  const rpm = k ? Math.round(Number(k[1]) * 1000) : nums.length ? nums[nums.length - 1] : 0;
  return { rpm, on: !/(^|[^a-z])(off|coast|decel|unload|noload|lift)([^a-z]|$)/i.test(base) && !/(^|[^0-9])000_/.test(base) };
}

// Plays a bank at any speed, live or for the export. Loops are read by engine angle, so neighbours stay in step.
export class Sampler {
  constructor(bank, fs) { this.fs = fs; this.on = bank.loops.filter((l) => l.on); this.off = bank.loops.filter((l) => !l.on); if (!this.on.length) this.on = this.off; this.quiet = this.off.length ? 1 : 0.55; if (!this.off.length) this.off = this.on; this.at = 0; }
  one(list, rpm) {
    let i = 0; while (i < list.length - 2 && list[i + 1].rpm < rpm) i++;
    const a = list[i], b = list[i + 1] || a, w = a === b ? 0 : clamp((rpm - a.rpm) / (b.rpm - a.rpm), 0, 1);
    return (w < 1 ? this.read(a) * Math.cos(w * Math.PI / 2) : 0) + (w > 0 ? this.read(b) * Math.sin(w * Math.PI / 2) : 0);
  }
  read(l) { const n = l.data.length, p = (this.at / l.cycles % 1) * n, i = Math.floor(p), w = p - i; return l.data[i % n] * (1 - w) + l.data[(i + 1) % n] * w; }
  step(rpm, load) {
    this.at += rpm / 120 / this.fs; if (this.at > 5040) this.at -= 5040;
    const w = clamp(load, 0, 1); return (w > 0 ? this.one(this.on, rpm) * w : 0) + (w < 1 ? this.one(this.off, rpm) * this.quiet * (1 - w) : 0);
  }
}
// For finishLoops: a loop of n samples at this speed.
export const loopOf = (bank, fs = 44100) => (rpm, on, n) => {
  const cycles = Math.max(1, Math.round(n * rpm / 120 / fs)), s = new Sampler(bank, fs), y = new Float32Array(n), tail = Math.min(n >> 1, 4000); const v = new Float32Array(n + tail);
  s.at = 0; for (let i = 0; i < n + tail; i++) { s.at = i / n * cycles; v[i] = (() => { const list = on ? s.on : s.off; return s.one(list, rpm) * (on ? 1 : s.quiet); })(); }
  for (let i = 0; i < n; i++) y[i] = i < tail ? v[i] * i / tail + v[n + i] * (1 - i / tail) : v[i];
  return y;
};
