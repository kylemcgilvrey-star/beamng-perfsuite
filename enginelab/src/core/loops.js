// What a recording needs before it may run in a loop in the game. The app never plays loops, so none of this happens there.
import { fft } from './dsp.js';

// The spectrum of a sound of any length, and back. (Bluestein: a chirp turns it into a sum that a power of two can do.)
const chirps = new Map();
function chirp(n) {
  if (chirps.has(n)) return chirps.get(n);
  let m = 1; while (m < 2 * n) m <<= 1; const c = new Float64Array(n), s = new Float64Array(n), re = new Float64Array(m), im = new Float64Array(m);
  for (let i = 0; i < n; i++) { const a = Math.PI * ((i * i) % (2 * n)) / n; c[i] = Math.cos(a); s[i] = Math.sin(a); re[i] = c[i]; im[i] = s[i]; if (i) { re[m - i] = c[i]; im[m - i] = s[i]; } }
  fft(re, im); if (chirps.size > 3) chirps.clear(); const o = { m, c, s, re, im }; chirps.set(n, o); return o;
}
export function anyFft(xr, xi) {
  const n = xr.length, { m, c, s, re, im } = chirp(n), a = new Float64Array(m), b = new Float64Array(m);
  for (let i = 0; i < n; i++) { a[i] = xr[i] * c[i] + xi[i] * s[i]; b[i] = xi[i] * c[i] - xr[i] * s[i]; }
  fft(a, b); for (let i = 0; i < m; i++) { const r = a[i] * re[i] - b[i] * im[i]; b[i] = -(a[i] * im[i] + b[i] * re[i]); a[i] = r; } // turned round, so the same way leads back
  fft(a, b); const yr = new Float64Array(n), yi = new Float64Array(n);
  for (let i = 0; i < n; i++) { const r = a[i] / m, q = -b[i] / m; yr[i] = r * c[i] + q * s[i]; yi[i] = q * c[i] - r * s[i]; }
  return [yr, yi];
}

// How much stronger (dB) than the tones the noise between them may be, by frequency, and the most that is taken from it. fill: how far (dB) what is left
// is turned up again, so that the sound stays as bright as it was. Where there is nothing but hiss, that would only bring the hiss back, so there it isn't.
// How much there is follows recordings of a GT350R: above 1200 Hz up to half of its exhaust is chance, above 5 kHz nearly all. Turned down further than that,
// every turn of the engine is the same as the last, and that is what sounds like a computer.
export const CALM = { exhaust: { rule: [[400, 6], [900, 0], [1800, -1], [3500, 1], [6000, 5]], most: 14, fill: 6 }, other: { rule: [[150, 0], [500, -6], [1500, -9]], most: 40, fill: 4 } };
const at = (rule, hz) => { if (hz <= rule[0][0]) return rule[0][1]; for (let i = 1; i < rule.length; i++) if (hz <= rule[i][0]) { const [a, b] = rule[i - 1], [c, d] = rule[i]; return b + (d - b) * Math.log(hz / a) / Math.log(c / a); } return rule.at(-1)[1]; };

// A hiss that comes round every two seconds, higher and lower with the revs, is what static sounds like. What the engine does in every cycle falls on
// whole multiples of the cycle, all chance between them. So the hiss is turned down there, against the tones around it. Low down, where chance is the
// burble of an exhaust, it stays. count: the engine cycles in the loop.
export function calm(x, count, fs, { rule, most, fill = 0 }) {
  const n = x.length, [re, im] = anyFft(x, new Float64Array(n)), hz = fs / n, half = n >> 1, gain = new Float64Array(half + 1).fill(1), floor = 10 ** (-most / 20), more = [];
  for (let lo = 50, from = Math.round(lo / hz); from <= half; lo *= 1.26) {
    const to = Math.max(from, Math.min(half, Math.round(lo * 1.26 / hz) - 1)); let tone = 0, rest = 0, tones = 0, rests = 0;
    // At least three tones to go by: seen from further away where they are sparse.
    const wide = Math.max(0, Math.ceil((3 * count - (to - from)) / 2)); for (let i = Math.max(1, from - wide); i <= Math.min(half, to + wide); i++) { const e = re[i] * re[i] + im[i] * im[i]; if (i % count) { rest += e; rests++; } else { tone += e; tones++; } }
    // Some of the hiss falls on the tones as well. What is left without it is what the engine really plays.
    if (tones && rests) { const real = Math.max(0, tone - rest * tones / rests), may = real * 10 ** (at(rule, lo * 1.12) / 10), keep = Math.max(floor, Math.sqrt(real / (tone + 1e-30))), g = Math.max(floor, Math.min(1, Math.sqrt(may / (rest + 1e-30)))); for (let i = from; i <= to; i++) gain[i] = i % count ? g : g < 1 ? Math.max(g, keep) : 1; }
    if (fill) { let was = 0, is = 0; for (let i = from; i <= to; i++) { const e = re[i] * re[i] + im[i] * im[i]; was += e; is += e * gain[i] * gain[i]; } const share = Math.max(0, tone - (rests ? rest * tones / rests : 0)) / (tone + rest + 1e-30); more.push([Math.log(lo * 1.12), Math.min(fill * Math.min(1, share / 0.15), 10 * Math.log10((was + 1e-30) / (is + 1e-30)))]); }
    from = to + 1;
  }
  if (more.length) for (let i = 1, k = 0; i <= half; i++) { const f = Math.log(i * hz); while (k < more.length - 2 && f > more[k + 1][0]) k++; const [a, p] = more[k], [b, q] = more[k + 1] || [a + 1, p]; gain[i] *= 10 ** ((p + (q - p) * Math.max(0, Math.min(1, (f - a) / (b - a)))) / 20); }
  for (let i = 1; i <= half; i++) { re[i] *= gain[i]; im[i] *= gain[i]; if (i < n - i) { re[n - i] *= gain[i]; im[n - i] *= gain[i]; } }
  const [yr] = anyFft(re, im.map((v) => -v)), y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = yr[i] / n; return y;
}

const OCTAVES = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000];
// The energy (dB) in each octave of a loop, and the loop with its octaves turned up or down (dB). In between it goes smoothly.
function octaves(x, fs) { const n = x.length, [re, im] = anyFft(x, new Float64Array(n)), hz = fs / n; return { n, re, im, hz, db: OCTAVES.map((f) => { let e = 0; for (let i = Math.max(1, Math.round(f / Math.SQRT2 / hz)); i < Math.min(n >> 1, f * Math.SQRT2 / hz); i++) e += re[i] * re[i] + im[i] * im[i]; return 10 * Math.log10(e / n / n + 1e-12); }) }; }
function toned({ n, re, im, hz }, by) {
  const half = n >> 1; for (let i = 1; i <= half; i++) { const o = Math.max(0, Math.min(OCTAVES.length - 1.001, Math.log2(i * hz / OCTAVES[0]))), a = Math.floor(o), g = 10 ** ((by[a] + (by[a + 1] - by[a]) * (o - a)) / 20); re[i] *= g; im[i] *= g; if (i < n - i) { re[n - i] *= g; im[n - i] *= g; } }
  const [yr] = anyFft(re, im.map((v) => -v)), y = new Float32Array(n); for (let i = 0; i < n; i++) y[i] = yr[i] / n; return y;
}
const total = (db) => 10 * Math.log10(db.reduce((a, v) => a + 10 ** (v / 10), 0));

// Pipes that are only calculated lose the bite of a real exhaust, most of all at low speeds: 20 dB of it at 2000 rpm. least: how far (dB) below the whole sound
// each octave from 500 Hz up is in recordings of cars. What is lower comes part of the way (much) up to that, so a quiet silencer still is one.
export function bite(x, fs, least, much, most) {
  const s = octaves(x, fs), all = total(s.db); return toned(s, OCTAVES.map((f, i) => (f < 400 ? 0 : Math.max(0, Math.min(most, much * (all + least[i - 4] - s.db[i]))))));
}

// ---------------------------------------------------------------- loops that fade into each other

// A pipe or a plenum answers to one speed and not to the next, and where the game goes from loop to loop that is a jump. Each loop is moved part of the way
// (much: 0 to 1, at most this many dB) to what its neighbours are like, octave by octave. rows: loops of one load, their sound under the name k.
export function even(rows, k, fs, much, most) {
  rows = rows.slice().sort((a, b) => a.rpm - b.rpm); if (rows.length < 5) return;
  const seen = rows.map((r) => octaves(r[k], fs)), loud = seen.map((s) => total(s.db)), near = (r, of, wide) => { let sum = 0, w = 0; rows.forEach((o, j) => { const d = Math.log(o.rpm / r.rpm) / wide, g = Math.exp(-d * d / 2); if (g > 0.02) { sum += g * 10 ** (of(j) / 20); w += g; } }); return 20 * Math.log10(sum / w); };
  rows.forEach((r, at) => {
    const s = seen[at], tone = OCTAVES.map((_, b) => Math.max(-most, Math.min(most, much * (near(r, (j) => seen[j].db[b], 0.12) - s.db[b])))), is = total(s.db.map((v, b) => v + tone[b])), all = Math.max(-most, Math.min(most, much * (near(r, (j) => loud[j], 0.35) - is)));
    r[k] = toned(s, tone.map((v) => v + all));
  });
}

const M = 2048;
// One engine cycle, the mean of all in the loop, as a spectrum: entry k is the k-th multiple of the cycle.
export function oneCycle(x, count) {
  const n = x.length, re = new Float64Array(M), im = new Float64Array(M);
  for (let i = 0; i < M; i++) { let a = 0; for (let c = 0; c < count; c++) { const p = (c + i / M) * n / count, k = Math.floor(p), v = x[k % n]; a += v + (x[(k + 1) % n] - v) * (p - k); } re[i] = a / count; }
  fft(re, im); return { re, im };
}
// Between two speeds the game plays both recordings at once. The way through the pipes takes the same time at every speed, but not the same part of a turn, so
// their tones stood against each other and wiped each other out, others at each speed. Revving through that is the sweep of a flanger. Here each loop
// is started a little later, so that it runs in step with the one it fades into. to: the cycle of that one. Returns its own cycle, moved.
export function inStep(x, count, rpm, to) {
  const own = oneCycle(x, count); if (!to) return { x, cycle: own };
  const top = Math.min(M / 2, Math.ceil(2500 / (rpm / 120))), re = new Float64Array(M), im = new Float64Array(M);
  for (let k = 1; k < top; k++) { const w = ((to.re[k] ** 2 + to.im[k] ** 2) * (own.re[k] ** 2 + own.im[k] ** 2) + 1e-30) ** -0.125; re[k] = w * (to.re[k] * own.re[k] + to.im[k] * own.im[k]); im[k] = w * (to.im[k] * own.re[k] - to.re[k] * own.im[k]); }
  for (let k = 1; k < top; k++) im[k] = -im[k]; fft(re, im); // for every start at once, how well the two agree
  let best = 0; for (let j = 0; j < M; j++) if (re[j] > re[best]) best = j;
  const n = x.length, late = Math.round(best / M * n / count), y = new Float32Array(n); for (let i = 0; i < n; i++) y[(i + late) % n] = x[i];
  return { x: y, cycle: oneCycle(y, count) };
}
