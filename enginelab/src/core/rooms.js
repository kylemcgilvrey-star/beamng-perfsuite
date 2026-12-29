// The places an engine can run in, and how each one answers to sound: worked out from its size and from what its walls are made of. How it looks is in
// ui/rooms.js.

// How much of a sound a surface swallows, from 0 (all comes back) to 1 (nothing does), at 125, 250, 500, 1000, 2000 and 4000 Hz. Common textbook values.
export const BANDS = [125, 250, 500, 1000, 2000, 4000];
const WALL = {
  concrete: [0.01, 0.02, 0.02, 0.03, 0.04, 0.05], rough: [0.1, 0.08, 0.08, 0.1, 0.12, 0.15], asphalt: [0.02, 0.03, 0.04, 0.06, 0.08, 0.1], brick: [0.03, 0.03, 0.04, 0.05, 0.06, 0.08],
  front: [0.15, 0.12, 0.12, 0.13, 0.14, 0.16], glass: [0.18, 0.08, 0.05, 0.04, 0.03, 0.03], plaster: [0.2, 0.15, 0.1, 0.08, 0.05, 0.05], sheet: [0.3, 0.25, 0.2, 0.18, 0.2, 0.22],
  lined: [0.55, 0.8, 0.9, 0.95, 0.9, 0.85], tiles: [0.35, 0.45, 0.6, 0.7, 0.7, 0.65], foam: [0.75, 0.95, 0.99, 0.99, 0.99, 0.99], shelves: [0.2, 0.3, 0.35, 0.4, 0.45, 0.45],
  rock: [0.05, 0.08, 0.12, 0.18, 0.22, 0.28], sand: [0.15, 0.25, 0.4, 0.55, 0.6, 0.6], grass: [0.11, 0.26, 0.5, 0.65, 0.75, 0.85], snow: [0.45, 0.75, 0.9, 0.95, 0.95, 0.95],
  trees: [0.55, 0.62, 0.7, 0.78, 0.85, 0.9], stand: [0.5, 0.55, 0.65, 0.75, 0.8, 0.85], open: [1, 1, 1, 1, 1, 1],
};
const AIR = [0.0001, 0.0003, 0.0006, 0.001, 0.0024, 0.007]; // what the air itself swallows per metre, as energy

// size: metres across, along and up; without a roof, how high the walls stand. made: left, right, front, back, floor, ceiling. things: square metres of
// what stands about and swallows sound. echo: single far walls, [metres away, how much of it faces the engine].
const room = (kind, name, size, made, things = 0, echo = []) => ({ kind, name, size, made, things, echo });
export const ROOMS = {
  dyno: room('Indoors', 'Dyno cell', [9, 7, 4], ['lined', 'lined', 'lined', 'lined', 'concrete', 'lined'], 10),
  garage: room('Indoors', 'Workshop', [18, 14, 6], ['shelves', 'brick', 'shelves', 'sheet', 'concrete', 'tiles'], 60),
  showroom: room('Indoors', 'Showroom', [22, 18, 5], ['glass', 'plaster', 'glass', 'plaster', 'concrete', 'tiles'], 60),
  hangar: room('Indoors', 'Aircraft hangar', [60, 80, 18], ['sheet', 'sheet', 'sheet', 'sheet', 'concrete', 'lined'], 400),
  studio: room('Indoors', 'Dead quiet', [8, 8, 4], ['foam', 'foam', 'foam', 'foam', 'foam', 'foam'], 10),
  parking: room('Concrete', 'Parking garage', [40, 70, 2.9], ['open', 'concrete', 'open', 'concrete', 'concrete', 'rough'], 450),
  tunnel: room('Concrete', 'Tunnel', [9, 160, 6], ['rough', 'rough', 'open', 'open', 'asphalt', 'rough'], 120),
  bridge: room('Concrete', 'Under the bridge', [24, 60, 9], ['open', 'open', 'concrete', 'concrete', 'asphalt', 'concrete'], 40),
  city: room('Outdoors', 'City street at night', [18, 160, 16], ['front', 'front', 'open', 'open', 'asphalt', 'open'], 150),
  pit: room('Outdoors', 'Race pit lane', [28, 120, 7], ['front', 'open', 'open', 'open', 'asphalt', 'open'], 60),
  track: room('Outdoors', 'Race track at dusk', [220, 160, 8], ['stand', 'open', 'open', 'open', 'asphalt', 'open']),
  forest: room('Outdoors', 'Forest road', [16, 120, 14], ['trees', 'trees', 'open', 'open', 'asphalt', 'open'], 100),
  canyon: room('Outdoors', 'Desert canyon', [90, 240, 60], ['rock', 'rock', 'open', 'open', 'sand', 'open'], 0, [[140, 0.5]]),
  salt: room('Outdoors', 'Salt flats', [4000, 4000, 0], ['open', 'open', 'open', 'open', 'sand', 'open']),
  snow: room('Outdoors', 'Snowy mountain pass', [160, 200, 40], ['snow', 'open', 'open', 'open', 'snow', 'open'], 0, [[210, 0.4]]),
};

// What the place does to a steady sound, for each band. rt: seconds until it has died away by 60 dB (Eyring). level: how much energy the walls hand
// round, against what arrives straight from the engine one metre away.
export function acoustics(r) {
  const [W, L, H] = r.size, V = W * L * H, areas = [L * H, L * H, W * H, W * H, W * L, W * L], S = areas.reduce((a, b) => a + b, 0);
  return BANDS.map((hz, b) => {
    if (!V) return { hz, rt: 0, level: 0 };
    const soaked = Math.min(0.98, (areas.reduce((a, s, i) => a + s * WALL[r.made[i]][b], 0) + r.things * Math.min(1, 0.35 + 0.15 * b)) / S), rt = 0.161 * V / (-S * Math.log(1 - soaked) + 4 * AIR[b] * V);
    return { hz, rt, level: 16 * Math.PI * (1 - soaked) / (S * soaked) };
  });
}

// The answer itself, for the left and the right ear, as the pressure that follows a click of 1 one metre away. The click itself and its bounce off the
// ground under the engine are not in it: they come with the engine.
export function response(r, fs) {
  const A = acoustics(r), [W, L, H] = r.size, most = Math.max(...A.map((a) => a.rt)), late = Math.min(0.11, Math.sqrt(W * L * H) / 1000), n = Math.max(256, Math.ceil(fs * Math.min(4, Math.max(most * 0.9, W * L * H ? 0.12 : 0, ...r.echo.map(([m]) => 2 * m / 343 + 0.08)))));
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741823.5 - 1; };
  const split = BANDS.slice(0, -1).map((f) => 1 - Math.exp(-2 * Math.PI * f * Math.SQRT2 / fs)), out = [];
  // Where the engine and the ears usually are: a few metres apart, never quite in the middle, or all echoes would fall together.
  const from = [W * 0.46, L * 0.47, 0.5];
  for (let ear = 0; ear < 2; ear++) {
    const at = [from[0] + 2.4 + (ear ? 0.09 : -0.09), from[1] - 2.1, 1.6], first = BANDS.map(() => new Float32Array(n)), y = new Float32Array(n);
    if (H) {
      const top = Math.ceil(late * 343 / 2 / Math.min(W, L, H)) + 1, reach = (d) => Math.min(top, Math.ceil(late * 343 / 2 / d) + 1);
      for (let i = -reach(W); i <= reach(W); i++) for (let j = -reach(L); j <= reach(L); j++) for (let k = -reach(H); k <= reach(H); k++) for (let q = 0; q < 8; q++) {
        const a = q & 1, b = q >> 1 & 1, c = q >> 2, hits = [Math.abs(i - a), Math.abs(i), Math.abs(j - b), Math.abs(j), Math.abs(k - c), Math.abs(k)], order = hits[0] + hits[1] + hits[2] + hits[3] + hits[4] + hits[5]; if (order === 0 || order === 1 && hits[4] === 1) continue;
        const d = Math.hypot((a ? -1 : 1) * from[0] + 2 * i * W - at[0], (b ? -1 : 1) * from[1] + 2 * j * L - at[1], (c ? -1 : 1) * from[2] + 2 * k * H - at[2]), t = d / 343; if (t > late * 1.5) continue;
        const p = Math.floor(t * fs), f = t * fs - p, fade = t > late ? 1.5 - 0.5 * t / late : 1; if (p + 1 >= n) continue;
        // Each wall keeps some, and scatters a quarter of the rest, which goes into the tail.
        for (let m = 0; m < BANDS.length; m++) { let e = 0.75 ** order * Math.exp(-AIR[m] * d); for (let w = 0; w < 6 && e > 0; w++) if (hits[w]) e *= (1 - WALL[r.made[w]][m]) ** hits[w]; if (e < 1e-6) continue; const g = Math.sqrt(e) * fade / d; first[m][p] += g * (1 - f); first[m][p + 1] += g * f; }
      }
    }
    for (const [m, much] of r.echo) { // a rock face answers from many places at once
      const t0 = Math.floor((2 * m + (ear ? 0.4 : 0)) / 343 * fs), len = Math.floor(0.05 * fs); let e = 0; for (let i = 0; i < len; i++) e += Math.exp(-8 * i / len) / 3;
      for (let i = 0; i < len && t0 + i < n; i++) { const v = rnd() * much / (2 * m) * Math.exp(-4 * i / len) / Math.sqrt(e); for (let b = 0; b < BANDS.length; b++) first[b][t0 + i] += v * Math.sqrt((1 - WALL.rock[b]) * Math.exp(-AIR[b] * 2 * m)); }
    }
    // The tail: noise that dies away in every band at its own pace. It starts where single echoes can no longer be told apart.
    const low = new Float64Array(split.length), lows = first.map(() => new Float64Array(split.length)), fall = A.map((a) => (a.rt ? Math.exp(-6.908 / (a.rt * fs)) : 0)), size = A.map((a) => (a.rt ? Math.sqrt(a.level * 13.8 / (fs * a.rt) * 3) : 0)), lo = Math.floor(late * 0.6 * fs), hi = Math.floor(late * 1.4 * fs);
    for (let i = 0; i < n; i++) {
      const v = rnd(), rise = i <= lo ? 0 : i >= hi ? 1 : (i - lo) / (hi - lo); let was = 0, s = 0;
      for (let b = 0; b < BANDS.length; b++) {
        let part; if (b < split.length) { low[b] += split[b] * (v - low[b]); part = low[b] - was; was = low[b]; } else part = v - was;
        size[b] *= fall[b]; s += part * size[b] * rise;
        const x = first[b][i], q = lows[b]; if (b < split.length) { q[b] += split[b] * (x - q[b]); if (b) q[b - 1] += split[b - 1] * (x - q[b - 1]); s += q[b] - (b ? q[b - 1] : 0); } else { q[b - 1] += split[b - 1] * (x - q[b - 1]); s += x - q[b - 1]; }
      }
      y[i] = s * Math.min(1, (n - i) / (0.05 * fs));
    }
    out.push(y);
  }
  return out;
}
