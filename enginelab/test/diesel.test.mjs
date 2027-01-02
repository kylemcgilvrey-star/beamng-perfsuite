import test from 'node:test'; import assert from 'node:assert/strict';
import { PRESETS, clone, layout } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { DIESELS } from '../src/core/diesels.js';
import { dyno, steady, rawLoop, finishLoops, brakes, BRAKE } from '../src/core/render.js';
import { spectrum } from '../src/core/dsp.js';

const named = (n) => clone(PRESETS.find((p) => p.name.includes(n)));
const share = (x, fs, from, to) => { const s = spectrum(x), hz = fs / 8192; let a = 0, all = 0; for (let i = 3; i < s.length; i++) { all += s[i]; if (i * hz >= from && i * hz < to) a += s[i]; } return 10 * Math.log10(a / all); };
// The makers' figures: hp, Nm, and the speeds between which they are measured.
const REAL = { 'Cummins 5.9': [215, 597], 'Cummins 6.7': [400, 1356], 'Stroke 7.3': [275, 705], Duramax: [360, 881], '1.9 TDI': [130, 310], OM606: [174, 330], 3406: [550, 2508], ISX15: [600, 2779], 'Series 60': [515, 2237], D13K: [500, 2500], Scania: [730, 3500], 'Turbo diesel six': [228, 500] };
test('real diesels make the power and torque their makers give', () => {
  assert.equal(Object.keys(REAL).length, DIESELS.length + 1);
  for (const [n, [hp, nm]] of Object.entries(REAL)) { const s = named(n), red = s.ecu.redline, d = dyno(s, { points: 7, from: Math.max(1000, red * 0.45), to: red * 0.97 }); assert.ok(Math.abs(d.peakPower.hp / hp - 1) < 0.05, `${n}: ${d.peakPower.hp.toFixed(0)} hp`); assert.ok(Math.abs(d.peakTorque.nm / nm - 1) < 0.07, `${n}: ${d.peakTorque.nm.toFixed(0)} Nm`); assert.equal(layout(s).note, '', n); }
});
test('a diesel knocks: its block sounds between 800 Hz and 4 kHz, as in recordings', () => {
  for (const n of ['Cummins 5.9', 'Duramax', 'Series 60', 'Turbo diesel six']) { const s = named(n), a = steady(s, s.ecu.idle, 0.06, { seconds: 1.5 }), x = a.ch[3], got = share(x, a.fs, 800, 4000); assert.ok(got > -6, `${n} ${got.toFixed(1)} dB`); }
});
test('pilot shots and a warm engine take the edge off the knock', () => {
  const rise = (o) => { const s = named('Duramax'); s.fuel.pilot = o.pilot ?? 1; const e = new Engine(s, 48000); e.mode = 'hold'; e.target = e.rpm = 800; e.pedal = e.throttle = 0.15; for (let i = 0; i < 60000; i++) { if (o.cold !== undefined) e.cold = o.cold; e.step(); } let most = 0, last = 0; const list = []; for (let i = 0; i < 72000; i++) { if (o.cold !== undefined) e.cold = o.cold; e.step(); const c = e.cyl[0], ph = c.phi; if (ph > 700 || ph < 40) most = Math.max(most, last ? c.p - last : 0); else if (most) { list.push(most); most = 0; } last = ph > 690 || ph < 60 ? c.p : 0; } return list.reduce((a, b) => a + b) / list.length; };
  const warm = rise({}), none = rise({ pilot: 0 }); assert.ok(none > warm * 1.25, `without pilot ${none.toFixed(0)}, with ${warm.toFixed(0)}`);
});
test('the governor holds a diesel at its top speed, and it idles where it should', () => {
  for (const n of ['3406', 'TDI', 'Scania']) { const s = named(n), e = new Engine(s, 48000); s.ecu.jake = false; e.ignition = true; e.starter = true; const run = (t, pedal) => { let a = 0, m = 0, k = 0; for (let i = 0; i < t * 48000; i++) { e.pedal = pedal; if (e.rpm > s.ecu.idle * 0.7) e.starter = false; e.step(); if (i > t * 24000) { a += e.rpm; k++; } m = Math.max(m, e.rpm); } return [a / k, m]; }; run(2, 0); const [idle] = run(2, 0); assert.ok(Math.abs(idle / s.ecu.idle - 1) < 0.1, `${n} idles at ${idle.toFixed(0)}`); const [top, most] = run(4, 1); assert.ok(top > s.ecu.redline * 0.93 && most < s.ecu.redline * 1.06, `${n}: ${top.toFixed(0)}, at most ${most.toFixed(0)}`); }
});
test('an engine brake brakes hard and barks, and the game gets loops of it', () => {
  const s = named('3406'), list = brakes(s); assert.ok(list.length > 5 && list[0] > s.ecu.idle * 1.5); assert.equal(brakes(named('Duramax')).length, 0);
  const raw = [[1500, 0], [1500, 1], [1500, BRAKE]].map(([rpm, load]) => rawLoop(s, rpm, load, 2300)), loud = (x) => 10 * Math.log10(x.reduce((a, v) => a + v * v, 0) / x.length);
  assert.ok(raw[2].nm < -700, `${raw[2].nm.toFixed(0)} Nm`); assert.ok(loud(raw[2].loops.exhaust) > loud(raw[0].loops.exhaust) + 6);
  const made = finishLoops(s, raw), b = made.find((l) => l.load === BRAKE); assert.equal(made.length, 3); assert.ok(b.exhaust.every((v) => Math.abs(v) <= 1) && loud(b.exhaust) > -30);
});
