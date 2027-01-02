// The sounds of turbos and superchargers, against what real recordings show (docs/STATUS.md, 1.14.0).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, clone, clean, set } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { Wheel, Whistle } from '../src/core/boost.js';
import { liftOff, rawLoop, speeds } from '../src/core/render.js';
import { spectrum } from '../src/core/dsp.js';

const change = (name, more = {}) => { const s = clone(PRESETS.find((p) => p.name.includes(name))); for (const [k, v] of Object.entries(more)) set(s, k, v); return clean(s); };
// Strength (dB) of one tone, over a window that keeps its neighbours out.
function tone(x, hz, fs) { let re = 0, im = 0, sum = 0; for (let i = 0; i < x.length; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / x.length), a = 2 * Math.PI * hz * i / fs; re += w * x[i] * Math.cos(a); im += w * x[i] * Math.sin(a); sum += w; } return 20 * Math.log10(Math.hypot(re, im) / sum + 1e-12); }
const near = (x, hz, fs) => Math.max(...[-6, -4, -2, 0, 2, 4, 6].map((d) => tone(x, hz + d, fs)));
const db = (x) => 10 * Math.log10(x.reduce((a, v) => a + v * v, 0) / x.length + 1e-12);

test('Under boost a turbo is half one note and half rushing air, and the rush takes over when it runs down', () => {
  const fs = 48000, play = (flow) => { const w = new Wheel(60, 1), v = new Whistle(fs, 7, 1), y = new Float32Array(fs * 2); w.w = 2 * Math.PI * 1000; w.x = flow; let seed = 9; const r = () => (seed = (seed * 16807) % 2147483647) / 1073741823.5 - 1; for (let i = 0; i < fs / 2; i++) v.run(w, r(), 0.6, 1 / fs); for (let i = 0; i < y.length; i++) y[i] = v.run(w, r(), 0.6, 1 / fs); return spectrum(y); };
  const part = (s, a, b) => 10 * Math.log10(s.slice(Math.round(a * 8192 / fs), Math.round(b * 8192 / fs)).reduce((p, q) => p + q, 0)), on = play(0.8), off = play(0.1);
  // The Supra on the dyno at full boost: the octave with the note -5 dB, the one at 2 kHz -9 dB, 4 kHz in between, in the same seconds.
  const note = part(on, 6400, 7600), rush = part(on, 1200, 5600); assert.ok(Math.abs(note - rush) < 7, `note ${note.toFixed(1)}, rush ${rush.toFixed(1)}`); for (const k of [1, 2, 3, 5, 8, 9]) assert.ok(part(on, 1000 * k - 60, 1000 * k + 60) < part(on, 6940, 7060) - 5, `${k} times the shaft`);
  assert.ok(part(off, 1200, 5600) > part(off, 6400, 15000) + 3, 'the rush leads off the gas'); assert.ok(part(off, 13600, 14400) > part(off, 6600, 7400) - 4, 'with the octave on top');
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

test('A recording made while boost is still building would pulse, so each is made once it has arrived', () => {
  for (const [name, more] of [['Tuner', {}], ['Tuner', { 'boost.stages': 'compound', 'boost.psi': 60 }]]) for (const i of [16, 19]) {
    const s = change(name, more), x = rawLoop(s, speeds(s)[i], 1).loops.exhaust, k = Math.floor(x.length / 6), e = [0, 1, 2, 3, 4, 5].map((n) => db(x.subarray(n * k, n * k + k))); assert.ok(x.every(Number.isFinite)); assert.ok(Math.max(...e) - Math.min(...e) < 2, e.map((v) => v.toFixed(1)).join(' '));
  }
});
