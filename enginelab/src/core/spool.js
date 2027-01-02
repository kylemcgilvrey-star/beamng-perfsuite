// The turbo as a sound of its own for the game. There it follows the turbo's real speed, as the engine's loops follow the engine's.
import { Wheel, Whistle, hasTurbo } from './boost.js';
import { Strip } from './dsp.js';

// The game thinks in revs per minute of an engine. A wheel at the highest speed it can stand is this many of them.
export const SPIN = 9000;
const SPEEDS = 16, FROM = 0.1, TO = 1.08, SECONDS = 2.2;
// In the app one stands beside the engine and hears the turbo from two metres away. In the game the camera is behind the car, where the engine is further
// away than the tips and in no recording was there anything of the turbo. This much (dB) makes up for it.
const NEARER = 8;

// One speed, as a loop without a seam: all of its tones turn a whole number of times, and its noise comes round with it.
function whirl(B, share, flow, fs, size, count) {
  const wheel = new Wheel(size, count), f0 = wheel.top * share / (2 * Math.PI), turns = 77 * Math.max(1, Math.round(SECONDS * f0 / 77)), n = Math.round(turns * fs / f0), v = new Whistle(fs, B.blades, count); wheel.w = 2 * Math.PI * turns * fs / n; wheel.x = flow;
  let seed = 4711, mean = 0; const noise = new Float64Array(n), y = new Float32Array(n); for (let i = 0; i < n; i++) { seed = (seed * 16807) % 2147483647; mean += noise[i] = seed / 1073741823.5 - 1; } mean /= n;
  for (let r = 0; r < 2; r++) for (let i = 0; i < n; i++) y[i] = v.run(wheel, noise[i] - mean, B.whine, 1 / fs);
  return y;
}

const rms = (x) => { let e = 0; for (const v of x) e += v * v; return Math.sqrt(e / x.length); };

// raw: the engine's own loops, which tell how fast the turbo turns at full boost and how loud it is next to the engine. gains: what is heard of each part in
// front of the engine. top: how loud (dB) the loudest loop of the engine is. Gives null without a turbo.
export function turboLoops(spec, raw, gains, top, fs = 44100) {
  const full = raw.filter((r) => r.load === 1 && r.spin > 0).reduce((a, r) => (!a || r.spin > a.spin ? r : a), null); if (!hasTurbo(spec) || !full) return null;
  const B = spec.boost, two = B.stages === 'compound', others = Math.sqrt(['exhaust', 'intake', 'mech', 'pipe'].reduce((a, k) => a + (rms(full.loops[k]) * gains[k].gain) ** 2, 0)), beside = 20 * Math.log10(rms(full.loops.boost) * gains.boost.gain / (others + 1e-9) + 1e-6);
  const sound = (share, flow) => { const x = whirl(B, share, flow, fs, B.size, B.count), s = new Strip(fs); s.set(spec.sound.boost); if (two) { const slow = whirl(B, share * 0.7, flow, fs, B.size * 1.5, 1); for (let i = 0; i < x.length; i++) x[i] += 0.8 * slow[i % slow.length]; } const y = new Float32Array(x.length); for (let r = 0; r < 2; r++) for (let i = 0; i < x.length; i++) y[i] = s.run(x[i]); return y; };
  const flow = Math.max(0.35, Math.min(1, full.flow || 0.6)), want = top + Math.max(-16, Math.min(-3, beside + NEARER)), up = 10 ** (want / 20) / (rms(sound(full.spin, flow)) + 1e-9);
  const loops = []; for (let i = 0; i < SPEEDS; i++) { const rpm = Math.round(SPIN * FROM * (TO / FROM) ** (i / (SPEEDS - 1)) / 10) * 10; for (const load of [0, 1]) { const y = sound(rpm / SPIN, load ? flow : 0.12); let most = 0; for (const v of y) most = Math.max(most, Math.abs(v)); const g = Math.min(up, 0.96 / (most + 1e-9)); loops.push({ rpm, load, turbo: y.map((v) => v * g) }); } }
  return { loops, full: full.spin * SPIN, up };
}
