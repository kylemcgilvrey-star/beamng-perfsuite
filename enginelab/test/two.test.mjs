// Two-strokes: ports instead of valves, a pipe that pumps, a crankcase that breathes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, clone, clean, layout } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { isTwo, pipeFor, powerValve, turnInto, down } from '../src/core/two.js';
import { STARTERS } from '../src/core/starter.js';
import { need, kicks } from '../src/core/cold.js';
import { rawLoop, finishLoops, LOADS, PLACES } from '../src/core/render.js';
import { preset, change, alone } from './shared.mjs';

const bike = clean(preset('Motocross')), power = (s, list) => { const e = new Engine(s, 48000); e.mode = 'hold'; e.pedal = e.throttle = 1; return list.map((rpm) => { e.target = e.rpm = rpm; for (let i = 0; i < 14400; i++) e.step(); let n = 0, T = 0; e.onCycle = (q) => { n++; T += q.torque; }; while (n < 30) e.step(); e.onCycle = null; return T / n * rpm / 7121; }); };

test('it fires every turn, and evenly spread', () => {
  assert.ok(isTwo(bike)); assert.deepEqual(layout(bike).gaps, [360]); for (const [N, gap] of [[2, 180], [3, 120], [4, 90], [6, 60]]) assert.deepEqual([...new Set(layout(change(bike, { 'block.cylinders': N })).gaps)], [gap], N + ' cylinders');
  const e = new Engine(bike, 48000); e.mode = 'hold'; e.target = e.rpm = 6000; e.pedal = e.throttle = 1; let up = 0, peaks = 0, high = false; for (let i = 0; i < 48000; i++) { e.step(); const p = e.cyl[0].p; if (i < 9600) continue; if (p > 40e5 && !high) { high = true; peaks++; } if (p < 5e5) high = false; up++; } assert.ok(Math.abs(peaks / (up / 48000) - 100) < 3, `${peaks} beats in ${up / 48000} s`);
});
test('the motocross engine makes about what a 250 makes, on the pipe', () => {
  const [low, mid, high, top, over] = power(bike, [4000, 6000, 8000, 9000, 10500]); const note = [low, mid, high, top, over].map((x) => x.toFixed(1)).join(' '); assert.ok(top > 43 && top < 54, note); assert.ok(low > 10 && low < 23 && mid > 18 && mid < 33 && high > 32 && high < 46, note); assert.ok(over < top * 0.75, 'past the pipe it gives up: ' + note);
});
test('the pipe is tuned: a longer one moves the power down, and without one there is far less', () => {
  const long = change(bike, { 'chamber.tuned': 7500 }), none = change(bike, { 'exhaust.header': 'open', 'exhaust.muffler': 'none' }), a = power(bike, [7500, 9000]), b = power(long, [7500, 9000]), c = power(none, [9000]); assert.ok(b[0] > a[0] * 1.05 && b[1] < a[1] * 0.85, `${a} / ${b}`); assert.ok(c[0] < a[1] * 0.75, `${c} without a chamber`);
  assert.ok(pipeFor(long)['chamber.diffuserLength'] > pipeFor(bike)['chamber.diffuserLength']); assert.equal(long.chamber.diffuserLength, pipeFor(long)['chamber.diffuserLength']); const own = change(bike, { 'chamber.auto': false, 'chamber.bellyDia': 100 }); assert.equal(own.chamber.bellyDia, 100);
});
test('the power valve helps at low speed and gets out of the way', () => {
  assert.equal(powerValve(bike, 3000), 0); assert.equal(powerValve(bike, 9000), 1); const open = change(bike, { 'two.valve': false }), a = power(bike, [4500, 9000]), b = power(open, [4500, 9000]); assert.ok(a[0] > b[0] * 1.03, `${a} / ${b}`); assert.ok(Math.abs(a[1] - b[1]) < 1.5, `${a} / ${b}`); assert.ok(down(bike, 180 - 193.5 / 2) < down(bike, 180 - 126.5 / 2), 'the exhaust opens first');
});
test('every way in feeds it', () => { for (const how of ['reed', 'port', 'disc']) { const [hp] = power(change(bike, { 'two.induction': how }), [7500]); assert.ok(hp > 15 && hp < 55, `${how}: ${hp}`); } });
test('it starts, idles for a minute and falls back after a blip', () => {
  let low = 1e9, sum = 0, n = 0; const e = alone(bike, 56, (_, x) => { low = Math.min(low, x.rpm); sum += x.rpm; n++; }); assert.ok(low > 200, 'it never stalls: ' + low); assert.ok(sum / n > 1500 && sum / n < 2150, 'mean ' + sum / n);
  e.pedal = 1; for (let i = 0; i < 48000; i++) e.step(); assert.ok(e.rpm > 8500, 'revs to ' + e.rpm); e.pedal = 0; for (let i = 0; i < 48000 * 3; i++) e.step(); assert.ok(e.rpm < 3500 && e.rpm > 800, 'and back to ' + e.rpm);
});
test('two and more cylinders run too', () => { for (const o of [{ 'block.cylinders': 2 }, { 'block.cylinders': 4, 'block.layout': 'V', 'block.bankAngle': 90, 'block.inertia': 0.02 }]) { const e = alone(change(bike, o), 3); assert.ok(e.rpm > 1000 && e.rpm < 3500, JSON.stringify(o) + ' ' + e.rpm); } });
test('any engine can become a two-stroke and go back', () => {
  const four = clone(PRESETS.find((p) => p.name.startsWith('High-rev'))), two = change(four, { 'block.strokes': 'two', ...turnInto(four, 'two') }); assert.ok(isTwo(two)); const e = alone(two, 1); assert.ok(e.rpm > 700, 'it runs: ' + e.rpm);
  const back = change(two, { 'block.strokes': 'four', ...turnInto(two, 'four') }); assert.ok(!isTwo(back) && back.exhaust.header !== 'chamber' && back.intake.type !== 'slide'); const f = alone(back, 1); assert.ok(f.rpm > 500, 'and again: ' + f.rpm); assert.notEqual(clean(four).exhaust.header, 'chamber');
});
test('its loops for the game are whole turns and loud', () => {
  const raw = [2000, 8000].flatMap((rpm) => LOADS.map((load) => rawLoop(bike, rpm, load, 30))); for (const l of finishLoops(bike, raw)) for (const k of PLACES) { const x = l[k], turns = x.length / 44100 * l.rpm / 60; assert.ok(Math.abs(turns - Math.round(turns)) < 0.02, `${l.rpm} ${k}: ${turns} turns`); let e = 0, top = 0; for (const v of x) { e += v * v; top = Math.max(top, Math.abs(v)); } assert.ok(Number.isFinite(e) && top <= 1 && Math.sqrt(e / x.length) > 0.004, `${l.rpm} ${l.load} ${k}`); }
});

test('is kicked, not cranked: it stands still between two kicks and fires on the last one', () => {
  const S = STARTERS.kick, s = change(bike, { 'air.start': 'cold', 'air.temp': 20 }), e = new Engine(s, 48000), n = kicks(s, 20); assert.equal(n, 2); assert.equal(kicks(s, 85), 1); assert.ok(kicks(s, -20) >= 4, 'more in the frost');
  e.recorded = true; e.cranked = S.rpm; e.kick = S; e.ignition = false; e.starter = true; e.step(); let top = 0, still = false, t = 0; const until = need(s, 20);
  for (; t < until; t += 1 / 48000) { e.step(); if (t < S.stroke) top = Math.max(top, e.rpm); if (e.rpm < 1 && t > S.stroke) still = true; } assert.ok(top > 400 && still, `${top} rpm`);
  e.ignition = true; for (let i = 0; i < 48000 * 0.6 && e.rpm < s.ecu.idle; i++) e.step(); e.starter = false; for (let i = 0; i < 48000 * 1.5; i++) e.step(); assert.ok(e.rpm > s.ecu.idle * 0.6, `runs at ${e.rpm}`);
});
test('makes no two turns alike, unless told to', () => {
  const spread = (scatter) => { const e = new Engine(change(bike, { 'two.scatter': scatter }), 48000), T = []; e.mode = 'hold'; e.rpm = e.target = 7000; e.pedal = e.throttle = 1; for (let i = 0; i < 20000; i++) e.step(); e.onCycle = (c) => T.push(c.torque); while (T.length < 40) e.step(); const m = T.reduce((a, b) => a + b) / T.length; return Math.sqrt(T.reduce((a, b) => a + (b - m) ** 2, 0) / T.length) / m; };
  const calm = spread(0), wild = spread(1); assert.ok(wild > 0.04 && wild < 0.35 && calm < wild * 0.7, `${calm} and ${wild}`);
});
