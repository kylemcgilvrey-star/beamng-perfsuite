// Designs an exhaust for one engine in one car: pipes as wide and long as the engine wants them, as far as there is room for them in this car.
// All in metres here; what comes out are values of the engine, in millimetres and litres.
import { displacement, twinPipes } from './spec.js';
import { hasTurbo } from './boost.js';
import { chambered } from './two.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), CELL = 0.04, CLEAR = 0.1; // nothing hangs lower than this above the road
// How it is meant to be. gas: metres a second through the pipe at full power. share: litres of silencer for each litre of engine.
export const STYLES = {
  factory: { label: 'Like a factory one', gas: 125, share: 5, muffler: 'stock', cat: 'stock', tune: 0.68, wall: 1.5, metal: 'aluminised', header: 's409', packing: 0.4, cross: 'h' },
  sport: { label: 'Sport', gas: 95, share: 3.2, muffler: 'straight', cat: 'sport', tune: 0.78, wall: 1.5, metal: 's304', header: 's304', packing: 0.4, cross: 'x' },
  race: { label: 'Race', gas: 78, share: 1.4, muffler: 'straight', cat: 'none', tune: 0.88, wall: 1.2, metal: 's304', header: 's304', packing: 0.3, cross: 'x' },
};
const SIZES = [38, 42, 45, 48, 51, 54, 57, 60, 63, 67, 70, 76, 80, 85, 89, 95, 102, 114, 127], pipeNear = (d) => SIZES.reduce((a, b) => (Math.abs(b - d) < Math.abs(a - d) ? b : a)), pipeBelow = (d) => SIZES.filter((q) => q <= d + 0.5).at(-1) || SIZES[0];

// The lowest thing above each spot of the road, from what the car is made of. Seen once for each car.
export function underside(car) {
  if (car.underside) return car.underside; const b = car.box, x0 = b.min[0] - CELL, z0 = b.min[2] - CELL, nx = Math.ceil((b.max[0] - x0) / CELL) + 1, nz = Math.ceil((b.max[2] - z0) / CELL) + 1, low = new Float32Array(nx * nz).fill(9);
  for (const m of car.meshes) {
    if (m.kind === 'lid') continue; const p = m.pos, wheel = m.kind === 'wheel';
    for (let i = 0; i + 8 < p.length; i += 9) {
      const lo = Math.min(p[i + 1], p[i + 4], p[i + 7]); if (lo > car.ground + 0.75) continue; const n = Math.min(60, Math.ceil(Math.max(Math.hypot(p[i] - p[i + 3], p[i + 2] - p[i + 5]), Math.hypot(p[i] - p[i + 6], p[i + 2] - p[i + 8]), Math.hypot(p[i + 3] - p[i + 6], p[i + 5] - p[i + 8])) / CELL * 1.3) + 1);
      for (let a = 0; a <= n; a++) for (let c = 0; a + c <= n; c++) { const d = n - a - c, at = (k) => (p[i + k] * a + p[i + 3 + k] * c + p[i + 6 + k] * d) / n, q = Math.floor((at(0) - x0) / CELL) + nx * Math.floor((at(2) - z0) / CELL), y = wheel ? car.ground : at(1); if (q >= 0 && q < low.length && y < low[q]) low[q] = y; }
    }
  }
  return (car.underside = { at: (x, z) => { const i = Math.floor((x - x0) / CELL), j = Math.floor((z - z0) / CELL); return i < 0 || j < 0 || i >= nx || j >= nz ? 9 : low[i + nx * j]; } });
}

// How far it is from the engine's middle to the nearest thing beside it, where the header goes. toEngine: from the car's directions into the engine's.
export function beside(car, toEngine, bank) {
  const seen = [], v = [0, 0, 0]; for (const m of car.meshes) if (m.kind === 'body' || m.kind === 'inside' || m.kind === 'wheel') { const p = m.pos; for (let i = 0; i + 8 < p.length; i += 9) for (let k = 0; k < 4; k++) {
    for (let w = 0; w < 3; w++) v[w] = k < 3 ? p[i + k * 3 + w] : (p[i + w] + p[i + 3 + w] + p[i + 6 + w]) / 3; const q = toEngine(v); const x = q[0] * bank.side; if (x > bank.x + 0.03 && x < 1.2 && q[1] < bank.y + 0.04 && q[1] > bank.y - 0.4 && q[2] < bank.front + 0.04 && q[2] > bank.back - 0.25) seen.push(x);
  } }
  seen.sort((a, b) => a - b); return seen.length < 8 ? 0.45 : clamp(seen[Math.floor(seen.length * 0.04)] - bank.x, 0, 0.6);
}

// Many cars in the game have a plain sheet for a floor, and their own exhaust goes through it: on the real car that is a tunnel. So where the pipe runs
// in the sheet there is a hand's width of room around it.
const TUNNEL = 0.095, HALF = 0.16, sunk = (U, p) => U.at(p[0], p[2]) < p[1] + 0.03;

// The best place for a silencer along a pipe. way: { length, at(s) → { p: [x, y, z], t } }. want: cubic metres. keep: how far the pipe next to it is, or null.
export function place(car, way, { want, long, pipe, other, own = [] }) {
  const U = underside(car), n = Math.max(4, Math.floor(way.length / 0.05)), rows = Array.from({ length: n + 1 }, (_, i) => { const { p, t } = way.at(i * way.length / n), h = Math.hypot(t[0], t[2]) || 1; return { s: i * way.length / n, p, side: [-t[2] / h, t[0] / h], steep: h < 0.6, tunnel: sunk(U, p) }; }), low = car.ground + CLEAR; let best = null;
  const tall = [0.09, 0.11, 0.13, 0.15, 0.17, 0.2].filter((h) => h >= pipe + 0.03);
  const wide = rows.map((r) => tall.map((h) => { // how far a box this tall reaches to each side here
    if (r.steep) return [0, 0]; const bottom = clamp(r.p[1] - h / 2, low, Math.max(low, r.p[1] - pipe / 2)), gap = other ? Math.min(...other.map((q) => Math.hypot(q[0] - r.p[0], q[2] - r.p[2]))) / 2 : 9;
    return [1, -1].map((k) => { let d = 0; while (d < 0.42) { const x = r.p[0] + r.side[0] * k * (d + CELL / 2), z = r.p[2] + r.side[1] * k * (d + CELL / 2); if ((r.tunnel && d + CELL / 2 < HALF ? Math.max(U.at(x, z), r.p[1] + TUNNEL) : U.at(x, z)) < bottom + h - 0.005) break; d += CELL; } return Math.min(d, 0.4, gap - 0.015); });
  }));
  for (const L of [1, 0.85, 0.7, 0.55, 0.42].map((k) => k * long)) { const span = Math.max(1, Math.round(L / way.length * n)); if (span >= n - 2) continue;
    for (let a = Math.ceil((way.length < 1.3 ? 0.12 : 0.22) * n); a + span <= n - 1; a++) for (let j = 0; j < tall.length; j++) {
      let l = 9, r = 9; for (let q = a; q <= a + span; q++) { l = Math.min(l, wide[q][j][0]); r = Math.min(r, wide[q][j][1]); } const half = Math.min(l, r) >= pipe / 2 + 0.01 ? (l + r) / 2 : 0, h = tall[j]; if (!half) continue;
      const w = Math.min(2 * Math.min(l, r), h * 3, Math.max(h, want / (L * h * 0.86))), V = w * h * L * 0.86, mid = rows[a + (span >> 1)], near = own.some((b) => mid.p[2] > b.z0 - 0.15 && mid.p[2] < b.z1 + 0.15), flat = w / h;
      const score = Math.min(1, V / want) + (near ? 0.12 : 0) + 0.06 * L / long - 0.05 * Math.abs(flat - 1.5) + 0.05 * a / n; if (!best || score > best.score) best = { score, from: rows[a].s, long: L, wide: w, tall: h, volume: V, near };
    } }
  return best;
}

// The least height there is over the road along a pipe: what the pipe has to fit into.
function height(car, way) { const U = underside(car); let least = 9; for (let s = 0.35; s < way.length - 0.3; s += 0.05) { const { p, t } = way.at(s); if (Math.abs(t[1]) > 0.5) continue; const y = sunk(U, p) ? p[1] + TUNNEL * 0.6 : U.at(p[0], p[2]); least = Math.min(least, y - car.ground - 0.085); } return least; }

// Whether both banks end in one pipe: where the car has room for only one, or a small engine doesn't need two.
export const joins = (car, s, style) => s.block.layout !== 'I' && ['both', 'side', 'dump'].includes(s.exhaust.exit) === false && (car.route.lanes.length < 2 && (style !== 'race' || displacement(s) < 0.0035) || style === 'factory' && displacement(s) < 0.0032);

// s: the engine. ways: where its pipes run in the car. banks: [{ side, x, y, front, back }] in the engine's directions, where its exhaust ports are.
// Gives { values, why: [sentences] }.
export function design(car, s, style, { ways, banks, toEngine, joined }) {
  if (chambered(s)) return { values: { 'chamber.auto': true }, why: ['An expansion chamber is made for the engine, not for the car: its cones follow from the ports and the speed it is tuned to.'] };
  const D = STYLES[style], out = {}, why = [], mm = (v) => Math.round(v * 1000), N = s.block.cylinders, V1 = displacement(s) / N * 1e6, turbo = hasTurbo(s), red = s.ecu.redline, X = s.exhaust, two = twinPipes(s) && banks.length === 2;
  const boost = s.boost.type === 'none' ? 1 : 1 + s.boost.psi / 14.7 * 0.8, air = displacement(s) * red / 120 * 0.95 * 1.2 * boost * 1.07; // kg of exhaust a second at the top
  // ---- header
  const opens = clamp(s.head.exhaustDuration / 2 + s.head.lobeSeparation + s.head.camAdvance - 180, 30, 95); // degrees before the bottom at which the exhaust valve opens
  const tune = red * D.tune, ideal = (850 * (180 + opens) / tune - 3) * 0.0254, rooms = banks.map((b) => beside(car, toEngine, b)), side = Math.min(...rooms), drop = Math.max(0.15, Math.min(...banks.map((b) => b.y - b.low))), per = N / banks.length;
  const bore = clamp(2.1 * Math.sqrt(V1 / ((ideal / 0.0254 + 3) * 25)) * 25.4 * (turbo ? 0.94 : 1) * Math.sqrt(boost ** 0.3), 24, 64), od = bore / 1000 + 0.004;
  const most = 0.34 + 1.5 * Math.max(0, side - od) + 0.75 * drop, log = side < od + 0.022 || style === 'factory' && (turbo || side < 0.12);
  if (log) Object.assign(out, { 'exhaust.header': 'log', 'exhaust.primaryLength': mm(clamp(0.09 + side * 0.4, 0.09, 0.16)), 'exhaust.primaryDia': Math.round(bore * 1.9) / 2, 'exhaust.unequal': 10, 'exhaust.headerMetal': 'iron', 'exhaust.headerWall': 4.5, 'exhaust.collectorLength': 200 });
  else { const len = clamp(turbo ? Math.min(0.42, ideal) : style === 'factory' ? Math.min(0.42, ideal * 0.45) : ideal, 0.2, most), pairs = per === 4 && (style === 'sport' && red > 6900 || style === 'factory'); Object.assign(out, { 'exhaust.header': pairs ? 'pairs' : 'merge', 'exhaust.primaryLength': Math.round(mm(pairs ? len * 0.62 : len) / 5) * 5, 'exhaust.primaryDia': Math.round(bore * 2) / 2, 'exhaust.unequal': style === 'factory' ? 25 : style === 'sport' ? 8 : 3, 'exhaust.headerMetal': D.header, 'exhaust.headerWall': style === 'race' ? 1.2 : 1.6, 'exhaust.collectorLength': style === 'factory' ? 200 : Math.round(clamp(len * 0.45, 0.15, 0.4) * 100) * 10, ...(pairs ? { 'exhaust.secondaryLength': Math.round(mm(len * 0.38) / 5) * 5 } : {}) }); if (len < ideal * 0.8 && !turbo && style !== 'factory') why.push(`The header would like ${mm(ideal)} mm, but only ${mm(len)} mm fit beside the engine.`); }
  if (log) why.push(style === 'factory' && side >= 0.12 ? 'A cast manifold, as factories use with a turbo.' : side < od + 0.022 ? `There are only ${mm(side)} mm beside the engine, so it gets a tight cast manifold.` : 'A cast manifold.');
  out['exhaust.collectorDia'] = Math.round(clamp(out['exhaust.primaryDia'] * (per >= 4 ? 1.55 : per === 3 ? 1.42 : 1.25), 32, 120));
  // ---- the pipes: wide enough for the gas, as far as they fit under the floor
  const n = two && !joined ? 2 : 1, wish = 1000 * Math.sqrt(4 * air / n / 0.5 / D.gas / Math.PI), fits = 1000 * Math.min(...ways.map((w) => height(car, w))) - 4; let pipe = pipeNear(wish); if (pipe > fits) { pipe = pipeBelow(Math.max(45, fits)); why.push(`The floor leaves room for ${pipe} mm pipes; the engine could use ${Math.round(wish)} mm.`); }
  // In the model both pipes of a Y are as wide as set, and the one behind it a third wider.
  if (two && joined) pipe = pipeNear(pipe / 1.3); out['exhaust.pipeDia'] = pipe; out['exhaust.tipDia'] = clamp(Math.round(style === 'factory' ? Math.max(pipe * 0.95, Math.min(pipe * 1.3, car.route.tips[0].r * 2000)) : pipe * (style === 'sport' ? 1.3 : 1.15)), 30, 160);
  Object.assign(out, { 'exhaust.metal': D.metal, 'exhaust.wall': D.wall, 'exhaust.bend': style === 'factory' ? 'crush' : 'mandrel', 'exhaust.cat': s.fuel.type === 'methanol' || s.fuel.type === 'race' ? 'none' : D.cat, 'exhaust.packing': D.packing, 'exhaust.flap': 0, 'exhaust.resonator': 0 });
  if (two && !joined) { // where the two pipes run closest together
    const [a, b] = ways, gap = (k) => { const p = a.at(a.length * k).p, q = b.at(b.length * k).p; return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }; let at = 0.25, best = 9; for (let k = 0.15; k <= 0.4; k += 0.05) if (gap(k) < best - 0.01) { best = gap(k); at = k; } out['exhaust.crossover'] = best > 0.9 ? 'none' : D.cross; out['exhaust.crossoverAt'] = clamp(Math.round(at * 100 * 1.25), 10, 70); out['exhaust.crossoverDia'] = Math.round(pipe * (D.cross === 'x' ? 0.6 : 0.8)); if (best > 0.9) why.push('The two pipes never come near each other in this car, so there is no crossover.');
  } else if (two) { out['exhaust.crossover'] = 'y'; out['exhaust.crossoverAt'] = 12; out['exhaust.catAt'] = 'joined'; }
  if (banks.length === 2 && two) { const d = Math.abs(ways[0].length - (ways[1]?.length ?? ways[0].length)); out['exhaust.bankOffset'] = d > 0.06 ? Math.round(d * 100) * 10 : 0; if (d > 0.15) why.push(`One bank has ${mm(d)} mm further to go than the other.`); }
  // ---- silencer
  const main = ways.reduce((a, b) => (b.length > a.length ? b : a)), litres = clamp(displacement(s) * 1000 * D.share / n, 2, 30), other = n === 2 ? Array.from({ length: 40 }, (_, i) => { const w = ways.find((q) => q !== main); return w.at(w.length * i / 39).p; }) : null, spot = place(car, main, { want: litres / 1000, long: style === 'factory' ? 0.5 : style === 'sport' ? 0.45 : 0.35, pipe: pipe / 1000 * (two && joined ? 1.3 : 1), other, own: car.route.boxes || [] });
  if (!spot) { out['exhaust.muffler'] = 'none'; why.push(main.length < 1 ? `There is only ${mm(main.length)} mm between the header and the tip in this car, too little for a silencer.` : 'There is no room for a silencer anywhere along the pipe.'); } else {
    const flat = spot.wide / spot.tall; Object.assign(out, { 'exhaust.muffler': style === 'factory' ? (flat > 1.7 ? 'turbo' : 'stock') : style === 'sport' && s.block.crank === 'cross' && N === 8 && red < 6800 ? 'chambered' : D.muffler, 'exhaust.mufflerLength': Math.round(spot.long * 100) * 10, 'exhaust.mufflerVolume': Math.round(clamp(spot.volume * 1000 / (two && joined ? 1.5 : 1), 1, 40) * 2) / 2, 'exhaust.mufflerFlat': Math.round(clamp(flat, 1, 4) * 20) / 20, 'exhaust.mufflerShape': flat < 1.12 ? 'round' : flat < 2 ? 'oval' : 'box', 'exhaust.tailLength': Math.round(clamp(main.length - spot.from - spot.long, 0.05, 3) * 100) * 10 });
    why.push(`${n === 2 ? 'Each silencer is' : 'The silencer is'} ${flat < 1.12 ? 'round' : flat < 2 ? 'oval' : 'flat'}, ${mm(spot.long)} mm long, ${mm(spot.wide)} wide and ${mm(spot.tall)} tall${spot.near ? ', and sits where the car has its own' : spot.volume < litres / 1000 * 0.75 ? ', the largest that fits under this floor' : ''}.`);
  }
  return { values: out, why };
}
