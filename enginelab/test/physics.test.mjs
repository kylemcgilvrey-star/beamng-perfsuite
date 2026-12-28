import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, PARAMS, clone, clean, layout, displacement, check, get } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { dyno, steady, together, loudest, rawLoop, finishLoops } from '../src/core/render.js';
import { describe } from '../src/core/dsp.js';
import { hear } from '../src/core/hear.js';

const preset = (n) => clone(PRESETS.find((p) => p.name.startsWith(n))), change = (s, o) => { const c = clone(s); for (const [k, v] of Object.entries(o)) { const [a, b] = k.split('.'); c[a][b] = v; } return clean(c); }, order = (s, rpm) => { const r = steady(s, rpm, 1, { seconds: 1 }); return describe(r.ch[0], r.fs, rpm / 120); };

test('firing orders', () => { const o = Object.fromEntries(PRESETS.map((p) => [p.name, layout(p)])); assert.equal(o['Coyote-style V8 5.0'].order.join('-'), '1-8-4-3-6-5-7-2'); assert.equal(o['Grand tourer V12 6.5'].order.join('-'), '1-4-9-8-5-2-11-10-3-6-7-12'); for (const [n, l] of Object.entries(o)) assert.equal(l.even, n !== 'V-twin 1.7', n); assert.match(layout(change(PRESETS[0], { 'block.firing': '1-1-2' })).note, /each of the 8/); });
test('displacement', () => { assert.ok(Math.abs(displacement(PRESETS[0]) * 1000 - 4.95) < 0.02); const s = clone(PRESETS[0]); assert.ok(Math.abs(displacement(change(s, { 'block.stroke': s.block.stroke * 1.1 })) / displacement(s) - 1.1) < 0.002); });
test('every value of every ready-made engine is allowed', () => { for (const s of PRESETS) for (const p of Object.keys(PARAMS)) assert.deepEqual(check(p, get(s, p)), get(s, p), s.name + ' ' + p); assert.equal(clean({ block: { bore: 'x', cylinders: 7 } }).block.cylinders, 8); assert.equal(clean(null).block.bore, 92.2); });
test('power and torque are believable', () => { for (const [n, hp, nm] of [['Coyote', [400, 490], [500, 620]], ['High-rev', [190, 260], [185, 250]], ['Tuner', [520, 760], [560, 820]]]) { const d = dyno(preset(n), { points: 9 }); assert.ok(d.peakPower.hp > hp[0] && d.peakPower.hp < hp[1], `${n} ${d.peakPower.hp} hp`); assert.ok(d.peakTorque.nm > nm[0] && d.peakTorque.nm < nm[1], `${n} ${d.peakTorque.nm} Nm`); } });
const at = (s, rpm) => dyno(s, { points: 2, from: rpm, to: rpm + 100 });
test('tuning does what it does on a real engine', () => {
  const s = preset('Coyote'), base = at(s, 5000), t = (o, rpm) => at(change(s, o), rpm || 5000);
  assert.ok(t({ 'block.stroke': 105 }).torque[0] > base.torque[0] * 1.06, 'more displacement, more torque'); assert.ok(t({ 'ignition.mode': 'map', 'ignition.mid': 5, 'ignition.high': 5 }).torque[0] < base.torque[0] * 0.92, 'late timing loses torque'); assert.ok(t({ 'ignition.trim': -15 }).egt[0] > base.egt[0] + 25, 'late timing heats the exhaust'); assert.ok(t({ 'boost.type': 'turbo', 'boost.psi': 10 }).torque[0] > base.torque[0] * 1.2, 'boost, though so much compression knocks');
  assert.ok(t({ 'exhaust.pipeDia': 32, 'exhaust.muffler': 'stock' }, 6800).torque[0] < at(s, 6800).torque[0] * 0.95, 'a narrow exhaust chokes it'); const k = change(s, { 'fuel.type': 'p95', 'block.compression': 15, 'ignition.knockControl': false }), r = change(k, { 'fuel.type': 'race' }); assert.ok(at(k, 3000).knock[0] > at(r, 3000).knock[0], 'better fuel knocks less');
  // Long primaries help at the bottom, where short ones do nothing yet.
  const long = change(s, { 'exhaust.primaryLength': 1100 }), short = change(s, { 'exhaust.primaryLength': 350 }), gain = (rpm) => at(long, rpm).torque[0] / at(short, rpm).torque[0]; assert.ok(gain(2500) > 1.05 && gain(4500) < 1.02, `${gain(2500)} ${gain(4500)}`);
});
test('the build is in the sound', () => {
  const s = change(preset('Coyote'), { 'exhaust.crossover': 'none' }), c = order(s, 3000), f = order(change(s, { 'block.crank': 'flat' }), 3000); assert.equal(c.orders['x1.5'], 0, 'each bank of a cross-plane V8 fires off the beat: the burble'); assert.equal(f.orders['x2'], 0, 'a bank of a flat-plane one fires evenly'); assert.ok(f.orders['x1.5'] < -10); const h = order(change(s, { 'exhaust.crossover': 'h' }), 3000), x = order(change(s, { 'exhaust.crossover': 'x' }), 3000), even = (d) => d.orders['x4'] - d.orders['x1.5']; assert.ok(even(x) > even(h) && even(h) > even(c), 'an X-pipe evens the banks out more than an H-pipe');
  const loud = (o) => { const r = steady(change(s, o), 3000, 1, { seconds: 0.5 }); let e = 0; for (const v of r.ch[0]) e += v * v; return 10 * Math.log10(e / r.ch[0].length); }; assert.ok(loud({ 'exhaust.muffler': 'none' }) > loud({}) + 3, 'louder without a silencer'); assert.ok(order(change(s, { 'exhaust.muffler': 'none', 'exhaust.cat': 'none' }), 3000).brightness > c.brightness, 'and brighter');
});
const orders = (s, rpm, gas = 1) => { const r = steady(s, rpm, gas, { seconds: 1 }); return describe(together(r), r.fs, rpm / 120).orders; };
test('every crossover sounds different, with both tail pipes in one ear', () => {
  const s = preset('Coyote'), uneven = (x) => { const o = orders(change(s, { 'exhaust.crossover': x }), 3000); return Math.max(o['x0.5'], o['x1.5'], o['x2.5']) - o['x4']; }, [none, h, x, y] = ['none', 'h', 'x', 'y'].map(uneven);
  assert.ok(none > h + 1, `an H-pipe takes some of the burble: ${none} ${h}`); assert.ok(h > x + 6, `an X-pipe takes most of it: ${h} ${x}`); assert.ok(h > y + 6, `${h} ${y}`);
  const near = orders(change(s, { 'exhaust.crossoverAt': 10 }), 3000), far = orders(change(s, { 'exhaust.crossoverAt': 90 }), 3000); assert.ok(Object.keys(near).some((k) => near[k] > -25 && Math.abs(near[k] - far[k]) >= 4), 'where it sits matters');
});
test('a silencer is only heard at the tail pipe', () => {
  const s = preset('Coyote'), e = (x) => { let n = 0; for (const v of x) n += v * v; return 10 * Math.log10(n / x.length); }, run = (m) => steady(change(s, { 'exhaust.muffler': m }), 3000, 0.6, { seconds: 0.6 }), open = run('none'), quiet = run('stock');
  assert.ok(e(open.ch[0]) > e(quiet.ch[0]) + 12, 'the exhaust gets quieter'); assert.ok(Math.abs(e(open.ch[3]) - e(quiet.ch[3])) < 1.5, 'the engine does not'); assert.ok(Math.abs(e(open.ch[2]) - e(quiet.ch[2])) < 3, 'nor the intake'); assert.ok(Math.abs(10 * Math.log10(open.bare / quiet.bare)) < 1.5, 'and the volume stays where it was');
  // In the game as well: the loops of the engine keep their level next to those of the exhaust.
  const ratio = (m) => { const q = change(s, { 'exhaust.muffler': m }), [l] = finishLoops(q, [rawLoop(q, 3000, true)]); return e(l.engine) - e(l.exhaust); }; assert.ok(ratio('stock') > ratio('none') + 10);
  for (const p of PRESETS) { const l = loudest(p); assert.ok(l.heard > 0.5 && l.bare > 0.5 && Number.isFinite(l.heard + l.bare), p.name); }
});
test('each kind of injection does its own thing', () => {
  const s = change(preset('Coyote'), { 'block.compression': 13 }), port = at(s, 4000), run = (o, rpm = 4000) => at(change(s, o), rpm), direct = run({ 'fuel.injection': 'direct' });
  assert.ok(direct.torque[0] > port.torque[0] * 1.02, 'direct injection cools the cylinder and makes more torque'); assert.ok(run({ 'fuel.injectorSize': 150 }, 6500).lambda[0] > 1.1, 'small injectors run out'); assert.ok(run({ 'fuel.injection': 'direct', 'fuel.railPressure': 50 }, 6500).torque[0] < run({ 'fuel.injection': 'direct' }, 6500).torque[0] * 0.97, 'a coarse spray burns worse');
  const mech = (o) => { const r = steady(change(s, o), 900, 0.05, { seconds: 0.6 }); let n = 0; for (const v of r.ch[3]) n += v * v; return n; }; assert.ok(mech({ 'fuel.injection': 'direct' }) > mech({}) * 2, 'and it ticks');
  const d = preset('Turbo diesel'), clatter = (o) => { const r = steady(change(d, o), 1000, 0.2, { seconds: 0.6 }); let n = 0; for (const v of r.ch[3]) n += v * v; return n; }; assert.ok(clatter({ 'fuel.pilot': 0 }) > clatter({ 'fuel.pilot': 3 }) * 1.3, 'pilot shots take the clatter off');
  assert.equal(change(s, { 'fuel.injection': 'shower' }).fuel.injection, 'port', 'no throttles to spray into'); assert.equal(change(s, { 'fuel.injection': 'shower', 'intake.type': 'itb' }).fuel.injection, 'shower');
});
test('the GM 3.1 V6 is the real one', () => {
  const s = PRESETS.find((p) => p.name.includes('LH0')), L = layout(s); assert.equal(L.order.join('-'), '1-2-3-4-5-6'); assert.equal(L.note, ''); assert.ok(L.even && L.right); assert.ok(Math.abs(displacement(s) * 1e6 - 3135) < 4);
  assert.equal(layout(change(s, { 'block.firstBank': 'auto' })).order.join('-'), '1-2-3-4-5-6', 'finds the bank by itself'); assert.match(layout(change(s, { 'block.firstBank': 'left' })).note, /can't run/);
  const d = dyno(s, { points: 11, from: 1200, to: 5700 }), lbft = d.peakTorque.nm * 0.7376; assert.ok(Math.abs(d.peakPower.hp - 140) < 6, `${d.peakPower.hp} hp`); assert.ok(Math.abs(lbft - 185) < 7, `${lbft} lb-ft`); assert.ok(d.peakTorque.rpm > 2700 && d.peakTorque.rpm < 3900, `at ${d.peakTorque.rpm}`); assert.ok(d.peakPower.rpm > 3800 && d.peakPower.rpm < 4900, `at ${d.peakPower.rpm}`);
  const growl = (mm) => orders(change(s, { 'exhaust.bankOffset': mm }), 3000)['x4.5']; assert.ok(growl(600) > growl(0) + 5, // a millisecond late: much for this tone, little for lower ones
    'the longer way from the front bank is its growl');
  const loud = (o) => { let n = 0; for (const v of steady(change(s, o), 1000, 0.3, { seconds: 0.6 }).ch[3]) n += v * v; return n; }; assert.ok(loud({ 'block.clearance': 0.2 }) > loud({}) * 1.5, 'loose pistons slap');
});
test('where one stands decides what one hears', () => {
  const places = { exhaustL: [0.2, 0.45, -4], exhaustR: [-0.2, 0.45, -4], intake: [0, 1.5, 0.5], mech: [0, 1.1, 0], boost: [0.4, 0.9, 0] }, db = (x) => 20 * Math.log10(x), front = hear(places, [1.2, 1.5, 1.6]), tail = hear(places, [0.3, 0.6, -4.5]), near = hear(places, [0.2, 0.5, -4.2]);
  assert.ok(db(tail.exhaustL.gain / front.exhaustL.gain) > 25, 'the exhaust is far louder behind the car'); assert.ok(db(front.mech.gain / tail.mech.gain) > 12 && db(front.intake.gain / tail.intake.gain) > 12, 'intake and valves are heard at the front');
  assert.ok(near.exhaustL.gain > tail.exhaustL.gain * 1.3, 'and it goes on getting louder up close'); assert.ok(front.exhaustL.cut < 2500 && tail.exhaustL.cut > 15000, 'from the front it is muffled');
  const stack = hear({ exhaustL: [0.5, 1.4, 0] }, [1, 1.5, 1]).exhaustL; assert.equal(stack.cut, 20000, 'open stacks have no shadow');
});
test('starts, idles, revs to the limiter and comes back', () => { for (const s of [preset('Coyote'), preset('Rally'), preset('V-twin')]) { const e = new Engine(s, 48000), run = (sec, f) => { for (let i = 0; i < sec * 48000; i++) { const o = e.step(); if (!Number.isFinite(o[0])) throw new Error('NaN'); f?.(); } }; e.ignition = true; e.starter = true; run(0.9); e.starter = false; run(4); assert.ok(Math.abs(e.rpm / s.ecu.idle - 1) < 0.35, `${s.name} idles at ${e.rpm}`); e.pedal = 1; let top = 0; run(2, () => { top = Math.max(top, e.rpm); }); assert.ok(top > s.ecu.redline * 0.96 && top < s.ecu.redline * 1.08, `${s.name} ${top}`); e.pedal = 0; run(3.5); assert.ok(e.rpm < s.ecu.idle * 1.6 && e.rpm > s.ecu.idle * 0.5, `${s.name} back at ${e.rpm}`); } });
test('any build runs without breaking', () => { let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let n = 0; n < 14; n++) { const raw = {}; for (const [p, d] of Object.entries(PARAMS)) { const [a, b, c] = p.split('.'); if (c) continue; (raw[a] ||= {})[b] = d.options ? Object.keys(d.options)[Math.floor(rnd() * Object.keys(d.options).length)] : d.flag ? rnd() < 0.5 : d.text ? '' : d.min + rnd() * (d.max - d.min); } const s = clean(raw), e = new Engine(s, 48000); e.ignition = true; e.mode = 'hold'; e.target = e.rpm = s.ecu.redline * (0.2 + 0.8 * rnd()); e.pedal = rnd(); for (let i = 0; i < 24000; i++) { const o = e.step(); for (const v of o) if (!Number.isFinite(v) || Math.abs(v) > 1e5) throw new Error(`Build ${n} gives ${v}: ${JSON.stringify(s)}`); } } });
