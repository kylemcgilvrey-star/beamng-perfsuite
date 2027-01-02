// Recorded starter motors: which one suits an engine, and the sound of it turning that engine over. The recordings are in src/starters, with where they
// come from in credits.txt. Each is the click of the starter and then whole compressions, cut so that the piece between from and to repeats.
import { displacement } from './spec.js';
import { isTwo } from './two.js';

export const STARTERS = {
  four_new: { name: 'Small modern four', cylinders: 4, rpm: 311.7, from: 9554, to: 30778 },
  four_old: { name: 'Old four', cylinders: 4, rpm: 180.6, from: 33659, to: 194798 },
  six: { name: 'Straight six', cylinders: 6, rpm: 179.2, from: 10313, to: 34924 },
  v6: { name: 'V6', cylinders: 6, rpm: 211.3, from: 5051, to: 25926 },
  v8_new: { name: 'Sports car V8', cylinders: 8, rpm: 115.3, from: 10573, to: 39248 },
  v8_truck: { name: 'Pushrod V8', cylinders: 8, rpm: 143.1, from: 6815, to: 34560 },
  v8_big: { name: 'Hot rod big block', cylinders: 8, rpm: 116.3, from: 42767, to: 213434 },
  v8_old: { name: 'Flathead V8', cylinders: 8, rpm: 112.1, from: 21568, to: 145443 },
  // Two kicks, one after the other: every is the time from one to the next in seconds, stroke is how long the leg pushes.
  kick: { name: 'Kick starter', cylinders: 2, rpm: 550, from: 0, to: 101428, every: 1.15, stroke: 0.42 },
  diesel: { name: 'Cold diesel', cylinders: 4, rpm: 127.4, from: 3287, to: 34433 },
  truck: { name: 'Big truck', cylinders: 6, rpm: 135.6, from: 21450, to: 66987 },
};
export const old = (s) => ['carb', 'slide'].includes(s.intake.type) || ['mech', 'shower', 'tbi'].includes(s.fuel.injection);

export function starterOf(s) {
  if (STARTERS[s.sound.starter]) return s.sound.starter; const N = s.block.cylinders, L = displacement(s) * 1000;
  if (s.fuel.type === 'diesel') return L > 5 ? 'truck' : 'diesel'; if (isTwo(s) && N === 1) return 'kick'; if (N <= 5) return old(s) ? 'four_old' : 'four_new'; if (N === 6) return s.block.layout === 'I' ? 'six' : 'v6';
  return old(s) ? (L > 5.5 ? 'v8_big' : 'v8_old') : s.head.train === 'push' ? 'v8_truck' : 'v8_new';
}
// The licences ask for the names of the people who made the recordings, so they go with every mod.
export const credit = (s) => { const id = starterOf(s); const [by, n, licence] = { four_new: ['sound_catcher99', 425158, 'CC0 1.0'], four_old: ['Mihacappy', 871321, 'CC0 1.0'], six: ['qopsinonstudios', 768642, 'CC BY 4.0'], v6: ['EvanBoyerman', 754778, 'CC BY 4.0'], v8_new: ['lmartins', 547057, 'CC BY 4.0'], v8_truck: ['XfiXy8, recorded by Peter Brucker', 467296, 'CC BY 4.0'], v8_big: ['lonemonk', 169041, 'CC BY 4.0'], v8_old: ['lonemonk', 62563, 'CC BY 4.0'], kick: ['martian', 148855, 'CC BY 4.0'], diesel: ['Mullumbimby', 622829, 'CC0 1.0'], truck: ['moloch777', 678490, 'CC0 1.0'] }[id]; return `Starter recording by ${by}, https://freesound.org/s/${n}/ , ${licence}${licence.startsWith('CC BY') ? ' (https://creativecommons.org/licenses/by/4.0/)' : ''}. Cut, ${id === 'kick' ? 'cleaned of noise' : 'stretched'} and changed in volume for this engine.\n`; };

// How long it turns before the engine fires, in seconds.
export const crankTime = (s) => s.sound.crank || (s.fuel.type === 'diesel' ? 1.2 : old(s) ? 1.5 : 0.8);

// Longer or shorter without another pitch: small pieces of the sound, each laid where it fits the one before best.
export function retime(x, by, fs) {
  if (Math.abs(by - 1) < 0.02) return x; const win = Math.round(fs * 0.04), hop = win >> 1, seek = Math.round(fs * 0.012), n = Math.floor(x.length * by), y = new Float32Array(n + win); let last = 0;
  for (let at = 0; at < n; at += hop) {
    let from = Math.round(at / by); if (at) { let best = -Infinity, pick = from; for (let d = -seek; d <= seek; d += 4) { const p = from + d; if (p < 0 || p + hop >= x.length || last + hop + hop >= x.length) continue; let c = 0; for (let i = 0; i < hop; i += 6) c += x[p + i] * x[last + hop + i]; if (c > best) { best = c; pick = p; } } from = pick; }
    for (let i = 0; i < win && from + i < x.length; i++) y[at + i] += x[from + i] * (at === 0 && i < hop ? 1 : 0.5 - 0.5 * Math.cos(2 * Math.PI * (i + 0.5) / win));
    last = from;
  }
  return y.subarray(0, n);
}

// The starter turning this engine: x from the click on, at the speed it was recorded at. More cylinders are more compressions per turn.
export function cranking(s, x, fs, seconds = 4) {
  const S = STARTERS[starterOf(s)], by = S.every ? 1 : S.cylinders / (s.block.cylinders * (isTwo(s) ? 2 : 1)), gain = 10 ** ((s.sound.starterLevel || 0) / 20), body = S.to - S.from, times = Math.max(1, Math.ceil((seconds * fs / by - S.from) / body)), long = new Float32Array(S.from + times * body);
  for (let i = 0; i < long.length; i++) long[i] = x[i < S.from ? i : S.from + (i - S.from) % body] * gain;
  return { x: Float32Array.from(retime(long, by, fs)), from: Math.round(S.from * by), rpm: S.rpm, every: S.every, stroke: S.stroke };
}
