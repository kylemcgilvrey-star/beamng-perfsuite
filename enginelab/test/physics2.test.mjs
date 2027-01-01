// Turbos, starters, idle and the loops for the game. Apart from physics.test.mjs, so both run at the same time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, PARAMS, clean } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { dyno, steady, rawLoop, finishLoops } from '../src/core/render.js';
import { readFileSync } from 'node:fs';
import { describe, readWav } from '../src/core/dsp.js';
import { fitBoost } from '../src/core/fit.js';
import { STARTERS, starterOf, cranking } from '../src/core/starter.js';
import { preset, change, at } from './shared.mjs';

test('turbos and superchargers follow from how they are built', () => {
  const s = preset('Tuner'), psi = (o, rpm, b = s) => at(change(b, o), rpm).boost[0], v8 = change(preset('Coyote'), { 'boost.psi': 10 });
  assert.ok(psi({ 'boost.ar': 0.5 }, 3000) > psi({ 'boost.ar': 1.2 }, 3000) * 1.5, 'a small housing wakes it up sooner'); assert.ok(psi({ 'boost.size': 50 }, 3000) > psi({ 'boost.size': 80 }, 3000) * 1.5, 'and so does a small wheel'); assert.ok(psi({ 'boost.bearing': 'ball' }, 3000) > psi({}, 3000), 'ball bearings lose less'); assert.ok(psi({ 'boost.type': 'twin' }, 1800) > 10, 'a blower fills in before the turbo');
  assert.ok(psi({ 'boost.stages': 'compound', 'boost.size': 52, 'boost.psi': 34 }, 5000) > 30, 'compound turbos reach far');
  for (const type of ['roots', 'screw', 'centrifugal']) { const o = { 'boost.type': type, 'boost.size': 80 }, low = psi(o, 2000, v8), high = psi(o, 7000, v8); assert.ok(high > 8.5 && high < 12, `${type} ${high}`); assert.ok(type === 'centrifugal' ? low < 4 : low > 7, `${type} ${low} at 2000`); assert.ok(at(change(v8, o), 6000).torque[0] > at(v8, 6000).torque[0] * 1.2, type); }
  assert.ok(psi({ 'boost.type': 'roots', 'boost.pulley': 1 }, 5000, v8) < psi({ 'boost.type': 'roots', 'boost.pulley': 3 }, 5000, v8), 'the drive ratio sets the boost');
});
test('a turbo whistles, flutters and blows off', () => {
  const s = preset('Tuner'), whistle = (o) => { const r = steady(change(s, o), 6000, 1, { seconds: 0.6 }); return { ...describe(r.ch[4], r.fs), shaft: r.stats.shaft }; }, a = whistle({}); assert.ok(a.brightness > 3000, `${a.brightness}`); assert.ok(whistle({ 'boost.blades': 4 }).brightness < whistle({ 'boost.blades': 9 }).brightness, 'more blades, a higher tone');
  const lift = (valve) => { const e = new Engine(change(s, { 'boost.valve': valve }), 48000); e.mode = 'hold'; e.target = e.rpm = 5500; e.pedal = e.throttle = 1; e.charger.prime(0.7, 18); for (let i = 0; i < 30000; i++) e.step(); e.mode = 'free'; e.pedal = 0; let back = 0, was = 0, loud = 0; for (let i = 0; i < 24000; i++) { const o = e.step(), m = e.charger.hp.m; if (m < 0 && was >= 0) back++; was = m; loud += o[4] ** 2; } return { back, loud }; };
  const none = lift('none'), bov = lift('bov'), recirc = lift('recirc'); assert.ok(none.back >= 4, `air runs back ${none.back} times`); assert.equal(bov.back, 0); assert.ok(bov.loud > recirc.loud * 4, 'a blow-off valve is far louder than a recirculating one');
  const out = (gate) => { const r = steady(change(s, { 'boost.gate': gate, 'exhaust.muffler': 'stock' }), 6000, 1, { seconds: 0.5 }); let n = 0; for (const v of r.ch[0]) n += v * v; return n; }; assert.ok(out('air') > out('pipe') * 1.5, 'a screamer pipe is loud');
});
test('the game gets loops as loud as its own, with the chop in them', () => {
  const rms = (x) => { let n = 0; for (const v of x) n += v * v; return 10 * Math.log10(n / x.length); };
  for (const n of ['Coyote', 'High-rev', 'Drag']) { const s = preset(n), l = finishLoops(s, [rawLoop(s, s.ecu.idle, false), rawLoop(s, s.ecu.redline * 0.6, false), rawLoop(s, s.ecu.redline * 0.6, true)]); for (const x of l) { assert.ok(rms(x.exhaust) > (x.rpm < 2000 ? -22 : -27), `${n} ${x.rpm} ${rms(x.exhaust)}`); assert.ok(x.exhaust.every((v) => Math.abs(v) <= 1)); } assert.ok(rms(l[2].exhaust) > -15, `${n} ${rms(l[2].exhaust)}`); assert.ok(Math.abs(l[0].rpm / s.ecu.idle - 1) < 0.35); }
  const beat = (chop) => { const s = change(preset('Coyote'), { 'ecu.chop': chop }), l = rawLoop(s, 750, false), x = l.loops.exhaust, w = Math.floor(x.length / l.count), e = Array.from({ length: l.count }, (_, i) => rms(x.subarray(i * w, i * w + w))); return Math.max(...e) - Math.min(...e); }; assert.ok(beat(0.6) > beat(0) + 3, `${beat(0.6)} ${beat(0)}`);
});
test('starts, idles, revs to the limiter and comes back', () => { for (const s of [preset('Coyote'), preset('Rally'), preset('V-twin')]) { const e = new Engine(s, 48000), run = (sec, f) => { for (let i = 0; i < sec * 48000; i++) { const o = e.step(); if (!Number.isFinite(o[0])) throw new Error('NaN'); f?.(); } }; e.ignition = true; e.starter = true; run(0.9); e.starter = false; run(4); let mean = 0; run(2, () => { mean += e.rpm / 96000; }); assert.ok(Math.abs(mean / s.ecu.idle - 1) < 0.25, `${s.name} idles at ${mean}`); e.pedal = 1; let top = 0; run(2, () => { top = Math.max(top, e.rpm); }); assert.ok(top > s.ecu.redline * 0.96 && top < s.ecu.redline * 1.08, `${s.name} ${top}`); e.pedal = 0; run(3); let back = 0; run(1, () => { back += e.rpm / 48000; }); assert.ok(back < s.ecu.idle * 1.3 && back > s.ecu.idle * 0.7, `${s.name} back at ${back}`); /* over a second: a chopping idle jumps by half for a moment */ } });
test('any build runs without breaking', () => { let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let n = 0; n < 14; n++) { const raw = {}; for (const [p, d] of Object.entries(PARAMS)) { const [a, b, c] = p.split('.'); if (c) continue; (raw[a] ||= {})[b] = d.options ? Object.keys(d.options)[Math.floor(rnd() * Object.keys(d.options).length)] : d.flag ? rnd() < 0.5 : d.text ? '' : d.min + rnd() * (d.max - d.min); } const s = clean(raw), e = new Engine(s, 48000); e.ignition = true; e.mode = 'hold'; e.target = e.rpm = s.ecu.redline * (0.2 + 0.8 * rnd()); e.pedal = rnd(); for (let i = 0; i < 24000; i++) { const o = e.step(); for (const v of o) if (!Number.isFinite(v) || Math.abs(v) > 1e5) throw new Error(`Build ${n} gives ${v}: ${JSON.stringify(s)}`); } } });
test('the boost one sets is the boost one gets, or the app finds a turbo for it', async () => {
  const s = change(preset('Rally'), { 'boost.psi': 25, 'boost.size': 60 }); assert.ok(Math.abs(Math.max(...dyno(s, { points: 8 }).boost) - 25) < 2);
  const far = change(s, { 'boost.psi': 45, 'boost.size': 80, 'exhaust.muffler': 'stock' }), r = await fitBoost(far, async (x, points) => dyno(x, { points })); assert.ok(r.enough && r.psi > 40, JSON.stringify(r));
});
test('every engine gets a starter, stretched to its cylinders', () => {
  for (const p of PRESETS) { const id = starterOf(p), S = STARTERS[id]; assert.ok(S, p.name); const { x, fs: rate } = readWav(readFileSync(new URL(`../src/starters/${id}.wav`, import.meta.url))); assert.equal(rate, 44100); assert.ok(Math.abs(x.length - S.to) < 2, id); const c = cranking(p, x, rate, 4); assert.ok(c.x.length / rate > 3.5 && c.from < c.x.length / 2, p.name); let e = 0, top = 0; for (const v of c.x) { e += v * v; top = Math.max(top, Math.abs(v)); } assert.ok(Math.sqrt(e / c.x.length) > (S.every ? 0.05 : 0.1) && top < 1.3, p.name); }
});
test('turned at the speed of its recorded starter, every engine catches', () => {
  for (const p of PRESETS) { const e = new Engine(p, 48000), run = (sec) => { for (let i = 0; i < sec * 48000; i++) e.step(); }; const S = STARTERS[starterOf(p)]; e.recorded = true; e.cranked = Math.max(150, S.rpm); if (S.every) e.kick = S; e.ignition = false; e.starter = true; let mean = 0; for (let k = 0; k < 40; k++) { run(0.02); mean += e.rpm / 40; } assert.ok(mean > 60 && mean < Math.max(450, e.cranked * 1.15), `${p.name} is cranked at ${mean}`); e.ignition = true; for (let k = 0; k < 40 && e.rpm < p.ecu.idle * (S.every ? 1 : 0.75); k++) run(0.05); e.starter = false; run(1.5); assert.ok(e.rpm > p.ecu.idle * 0.5, `${p.name} is at ${e.rpm} afterwards`); }
});
