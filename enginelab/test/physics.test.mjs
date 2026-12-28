import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, PARAMS, clone, clean, layout, displacement, check, get } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { dyno, steady, together, loudest, rawLoop, finishLoops } from '../src/core/render.js';
import { readFileSync } from 'node:fs';
import { describe, readWav, fft } from '../src/core/dsp.js';
import { oneCycle, calm, CALM } from '../src/core/loops.js';
import { need, pace, dies, missing, raised } from '../src/core/cold.js';
import { fitBoost } from '../src/core/fit.js';
import { STARTERS, starterOf, cranking } from '../src/core/starter.js';
import { hear } from '../src/core/hear.js';

const preset = (n) => clone(PRESETS.find((p) => p.name.startsWith(n))), change = (s, o) => { const c = clone(s); for (const [k, v] of Object.entries(o)) { const [a, b] = k.split('.'); c[a][b] = v; } return clean(c); }, order = (s, rpm) => { const r = steady(s, rpm, 1, { seconds: 1 }); return describe(r.ch[0], r.fs, rpm / 120); };

test('firing orders', () => { const o = Object.fromEntries(PRESETS.map((p) => [p.name, layout(p)])); assert.equal(o['Coyote-style V8 5.0'].order.join('-'), '1-8-4-3-6-5-7-2'); assert.equal(o['Grand tourer V12 6.5'].order.join('-'), '1-4-9-8-5-2-11-10-3-6-7-12'); for (const [n, l] of Object.entries(o)) assert.equal(l.even, n !== 'V-twin 1.7', n); assert.match(layout(change(PRESETS[0], { 'block.firing': '1-1-2' })).note, /each of the 8/); });
test('displacement', () => { assert.ok(Math.abs(displacement(PRESETS[0]) * 1000 - 4.95) < 0.02); const s = clone(PRESETS[0]); assert.ok(Math.abs(displacement(change(s, { 'block.stroke': s.block.stroke * 1.1 })) / displacement(s) - 1.1) < 0.002); });
test('every value of every ready-made engine is allowed', () => { for (const s of PRESETS) for (const p of Object.keys(PARAMS)) assert.deepEqual(check(p, get(s, p)), get(s, p), s.name + ' ' + p); assert.equal(clean({ block: { bore: 'x', cylinders: 7 } }).block.cylinders, 8); assert.equal(clean(null).block.bore, 92.2); });
test('power and torque are believable', () => { for (const [n, hp, nm] of [['Coyote', [400, 490], [500, 620]], ['High-rev', [190, 260], [185, 250]], ['Tuner', [520, 760], [560, 820]]]) { const d = dyno(preset(n), { points: 9 }); assert.ok(d.peakPower.hp > hp[0] && d.peakPower.hp < hp[1], `${n} ${d.peakPower.hp} hp`); assert.ok(d.peakTorque.nm > nm[0] && d.peakTorque.nm < nm[1], `${n} ${d.peakTorque.nm} Nm`); } });
const at = (s, rpm) => dyno(s, { points: 2, from: rpm, to: rpm + 100 });
test('tuning does what it does on a real engine', () => {
  const s = preset('Coyote'), base = at(s, 5000), t = (o, rpm) => at(change(s, o), rpm || 5000);
  assert.ok(t({ 'block.stroke': 105 }).torque[0] > base.torque[0] * 1.06, 'more displacement, more torque'); assert.ok(t({ 'ignition.mode': 'map', 'ignition.mid': 5, 'ignition.high': 5 }).torque[0] < base.torque[0] * 0.92, 'late timing loses torque'); assert.ok(t({ 'ignition.trim': -15 }).egt[0] > base.egt[0] + 25, 'late timing heats the exhaust'); assert.ok(t({ 'boost.type': 'turbo', 'boost.psi': 10, 'boost.count': 2, 'boost.size': 52 }).torque[0] > base.torque[0] * 1.2, 'boost, though so much compression knocks');
  assert.ok(t({ 'exhaust.pipeDia': 32, 'exhaust.muffler': 'stock' }, 6800).torque[0] < at(s, 6800).torque[0] * 0.95, 'a narrow exhaust chokes it'); const k = change(s, { 'fuel.type': 'p95', 'block.compression': 15, 'ignition.knockControl': false }), r = change(k, { 'fuel.type': 'race' }); assert.ok(at(k, 3000).knock[0] > at(r, 3000).knock[0], 'better fuel knocks less');
  // Long primaries help at the bottom, where short ones do nothing yet.
  const long = change(s, { 'exhaust.primaryLength': 1100 }), short = change(s, { 'exhaust.primaryLength': 350 }), gain = (rpm) => at(long, rpm).torque[0] / at(short, rpm).torque[0]; assert.ok(gain(2500) > 1.05 && gain(4500) < 1.02, `${gain(2500)} ${gain(4500)}`);
});
test('the build is in the sound', () => {
  const s = change(preset('Coyote'), { 'exhaust.crossover': 'none' }), c = order(s, 3000), f = order(change(s, { 'block.crank': 'flat' }), 3000); assert.equal(c.orders['x1.5'], 0, 'each bank of a cross-plane V8 fires off the beat: the burble'); assert.equal(f.orders['x2'], 0, 'a bank of a flat-plane one fires evenly'); assert.ok(f.orders['x1.5'] < -10); const h = order(change(s, { 'exhaust.crossover': 'h' }), 3000), x = order(change(s, { 'exhaust.crossover': 'x' }), 3000), even = (d) => d.orders['x4'] - (d.orders['x0.5'] + d.orders['x1.5'] + d.orders['x2.5']) / 3; assert.ok(even(x) > even(h) && even(h) > even(c), 'an X-pipe evens the banks out more than an H-pipe');
  const loud = (o) => { const r = steady(change(s, o), 3000, 1, { seconds: 0.5 }); let e = 0; for (const v of r.ch[0]) e += v * v; return 10 * Math.log10(e / r.ch[0].length); }; assert.ok(loud({ 'exhaust.muffler': 'none' }) > loud({}) + 3, 'louder without a silencer'); assert.ok(order(change(s, { 'exhaust.muffler': 'none', 'exhaust.cat': 'none' }), 3000).brightness > c.brightness, 'and brighter');
});
const orders = (s, rpm, gas = 1) => { const r = steady(s, rpm, gas, { seconds: 1 }); return describe(together(r), r.fs, rpm / 120).orders; };
test('every crossover sounds different, with both tail pipes in one ear', () => {
  const s = preset('Coyote'), uneven = (x) => { const o = orders(change(s, { 'exhaust.crossover': x }), 3000); return (o['x0.5'] + o['x1.5'] + o['x2.5']) / 3 - o['x4']; }, [none, h, x, y] = ['none', 'h', 'x', 'y'].map(uneven);
  assert.ok(none > h + 1, `an H-pipe takes some of the burble: ${none} ${h}`); assert.ok(h > x + 6, `an X-pipe takes most of it: ${h} ${x}`); assert.ok(h > y + 6, `${h} ${y}`);
  const near = orders(change(s, { 'exhaust.crossoverAt': 10 }), 3000), far = orders(change(s, { 'exhaust.crossoverAt': 90 }), 3000); assert.ok(Object.keys(near).some((k) => near[k] > -25 && Math.abs(near[k] - far[k]) >= 4), 'where it sits matters');
});
test('a silencer is only heard at the tail pipe', () => {
  const s = preset('Coyote'), e = (x) => { let n = 0; for (const v of x) n += v * v; return 10 * Math.log10(n / x.length); }, run = (m) => steady(change(s, { 'exhaust.muffler': m }), 3000, 0.6, { seconds: 0.6 }), open = run('none'), quiet = run('stock');
  assert.ok(e(open.ch[0]) > e(quiet.ch[0]) + 12, 'the exhaust gets quieter'); assert.ok(Math.abs(e(open.ch[3]) - e(quiet.ch[3])) < 1.5, 'the engine does not'); assert.ok(Math.abs(e(open.ch[2]) - e(quiet.ch[2])) < 3, 'nor the intake'); assert.ok(Math.abs(10 * Math.log10(open.bare / quiet.bare)) < 1.5, 'and the volume stays where it was');
  // In the game as well: the loops of the engine keep their level next to those of the exhaust.
  const ratio = (m) => { const q = change(s, { 'exhaust.muffler': m }), [l] = finishLoops(q, [rawLoop(q, 3000, true)]); return e(l.engine) - e(l.exhaust); }; assert.ok(ratio('stock') > ratio('none') + 2);
  for (const p of PRESETS) { const l = loudest(p); assert.ok(l.heard > 0.5 && l.bare > 0.5 && Number.isFinite(l.heard + l.bare), p.name); }
});
test('each kind of injection does its own thing', () => {
  const s = change(preset('Coyote'), { 'block.compression': 13 }), port = at(s, 4000), run = (o, rpm = 4000) => at(change(s, o), rpm), direct = run({ 'fuel.injection': 'direct' });
  assert.ok(direct.torque[0] > port.torque[0] * 1.02, 'direct injection cools the cylinder and makes more torque'); assert.ok(run({ 'fuel.injectorSize': 150 }, 6500).lambda[0] > 1.1, 'small injectors run out'); assert.ok(run({ 'fuel.injection': 'direct', 'fuel.railPressure': 50 }, 6500).torque[0] < run({ 'fuel.injection': 'direct' }, 6500).torque[0] * 0.97, 'a coarse spray burns worse');
  const mech = (o) => { const r = steady(change(s, o), 900, 0.05, { seconds: 0.6 }); let n = 0, l = 0; for (const v of r.ch[3]) { l += 0.25 * (v - l); n += (v - l) ** 2; } return n; }, ticks = mech({ 'fuel.injection': 'direct' }) / mech({}); assert.ok(ticks > 1.3, `and it ticks: ${ticks}`);
  const d = preset('Turbo diesel'), clatter = (o) => { const r = steady(change(d, o), 1000, 0.2, { seconds: 0.6 }); let n = 0; for (const v of r.ch[3]) n += v * v; return n; }; assert.ok(clatter({ 'fuel.pilot': 0 }) > clatter({ 'fuel.pilot': 3 }) * 1.3, 'pilot shots take the clatter off');
  assert.equal(change(s, { 'fuel.injection': 'shower' }).fuel.injection, 'port', 'no throttles to spray into'); assert.equal(change(s, { 'fuel.injection': 'shower', 'intake.type': 'itb' }).fuel.injection, 'shower');
});
test('the GM 3.1 V6 is the real one', () => {
  const s = PRESETS.find((p) => p.name.includes('LH0')), L = layout(s); assert.equal(L.order.join('-'), '1-2-3-4-5-6'); assert.equal(L.note, ''); assert.ok(L.even && L.right); assert.ok(Math.abs(displacement(s) * 1e6 - 3135) < 4);
  assert.equal(layout(change(s, { 'block.firstBank': 'auto' })).order.join('-'), '1-2-3-4-5-6', 'finds the bank by itself'); assert.match(layout(change(s, { 'block.firstBank': 'left' })).note, /can't run/);
  const d = dyno(s, { points: 11, from: 1200, to: 5700 }), lbft = d.peakTorque.nm * 0.7376; assert.ok(Math.abs(d.peakPower.hp - 140) < 6, `${d.peakPower.hp} hp`); assert.ok(Math.abs(lbft - 185) < 7, `${lbft} lb-ft`); assert.ok(d.peakTorque.rpm > 2700 && d.peakTorque.rpm < 4000, `at ${d.peakTorque.rpm}`); assert.ok(d.peakPower.rpm > 3800 && d.peakPower.rpm < 4900, `at ${d.peakPower.rpm}`);
  const growl = (mm) => orders(change(s, { 'exhaust.bankOffset': mm }), 3000)['x4.5']; assert.ok(growl(600) > growl(0) + 5, // a millisecond late: much for this tone, little for lower ones
    'the longer way from the front bank is its growl');
  const loud = (o) => { let n = 0; for (const v of steady(change(s, o), 1000, 0.3, { seconds: 0.6 }).ch[3]) n += v * v; return n; }; assert.ok(loud({ 'block.clearance': 0.2 }) > loud({}) * 1.5, 'loose pistons slap');
});
test('where one stands decides what one hears', () => {
  const places = { exhaustL: [0.2, 0.45, -4], exhaustR: [-0.2, 0.45, -4], intake: [0, 1.5, 0.5], mech: [0, 1.1, 0], boost: [0.4, 0.9, 0] }, db = (x) => 20 * Math.log10(x), front = hear(places, [1.2, 1.5, 1.6]), tail = hear(places, [0.3, 0.6, -4.5]), near = hear(places, [0.2, 0.5, -4.2]);
  assert.ok(db(tail.exhaustL.gain / front.exhaustL.gain) > 18, 'the exhaust is far louder behind the car'); assert.ok(db(front.mech.gain / tail.mech.gain) > 12 && db(front.intake.gain / tail.intake.gain) > 12, 'intake and valves are heard at the front');
  assert.ok(near.exhaustL.gain > tail.exhaustL.gain * 1.3, 'and it goes on getting louder up close'); assert.ok(front.exhaustL.cut < 2500 && tail.exhaustL.cut > 15000, 'from the front it is muffled');
  const stack = hear({ exhaustL: [0.5, 1.4, 0] }, [1, 1.5, 1]).exhaustL; assert.equal(stack.cut, 20000, 'open stacks have no shadow');
});
// Runs an engine by itself: started, then left alone.
const alone = (s, seconds, each) => { const e = new Engine(s, 48000); e.ignition = true; e.starter = true; for (let i = 0; i < 48000; i++) e.step(); e.starter = false; for (let i = 0; i < 48000 * 3; i++) e.step(); for (let i = 0; i < 48000 * seconds; i++) each?.(e.step(), e, i); return e; };
test('nothing pops at idle, and only a chopping idle swings', () => {
  const swing = (s) => { let lo = 1e9, hi = 0; const e = alone(s, 4, (o, e) => { lo = Math.min(lo, e.rpm); hi = Math.max(hi, e.rpm); }); assert.equal(e.bangs || 0, 0, s.name + ' pops at idle'); assert.ok(lo > s.ecu.idle * 0.35 && hi < s.ecu.idle * 2.2, `${s.name} ${lo} ${hi}`); return hi - lo; };
  const calm = swing(change(preset('Coyote'), { 'ecu.chop': 0 })), chop = swing(preset('Coyote')); assert.ok(chop > calm * 2 && chop > 200, `${chop} after ${calm}`); assert.ok(swing(preset('Big block')) > 250, 'a big cam lopes by itself'); assert.ok(swing(preset('GM')) < 150, 'a family car does not');
});
test('nothing clicks in step with the slow control', () => { // moved in steps, the throttle buzzed at 187 Hz and all its multiples
  for (const name of ['Big block', 'High-rev']) { const s = preset(name), by = new Float64Array(256); let last = null; alone(s, 2, (o, e) => { if (last !== null) by[e.w & 255] += (o[2] - last) ** 2; last = o[2]; }); const mid = [...by].sort((a, b) => a - b)[128]; assert.ok(Math.max(...by) < mid * 1.6, `${name} ${Math.max(...by) / mid}`); }
});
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
test('starts, idles, revs to the limiter and comes back', () => { for (const s of [preset('Coyote'), preset('Rally'), preset('V-twin')]) { const e = new Engine(s, 48000), run = (sec, f) => { for (let i = 0; i < sec * 48000; i++) { const o = e.step(); if (!Number.isFinite(o[0])) throw new Error('NaN'); f?.(); } }; e.ignition = true; e.starter = true; run(0.9); e.starter = false; run(4); let mean = 0; run(2, () => { mean += e.rpm / 96000; }); assert.ok(Math.abs(mean / s.ecu.idle - 1) < 0.25, `${s.name} idles at ${mean}`); e.pedal = 1; let top = 0; run(2, () => { top = Math.max(top, e.rpm); }); assert.ok(top > s.ecu.redline * 0.96 && top < s.ecu.redline * 1.08, `${s.name} ${top}`); e.pedal = 0; run(3.5); assert.ok(e.rpm < s.ecu.idle * 1.6 && e.rpm > s.ecu.idle * 0.5, `${s.name} back at ${e.rpm}`); } });
test('any build runs without breaking', () => { let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647; for (let n = 0; n < 14; n++) { const raw = {}; for (const [p, d] of Object.entries(PARAMS)) { const [a, b, c] = p.split('.'); if (c) continue; (raw[a] ||= {})[b] = d.options ? Object.keys(d.options)[Math.floor(rnd() * Object.keys(d.options).length)] : d.flag ? rnd() < 0.5 : d.text ? '' : d.min + rnd() * (d.max - d.min); } const s = clean(raw), e = new Engine(s, 48000); e.ignition = true; e.mode = 'hold'; e.target = e.rpm = s.ecu.redline * (0.2 + 0.8 * rnd()); e.pedal = rnd(); for (let i = 0; i < 24000; i++) { const o = e.step(); for (const v of o) if (!Number.isFinite(v) || Math.abs(v) > 1e5) throw new Error(`Build ${n} gives ${v}: ${JSON.stringify(s)}`); } } });
test('the boost one sets is the boost one gets, or the app finds a turbo for it', async () => {
  const s = change(preset('Rally'), { 'boost.psi': 25, 'boost.size': 60 }); assert.ok(Math.abs(Math.max(...dyno(s, { points: 8 }).boost) - 25) < 2);
  const far = change(s, { 'boost.psi': 45, 'boost.size': 80, 'exhaust.muffler': 'stock' }), r = await fitBoost(far, async (x, points) => dyno(x, { points })); assert.ok(r.enough && r.psi > 40, JSON.stringify(r));
});
test('every engine gets a starter, stretched to its cylinders', () => {
  for (const p of PRESETS) { const id = starterOf(p), S = STARTERS[id]; assert.ok(S, p.name); const { x, fs: rate } = readWav(readFileSync(new URL(`../src/starters/${id}.wav`, import.meta.url))); assert.equal(rate, 44100); assert.ok(Math.abs(x.length - S.to) < 2, id); const c = cranking(p, x, rate, 4); assert.ok(c.x.length / rate > 3.5 && c.from < c.x.length / 2, p.name); let e = 0, top = 0; for (const v of c.x) { e += v * v; top = Math.max(top, Math.abs(v)); } assert.ok(Math.sqrt(e / c.x.length) > 0.1 && top < 1.3, p.name); }
});
test('turned at the speed of its recorded starter, every engine catches', () => {
  for (const p of PRESETS) { const e = new Engine(p, 48000), run = (sec) => { for (let i = 0; i < sec * 48000; i++) e.step(); }; e.recorded = true; e.cranked = Math.max(150, STARTERS[starterOf(p)].rpm); e.ignition = false; e.starter = true; let mean = 0; for (let k = 0; k < 40; k++) { run(0.02); mean += e.rpm / 40; } assert.ok(mean > 60 && mean < 450, `${p.name} is cranked at ${mean}`); e.ignition = true; for (let k = 0; k < 40 && e.rpm < p.ecu.idle * 0.75; k++) run(0.05); e.starter = false; run(1.5); assert.ok(e.rpm > p.ecu.idle * 0.5, `${p.name} is at ${e.rpm} afterwards`); }
});
test('no buzz at idle: no part cracks harder than recordings of real engines do', () => {
  const boxer = change(preset('Rally'), { 'ecu.idle': 610, 'ecu.chop': 0.44, 'exhaust.muffler': 'none', 'exhaust.cat': 'none', 'intake.type': 'itb' });
  for (const s of [boxer, preset('Flat-plane'), preset('V-twin'), preset('Drag')]) {
    const e = new Engine(s, 48000), at = [0, 3].map((ch) => ({ ch, a: 0, b: 0, all: 0, top: 0 })), k = 1 - Math.exp(-2 * Math.PI * 2500 / 48000); e.ignition = true; e.starter = true; let whole = 0; for (let i = 0; i < 57600; i++) e.step(); e.starter = false; for (let i = 0; i < 144000; i++) e.step();
    for (let i = 0; i < 144000; i++) { const o = e.step(); whole += o[0] * o[0]; for (const q of at) { const x = o[q.ch]; q.a += k * (x - q.a); const h = x - q.a; q.b += k * (h - q.b); if (i > 2000) q.top = Math.max(q.top, Math.abs(h - q.b)); } }
    const loud = Math.sqrt(whole / 144000); assert.ok(at[0].top < loud * 1.1, `${s.name}: exhaust ${at[0].top / loud}`); assert.ok(at[1].top < 0.3, `${s.name}: metal ${at[1].top}`);
  }
});
test('a turbo at its top speed is held there without pulsing', () => {
  const s = change(preset('Flat-plane'), { 'boost.type': 'turbo', 'boost.psi': 32, 'boost.size': 62, 'boost.gate': 'air', 'exhaust.muffler': 'none', 'exhaust.pipeDia': 100, 'exhaust.collectorDia': 80, 'exhaust.headerWrap': 'wrap', 'exhaust.bends': 0 }), e = new Engine(s, 48000); e.ignition = true; e.mode = 'hold'; e.pedal = 1; e.rpm = e.target = 6500;
  for (let i = 0; i < 96000; i++) e.step(); const l = []; for (let k = 0; k < 100; k++) { let n = 0; for (let i = 0; i < 480; i++) { const o = e.step(); n += (o[0] + o[4]) ** 2; } l.push(10 * Math.log10(n / 480)); }
  assert.ok(e.charger.hp.w > e.charger.hp.top * 0.94); assert.ok(Math.max(...l) - Math.min(...l) < 9, `swings by ${Math.max(...l) - Math.min(...l)} dB`);
});
test('a chopping idle never dies', () => {
  for (const luck of [13, 7932, 15851]) { const e = new Engine(preset('Coyote'), 48000); e.luck = (e.luck ^ luck) >>> 0; e.ignition = true; e.starter = true; for (let i = 0; i < 52800; i++) e.step(); e.starter = false; for (let i = 0; i < 480000; i++) e.step(); assert.ok(e.rpm > 200, `luck ${luck}: ${e.rpm}`); }
});
test('the Ford Voodoo is the real one', () => {
  const s = preset('Ford 5.2'), L = layout(s), ford = (n) => (n % 2 ? (n + 1) / 2 : n / 2 + 4); assert.equal(L.order.map(ford).join('-'), '1-5-4-8-3-7-2-6'); assert.ok(L.even && !L.refused); assert.deepEqual([0, 2, 4, 6].map((i) => L.cyl[i].pin), [0, 180, 0, 180]); assert.ok(Math.abs(displacement(s) * 1e6 - 5163) < 1);
  const d = dyno(s, { points: 12, from: 4750, to: 7500 }); assert.ok(Math.abs(d.torque[0] * 0.7376 - 429) < 10, `${d.torque[0] * 0.7376} lb-ft`); assert.ok(Math.abs(d.power.at(-1) * 1.341 - 526) < 12, `${d.power.at(-1) * 1.341} hp`);
});
const heldAt = (s, rpm, gas, sec = 1.2) => { const e = new Engine(s, 48000); e.mode = 'hold'; e.target = e.rpm = rpm; e.pedal = e.throttle = gas; for (let i = 0; i < sec * 48000; i++) e.step(); return e; };
test('the exhaust pushes back: narrow, long, bent or choked pipes cost pressure and power', () => {
  const s = preset('Coyote'), run = (o) => { const d = dyno(change(s, o), { points: 2, from: 6000, to: 6500 }); return { back: d.back[1], hp: d.power[1] }; }, wide = run({}), narrow = run({ 'exhaust.pipeDia': 42 }), crushed = run({ 'exhaust.bends': 12, 'exhaust.bend': 'crush', 'exhaust.pipeDia': 50 }), smooth = run({ 'exhaust.bends': 0, 'exhaust.pipeDia': 50 });
  assert.ok(narrow.back > wide.back + 15 && narrow.hp < wide.hp * 0.95, JSON.stringify([wide, narrow])); assert.ok(crushed.back > smooth.back && crushed.hp < smooth.hp, JSON.stringify([crushed, smooth]));
});
test('pipes lose heat on the way out, and what they are made of matters', () => {
  const s = preset('Coyote'), first = (e) => e.order[0], e = heldAt(s, 4000, 1), idle = heldAt(s, 900, 0.02); assert.ok(e.stats.tail < e.stats.egt - 100, 'colder at the tip'); assert.ok(idle.stats.tail < e.stats.tail - 150, 'an idling engine has a cold exhaust');
  const wrapped = heldAt(change(s, { 'exhaust.headerWrap': 'wrap' }), 4000, 1); assert.ok(first(wrapped).wallT > first(e).wallT + 40 && wrapped.stats.tail > e.stats.tail, 'wrap keeps the heat in');
  const skin = (o) => { const x = steady(change(s, o), 4000, 1, { seconds: 0.5 }).ch[5]; let n = 0; for (const v of x) n += v * v; return 10 * Math.log10(n / x.length); }, thin = skin({ 'exhaust.wall': 0.8, 'exhaust.shell': 0.8 }), thick = skin({ 'exhaust.wall': 4, 'exhaust.shell': 4, 'exhaust.headerWall': 6 }), ti = skin({ 'exhaust.metal': 'titanium' }), steel = skin({}); assert.ok(thin > thick + 6, `${thin} ${thick}`); assert.ok(ti > steel + 1, `${ti} ${steel}`);
});
test('the weather, the height and a cold engine', () => {
  const s = preset('Coyote'), nm = (o) => dyno(change(s, o), { points: 2, from: 4000, to: 4500 }).torque[1], sea = nm({}); assert.ok(nm({ 'air.altitude': 3000 }) < sea * 0.78); assert.ok(nm({ 'air.temp': 45 }) < sea * 0.98 && nm({ 'air.temp': -10 }) > sea * 1.02);
  const go = (start) => { const e = new Engine(change(s, { 'air.start': start, 'air.temp': 5 }), 48000); e.ignition = true; e.starter = true; for (let i = 0; i < 48000 * 6; i++) { if (i > 43000) e.starter = false; e.step(); } return e; }, cold = go('cold'), warm = go('warm');
  assert.ok(cold.rpm > warm.rpm * 1.15, `a cold engine idles faster: ${cold.rpm} ${warm.rpm}`); assert.ok(cold.coolant < 330 && cold.coolant > 278.5, `${cold.coolant}`); assert.ok(cold.frictionTorque() / cold.rpm ** 0.1 > warm.frictionTorque() / warm.rpm ** 0.1 * 1.3, 'thick oil');
});

test('no engine hisses like a radio between stations', () => {
  // What is left above 1500 Hz without its strongest tones is noise. Against the whole sound at full throttle, weighted like an ear.
  const A = (f) => { const q = f * f; return (12194 ** 2 * q * q / ((q + 20.6 ** 2) * Math.sqrt((q + 107.7 ** 2) * (q + 737.9 ** 2)) * (q + 12194 ** 2))) ** 2; };
  for (const p of PRESETS) { const rpm = Math.round(p.ecu.redline * 0.6), x = finishLoops(p, [rawLoop(p, rpm, 1)])[0].exhaust, N = 65536, re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[i] = x[Math.floor(i * x.length / N)]; fft(re, im);
    let all = 0; const high = []; for (let k = 1; k < N / 2; k++) { const f = k * 44100 / x.length; if (f > 16000) break; const e = (re[k] ** 2 + im[k] ** 2) * A(f); all += e; if (f > 1500) high.push(e); }
    const noise = 10 * Math.log10(high.sort((a, b) => a - b).slice(0, Math.floor(high.length * 0.97)).reduce((a, b) => a + b, 0) / all); assert.ok(noise < -10, `${p.name}: ${noise.toFixed(1)} dB`); }
});
test('cold starts: longer, slower, rougher, faster idle, and as they are set', () => {
  const s = preset('Coyote'), big = preset('Big block'), oil = PRESETS.find((p) => p.fuel.type === 'diesel'); for (const p of [s, big, oil]) assert.ok(need(p, -20) > need(p, 0) && need(p, 0) > need(p, 20) && need(p, 20) >= need(p, 80), p.name);
  assert.ok(need(big, -20) > need(s, -20) * 1.5 && need(change(s, { 'cold.hard': 0 }), -20) === need(s, 20) && need(change(s, { 'cold.hard': 2 }), -20) > need(s, -20) * 1.5 && need(change(s, { 'cold.choke': 0 }), -20) > need(s, -20) && need(change(s, { 'fuel.type': 'e85' }), -20) > need(s, -20));
  assert.ok(pace(s, -20) < 0.6 && pace(change(s, { 'block.oil': 'race' }), -20) < pace(s, -20) && pace(change(s, { 'cold.starter': 150 }), -20) > pace(s, -20) && dies(change(s, { 'cold.stall': 100 }), -20) > 0.9 && dies(s, 70) === 0 && missing(s, 90, 0) === 0 && missing(s, -20, 1) > missing(s, -20, 60) && raised(s, 20) === 0.5 && raised(s, -20) > 0.6 && raised(s, 75) === 0);
  const start = (o, T) => { const x = change(s, { 'air.start': 'cold', 'air.temp': T, 'air.warmup': 1, 'ecu.chop': 0, ...o }), e = new Engine(x, 24000), dry = need(x, T); e.cranked = 150; e.ignition = false; e.starter = true; let turns = 0, sum = 0, n = 0, wild = 0, t = 0; for (; t < (dry + 4) * 24000; t++) { if (t > dry * 24000) e.ignition = true; else turns = Math.max(turns, e.rpm); if (e.ignition && e.rpm > x.ecu.idle * 0.75) break; e.step(); } e.starter = false; for (let i = 0; i < 24000 * 11; i++) { e.step(); if (i > 24000 * 7) { sum += e.rpm; n++; wild += e.rpm ** 2; } } const mean = sum / n; return { turns, idle: mean, wild: Math.sqrt(wild / n - mean * mean) }; };
  const winter = start({}, -25), smooth = start({ 'cold.rough': 0 }, -25), low = start({ 'cold.idle': 0, 'cold.rough': 0 }, -25), mild = start({}, 25); assert.ok(winter.idle > 800 && winter.turns < mild.turns * 0.75 && smooth.idle > low.idle * 1.2 && winter.wild > smooth.wild * 1.5, JSON.stringify({ winter, smooth, low, mild }));
});

test('loops for the game: no static at light gas, and neighbours that fade into each other run in step', () => {
  const s = preset('Supercar V10'), full = 460, raw = [[3410, 0.4], [3410, 1], [3770, 1]].map(([rpm, load]) => rawLoop(s, rpm, load, full)), made = finishLoops(s, raw), of = (rpm, load) => made.find((l) => l.rpm === rpm && l.load === load);
  // Everything above 1.5 kHz, at light gas, in all places together, against the whole.
  const bands = (x) => { const d = describe(x, 44100), e = (l) => l.reduce((a, b) => a + 10 ** (d.bands[b + ' Hz'] / 10), 0) * d.rms ** 2; return [e([2000, 4000, 8000, 16000]), d.rms ** 2]; }, l = of(3410, 0.4); let high = 0, all = 0; for (const k of ['exhaust', 'intake', 'engine', 'pipe']) { const [h, a] = bands(l[k]); high += h; all += a; }
  assert.ok(10 * Math.log10(high / all) < -13, `static ${10 * Math.log10(high / all)}`);
  const a = oneCycle(of(3410, 1).exhaust, of(3410, 1).count), b = oneCycle(of(3770, 1).exhaust, of(3770, 1).count); let both = 0, each = 0; for (let k = 1; k < 1024; k++) { const f = k * 3770 / 120; if (f < 250 || f > 800) continue; both += (a.re[k] + b.re[k]) ** 2 + (a.im[k] + b.im[k]) ** 2; each += a.re[k] ** 2 + a.im[k] ** 2 + b.re[k] ** 2 + b.im[k] ** 2; }
  assert.ok(10 * Math.log10(both / each) > 1, `in step ${10 * Math.log10(both / each)}`);
  // Hiss goes, tones stay.
  const n = 44100, x = Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin(2 * Math.PI * 3000 * i / n) + 0.3 * (Math.random() - 0.5)), y = calm(x, 30, 44100, CALM.other); let tone = 0, rest = 0; for (let i = 0; i < n; i++) tone += y[i] * Math.sin(2 * Math.PI * 3000 * i / n) * 2 / n; for (let i = 0; i < n; i++) rest += (y[i] - tone * Math.sin(2 * Math.PI * 3000 * i / n)) ** 2 / n;
  assert.ok(Math.abs(tone - 0.3) < 0.02 && Math.sqrt(rest) < 0.03, `${tone} ${Math.sqrt(rest)}`);
});
