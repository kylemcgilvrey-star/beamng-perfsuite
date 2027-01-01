// Noise, heat, weather and real engines. Apart from physics.test.mjs, so both run at the same time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, layout, displacement } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { dyno, steady, together, rawLoop, finishLoops } from '../src/core/render.js';
import { describe, fft } from '../src/core/dsp.js';
import { oneCycle, calm, CALM } from '../src/core/loops.js';
import { need, pace, dies, missing, raised } from '../src/core/cold.js';
import { preset, change, at, heldAt } from './shared.mjs';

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
test('the Chevrolet LS3 is the real one, and the valves of the NPP exhaust open it up', () => {
  const s = preset('Chevrolet LS3 6.2 (2008'), n = preset('Chevrolet LS3 6.2 NPP'), L = layout(s); assert.equal(L.order.join('-'), '1-8-7-2-6-5-4-3'); assert.ok(L.even && !L.refused); assert.ok(Math.abs(displacement(s) * 1e6 - 6162) < 2);
  const d = dyno(s, { points: 2, from: 4600, to: 5900 }); assert.ok(Math.abs(d.torque[0] * 0.7376 - 424) < 8, `${d.torque[0] * 0.7376} lb-ft`); assert.ok(Math.abs(d.power[1] * 1.341 - 430) < 8, `${d.power[1] * 1.341} hp`);
  const open = dyno(n, { points: 2, from: 5800, to: 5900 }); assert.ok(open.power[1] > d.power[1] + 1 && Math.abs(open.power[1] * 1.341 - 436) < 8, `${open.power[1] * 1.341} hp`);
  // How loud it is to the ear, which hardly hears the bass: the steps from one sample to the next.
  const loud = (x) => { let e = 0; const c = steady(x, 3000, 1, { seconds: 0.5 }).ch[0]; for (let i = 1; i < c.length; i++) e += (c[i] - c[i - 1]) ** 2; return 10 * Math.log10(e / c.length); }, shut = loud(change(n, { 'exhaust.flap': 0 })); assert.ok(loud(n) > shut + 4, `${loud(n)} ${shut}`);
});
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

test('loops for the game: no static off the gas, and neighbours that fade into each other run in step', () => {
  const s = preset('Supercar V10'), full = 460, raw = [[3410, 0], [3410, 1], [3770, 1]].map(([rpm, load]) => rawLoop(s, rpm, load, full)), made = finishLoops(s, raw), of = (rpm, load) => made.find((l) => l.rpm === rpm && l.load === load);
  // Everything above 1.5 kHz, off the gas, in both places together, against the whole.
  const bands = (x) => { const d = describe(x, 44100), e = (l) => l.reduce((a, b) => a + 10 ** (d.bands[b + ' Hz'] / 10), 0) * d.rms ** 2; return [e([2000, 4000, 8000, 16000]), d.rms ** 2]; }, l = of(3410, 0); let high = 0, all = 0; for (const k of ['exhaust', 'engine']) { const [h, a] = bands(l[k]); high += h; all += a; }
  assert.ok(10 * Math.log10(high / all) < -13, `static ${10 * Math.log10(high / all)}`);
  const a = oneCycle(of(3410, 1).exhaust, of(3410, 1).count), b = oneCycle(of(3770, 1).exhaust, of(3770, 1).count); let both = 0, each = 0; for (let k = 1; k < 1024; k++) { const f = k * 3770 / 120; if (f < 250 || f > 800) continue; both += (a.re[k] + b.re[k]) ** 2 + (a.im[k] + b.im[k]) ** 2; each += a.re[k] ** 2 + a.im[k] ** 2 + b.re[k] ** 2 + b.im[k] ** 2; }
  assert.ok(10 * Math.log10(both / each) > 1, `in step ${10 * Math.log10(both / each)}`);
  // Hiss goes, tones stay.
  const n = 44100, x = Float32Array.from({ length: n }, (_, i) => 0.3 * Math.sin(2 * Math.PI * 3000 * i / n) + 0.3 * (Math.random() - 0.5)), y = calm(x, 30, 44100, CALM.other); let tone = 0, rest = 0; for (let i = 0; i < n; i++) tone += y[i] * Math.sin(2 * Math.PI * 3000 * i / n) * 2 / n; for (let i = 0; i < n; i++) rest += (y[i] - tone * Math.sin(2 * Math.PI * 3000 * i / n)) ** 2 / n;
  assert.ok(Math.abs(tone - 0.3) < 0.02 && Math.sqrt(rest) < 0.03, `${tone} ${Math.sqrt(rest)}`);
});
