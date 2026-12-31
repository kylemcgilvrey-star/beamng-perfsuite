// The gas in the pipes against what physics books say, and the rooms.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Gas, Pipe } from '../src/core/gas.js';
import { FROM } from '../src/core/gas.wasm.js';
import { ROOMS, acoustics, response, BANDS } from '../src/core/rooms.js';
import { hear } from '../src/core/hear.js';

const FS = 48000, near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} is not ${b}`);
// A smooth pipe that keeps its heat, shut at both ends, full of air at 20 °C.
const tube = (L, d = 0.05) => { const p = new Pipe(L, d, { fast: 680, g: 0.4, rough: 0.0015 }), g = new Gas(FS); g.lay([p], [], { gas: () => 293, wall: () => 293 }); g.film.fill(0); return { p, g, shut: () => { g.near(p, 0, 2 * p.outB, p.TB); g.far(p, 0, 2 * p.outF, p.TF); g.step(); } }; };

test('the compiled solver belongs to its source', () => assert.equal(FROM, createHash('sha256').update(readFileSync(new URL('../src/gas/gas.c', import.meta.url), 'utf8').replace(/\r\n/g, '\n')).digest('hex'), 'run node tools/gas.mjs'));

test('a burst of pressure sends a shock down the pipe as strong and fast as it should be, and no gas gets lost', () => {
  // Twice the pressure on the left: the textbook says a plateau of 40.9 kPa above the rest, behind a shock of 1.16 times the speed of sound.
  const { p, g, shut } = tube(3), half = p.at + (p.n >> 1), P = 101325; for (let j = p.at; j < half; j++) { g.p[j] = P; g.r[j] *= 2; g.e[j] = P / 0.4; }
  const mass = () => { let m = 0; for (let j = p.at; j < p.at + p.n; j++) m += g.r[j]; return m; }, m0 = mass(), T = 0.0025; for (let i = 0; i < T * FS; i++) shut();
  near(mass() / m0, 1, 1e-4, 'mass'); const dx = p.L / p.n, at = (x) => g.p[half + Math.round(x / dx)]; near(at(0.3) / 1000, 40.9, 1.5, 'plateau'); let front = p.at + p.n - 1; while (g.p[front] < 20000) front--; near((front - half) * dx / T, 398, 14, 'speed of the shock');
});

test('a pipe shut at both ends rings at the pitch of its length', () => {
  const L = 0.8, { p, g, shut } = tube(L); for (let j = p.at; j < p.at + p.n; j++) { const x = (j - p.at + 0.5) / p.n, q = 400 * Math.cos(Math.PI * x), r = g.r[j]; g.p[j] = q; g.r[j] = r * (1 + q / 101325 / 1.4); g.e[j] = q / 0.4; }
  let last = 1, count = -1, first = 0, end = 0; for (let i = 0; i < 9600; i++) { shut(); const v = g.p[p.at]; if (last < 0 && v >= 0) { const t = i - 1 + -last / (v - last); if (++count === 0) first = t; end = t; } last = v; } near(count / ((end - first) / FS), 343.1 / (2 * L), 1.5, 'Hz');
});

test('a room answers as its size and its walls say', () => {
  for (const [id, r] of Object.entries(ROOMS)) { const a = acoustics(r); assert.equal(a.length, BANDS.length); for (const b of a) assert.ok(b.rt >= 0 && b.rt < 5 && b.level < 0.5, id); const [l, q] = response(r, 24000); assert.equal(l.length, q.length); let e = 0; for (const v of l) { assert.ok(Number.isFinite(v)); e += v * v; } assert.ok(e < 0.12, `${id}: the echo is never nearly as loud as the engine a metre away: ${e}`); }
  const rt = (id) => acoustics(ROOMS[id])[2].rt; assert.ok(rt('dyno') < 0.25 && rt('studio') < 0.1 && rt('hangar') > 1.5 && rt('tunnel') > 1.5 && rt('garage') < 1); assert.equal(response(ROOMS.salt, 24000)[0].every((v) => v === 0), true, 'nothing comes back on the salt flats');
  // The level that is left after the first echoes is what Sabine's formula says.
  const [y] = response({ ...ROOMS.garage }, 48000), b = acoustics(ROOMS.garage), low = b.reduce((a, x) => a + x.level, 0) / 6; let e = 0; for (const v of y) e += v * v; assert.ok(e > low * 0.1 && e < low * 1.5, `${e} ${low}`);
});

test('a closed hood takes the edge off the engine, not off the exhaust', () => {
  const places = { exhaustL: [0.4, 0.3, -4], intake: [0, 1, 0], mech: [0, 0.9, 0] }, ear = [1, 1.6, 1.5], open = hear(places, ear), shut = hear(places, ear, 1); assert.ok(shut.intake.gain < open.intake.gain * 0.5 && shut.mech.cut < 3000); assert.deepEqual(shut.exhaustL, open.exhaustL);
});
test('the biggest engines have room in the solver', async () => { // sixteen cylinders with every valve and pipe the settings allow: 186 pipes and 6362 slices, more than it once could hold
  const { Engine } = await import('../src/core/sim.js'), { PARAMS, clean } = await import('../src/core/spec.js'); let seed = 1, pipes = 0; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 700; n++) { const raw = {}; for (const [p, d] of Object.entries(PARAMS)) { const [a, b, c] = p.split('.'); if (c) continue; (raw[a] ||= {})[b] = d.options ? Object.keys(d.options)[Math.floor(rnd() * Object.keys(d.options).length)] : d.flag ? rnd() < 0.5 : d.text ? '' : d.min + rnd() * (d.max - d.min); } const e = new Engine(clean(raw), 48000), last = e.gas.pipes.at(-1); pipes = Math.max(pipes, e.gas.pipes.length); assert.ok(last.at + last.n < 8192 - 8, `${last.at + last.n} slices`); }
  assert.ok(pipes > 160, `${pipes}`);
});
