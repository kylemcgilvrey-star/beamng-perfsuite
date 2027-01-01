// The sounds of turbos and superchargers, against what real recordings show (docs/STATUS.md, 1.14.0).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, clone, clean, set } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { Wheel, Whistle } from '../src/core/boost.js';
import { liftOff } from '../src/core/render.js';

const change = (name, more = {}) => { const s = clone(PRESETS.find((p) => p.name.includes(name))); for (const [k, v] of Object.entries(more)) set(s, k, v); return clean(s); };
// Strength (dB) of one tone, over a window that keeps its neighbours out.
function tone(x, hz, fs) { let re = 0, im = 0, sum = 0; for (let i = 0; i < x.length; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / x.length), a = 2 * Math.PI * hz * i / fs; re += w * x[i] * Math.cos(a); im += w * x[i] * Math.sin(a); sum += w; } return 20 * Math.log10(Math.hypot(re, im) / sum + 1e-12); }
const near = (x, hz, fs) => Math.max(...[-6, -4, -2, 0, 2, 4, 6].map((d) => tone(x, hz + d, fs)));
const db = (x) => 10 * Math.log10(x.reduce((a, v) => a + v * v, 0) / x.length + 1e-12);

test('Under boost a turbo whistles one clear note, and the octave takes over when it runs down', () => {
  const fs = 48000, play = (flow) => { const w = new Wheel(60, 1), v = new Whistle(fs, 7, 1), y = new Float32Array(fs / 4); w.w = 2 * Math.PI * 1000; w.x = flow; let seed = 9; const r = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1; for (let i = 0; i < fs / 2; i++) v.run(w, r(), 1, 1 / fs); for (let i = 0; i < y.length; i++) y[i] = v.run(w, r(), 1, 1 / fs); return y; };
  const on = play(0.8), off = play(0.1), blade = near(on, 7000, fs); for (const k of [1, 2, 3, 6, 8, 9]) assert.ok(blade - near(on, 1000 * k, fs) > 15, `${k} times the shaft: ${(blade - near(on, 1000 * k, fs)).toFixed(1)} dB below`);
  assert.ok(near(on, 14000, fs) < blade - 8); assert.ok(near(off, 14000, fs) > near(off, 7000, fs) - 3, 'the octave leads off the gas');
});

test('Full boost holds still, and the turbo is heard running down after the gas is shut', () => {
  for (const [name, more] of [['Rally', {}], ['Rally', { 'boost.stages': 'compound', 'boost.psi': 30 }], ['Rally', { 'boost.size': 40 }]]) {
    const fs = 48000, s = change(name, more), e = new Engine(s, fs), a = []; e.mode = 'hold'; e.target = e.rpm = s.ecu.redline * 0.75; e.pedal = e.throttle = 1; e.charger.prime(0.7, s.boost.psi * 0.9);
    for (let i = 0; i < fs * 3; i++) { e.step(); if (i > fs * 1.8 && i % 480 === 0) a.push(e.charger.hp.w); } const m = a.reduce((p, q) => p + q) / a.length, sway = Math.sqrt(a.reduce((p, q) => p + (q - m) ** 2, 0) / a.length) / m; assert.ok(sway < 0.012, `${name}: ${(sway * 100).toFixed(2)}%`);
    if (Object.keys(more).length) continue; const full = e.charger.hp.w; e.pedal = 0; for (let i = 0; i < fs * 2; i++) { e.target *= 0.99999; e.step(); } const left = e.charger.hp.w / full; assert.ok(left > 0.15 && left < 0.9, `two seconds later it turns at ${Math.round(left * 100)}%`);
  }
});

test('The blow-off valve rushes and fades, and without one the turbo flutters, once per lift in the game', () => {
  const fs = 44100, by = (valve) => liftOff(change('Rally', { 'boost.valve': valve }), 0.04, fs), part = (x, a, b) => db(x.subarray(a * fs, b * fs));
  const open = by('open'), none = by('none'); for (const l of [open, none]) { assert.ok(l.loud > 0.3 && l.sound.every((v) => Math.abs(v) <= 0.97)); assert.ok(l.sound.length > fs * 60 && l.sound.subarray(fs * 2.4).every((v) => v === 0), 'silent until the next one'); }
  assert.ok(part(open.sound, 0.05, 0.2) > part(open.sound, 0.8, 1) + 12);
  // How often the flutter is chopped: crossings of its slow envelope.
  let env = 0, slow = 0, last = 0, n = 0; for (let i = 0; i < fs * 0.7; i++) { env += 0.02 * (Math.abs(none.sound[i]) - env); slow += 0.0008 * (env - slow); if (i < fs * 0.1) continue; const up = env > slow * 1.25 ? 1 : env < slow * 0.8 ? -1 : 0; if (up === 1 && last === -1) n++; if (up) last = up; } const rate = n / 0.6; assert.ok(rate > 12 && rate < 95, `${rate.toFixed(0)} times a second`);
});
