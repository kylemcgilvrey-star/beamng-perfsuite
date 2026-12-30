// How an engine starts, by how warm it is: the app and the game both go by these numbers. T is in degrees Celsius.
import { FUELS } from './spec.js';
import { isTwo } from './two.js';
import { STARTERS, starterOf, crankTime, old } from './starter.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
// Straight lines between [x, y] points.
export function line(points, x) { if (x <= points[0][0]) return points[0][1]; for (let i = 1; i < points.length; i++) { const [a, b] = points[i - 1], [c, d] = points[i]; if (x <= c) return b + (d - b) * (x - a) / (c - a); } return points.at(-1)[1]; }

// 1 at -20 degrees, 0 from 60 on.
export const coldness = (T) => clamp((60 - T) / 80, 0, 1.25);

export const kindOf = (s) => (s.fuel.type === 'diesel' ? 'diesel' : old(s) ? 'carburettor' : 'injection');
// Seconds of cranking that the cold adds. Petrol hardly turns to vapour in the cold, alcohol not at all, and a diesel lights by the heat of its compression alone.
const MORE = {
  injection: [[-40, 5.3], [-30, 3.5], [-20, 1.9], [-10, 0.9], [0, 0.4], [20, 0]],
  carburettor: [[-40, 11.5], [-30, 8], [-20, 5], [-10, 2.7], [0, 1.3], [20, 0]],
  diesel: [[-40, 11], [-30, 7.5], [-20, 4], [-10, 2.1], [0, 1], [20, 0]],
};
const SPIRIT = { e85: 1.7, methanol: 2.2 };
// A kick starter turns the engine only while the leg pushes, so it counts in kicks: it fires on the last of them.
export const kicks = (s, T) => { const S = STARTERS[starterOf(s)]; return S.every ? Math.max(1, Math.ceil((turning(s, T) - 0.2) / S.every)) : 0; };
export const tempo = (pace) => Math.max(0.5, pace ** 0.8); // how fast one kick follows the other, and the pitch of a recorded starter
export const need = (s, T) => { const n = kicks(s, T); return n ? (n - 1) * STARTERS[starterOf(s)].every / tempo(pace(s, T)) + 0.05 : turning(s, T); };
function turning(s, T) {
  const warm = crankTime(s), more = line(MORE[kindOf(s)], T) * (SPIRIT[s.fuel.type] || 1) * (kindOf(s) === 'diesel' ? clamp(17 / s.block.compression, 0.75, 1.25) : 1);
  // Too little extra fuel and it takes longer, too much and it is wet inside.
  const best = 15, off = (s.cold.choke - best) / best, mix = off < 0 ? 1 + 0.8 * off * off : 1 + 0.25 * off * off;
  return Math.min(25, warm * (T > 50 ? 0.75 : 1) + more * s.cold.hard * (s.fuel.type === 'diesel' ? 1 : mix));
}

// The share of the warm cranking speed that thick oil and a cold battery leave.
const THICK = [[-40, 0.33], [-30, 0.44], [-20, 0.58], [-10, 0.69], [0, 0.78], [20, 0.92], [40, 0.97], [80, 1]], BATTERY = [[-40, 0.66], [-30, 0.75], [-20, 0.84], [0, 0.95], [20, 1]], OIL = { thin: 0.7, mid: 1, thick: 1.3, race: 1.7 };
export const pace = (s, T) => clamp(line(THICK, T) ** OIL[s.block.oil] * line(BATTERY, T) * s.cold.starter / 100, 0.22, 1.5);

// How much higher it idles. Every engine that has stood overnight does, in summer too: it only stops when the coolant is nearly warm.
const FAST = [[-40, 1.35], [-20, 1.25], [0, 1.12], [20, 1], [40, 0.75], [55, 0.4], [70, 0]];
export const raised = (s, T) => s.cold.idle / 100 * line(FAST, T);
// How much of that is left after running for this many seconds: it races for a moment after the start, and half of it goes within the first minutes.
export const settled = (ran) => 0.5 + 0.5 * Math.exp(-ran / 80) + 0.35 * Math.exp(-ran / 6);
// How likely it is to fire, run a moment and die.
export const dies = (s, T) => clamp(s.cold.stall / 100 * coldness(T) ** 2.5, 0, 0.95);

// Share of the charges that don't burn while it idles, after running for this many seconds. It is worst right after the start.
export function missing(s, T, ran) {
  const c = coldness(T); if (c < 0.03) return 0; const left = clamp(1 - ran / (s.cold.clear * (0.3 + c)), 0, 1), petrol = s.fuel.type !== 'diesel', lean = petrol ? clamp((12 - s.cold.choke) / 12, 0, 1) : 0, wet = petrol ? clamp((s.cold.choke - 30) / 30, 0, 1) : 0;
  return clamp(s.cold.rough * c * (0.03 + 0.2 * left) + c * (0.22 * lean + 0.16 * wet) * (0.35 + 0.65 * left), 0, 0.45);
}

const TEMPS = [-40, -30, -20, -10, 0, 10, 20, 30, 40, 55, 70, 90], round = (x, k = 1000) => Math.round(x * k) / k;
// The same for the game's script: what it needs to know, in tables.
export function forGame(s) {
  const row = (f) => TEMPS.map((T) => [T, round(f(T))]), id = starterOf(s);
  return { kind: kindOf(s), ...(STARTERS[id].every ? { every: STARTERS[id].every, stroke: STARTERS[id].stroke } : {}), cylinders: s.block.cylinders * (isTwo(s) ? 2 : 1), /* the script counts beats in two turns */ need: row((T) => turning(s, T)), speed: row((T) => STARTERS[id].rpm * pace(s, T)), idle: row((T) => raised(s, T)), dies: row((T) => dies(s, T)), missFirst: row((T) => missing(s, T, 0)), missLater: row((T) => missing(s, T, 1e9)), clear: s.cold.clear, oil: OIL[s.block.oil] };
}

// ---------------------------------------------------------------- heat

// What share of the fuel's energy becomes work, by load. The game turns the rest into heat, and without this table it knows of none.
// It works with the torque inside the engine, before friction, so that is counted in here too.
export function efficiency(s, curve, lost) {
  let sum = 0, n = 0; curve.torque.forEach((t, i) => { const fuel = curve.fuel[i]; if (fuel > 0 && t > 0) { sum += (t + lost(curve.rpm[i])) * (isTwo(s) ? 2 : 4) * Math.PI / (fuel * FUELS[s.fuel.type].lhv); n++; } });
  const full = clamp(n ? sum / n : 0.3, 0.16, 0.44); return [[0, 0.4], [0.1, 0.65], [0.4, 1], [0.7, 1.06], [1, 1]].map(([x, k]) => [x, round(full * k)]);
}
// The header at full throttle, in degrees Celsius over the engine speed, and how long its wall takes to get there.
export const header = (s, curve) => ({ hot: curve.rpm.map((r, i) => [r, Math.round(curve.metal[i] - 273)]).filter((_, i, a) => i % 3 === 0 || i === a.length - 1), slow: round(9 + 7 * s.exhaust.headerWall, 10) });
