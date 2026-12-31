// What makes an engine sound alive: beats that keep their height, a growl that tears, an exhaust that leads, and pops that are single bangs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Desk, Throat, Loudness } from '../src/core/dsp.js';
import { Engine } from '../src/core/sim.js';
import { PRESETS } from '../src/core/spec.js';
import { heldAt, preset } from './shared.mjs';

const fs = 48000, db = (x) => 10 * Math.log10(x), mean = (x) => { let n = 0; for (const v of x) n += v * v; return n / x.length; };
const share = (x, hz) => { let a = 0, b = 0; const n = x.length; for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); a += x[i] * w * Math.cos(2 * Math.PI * hz * i / fs); b += x[i] * w * Math.sin(2 * Math.PI * hz * i / fs); } return (a * a + b * b) * 8 / n / n / mean(x); };

test('the desk keeps loud beats as high as they are against quiet ones, and never clips', () => {
  const beats = (k) => Float32Array.from({ length: fs * 2 }, (_, i) => { const t = (i % 4800) / fs; return k * (i % 9600 < 4800 ? 1 : 0.3) * Math.exp(-t * 60) * Math.sin(2 * Math.PI * 110 * t); });
  const run = (x) => { const d = new Desk(fs); return x.map((v) => { d.run(v, v); return d.a; }); }, high = (y, from) => { let m = 0; for (let i = from; i < from + 4800; i++) m = Math.max(m, Math.abs(y[i])); return m; };
  const y = run(beats(4)); assert.ok(y.every((v) => Math.abs(v) <= 0.981)); const ratio = 20 * Math.log10(high(y, fs + 200 - 200) / high(y, fs + 4800)); assert.ok(ratio > 7, `10.5 dB apart before, ${ratio} after`);
  const quiet = run(beats(0.5)); assert.ok(Math.abs(high(quiet, fs) / high(beats(0.5), fs) - 1) < 0.01, 'what is not too loud passes as it is');
  const roar = run(Float32Array.from({ length: fs * 2 }, (_, i) => 1.2 * Math.sin(2 * Math.PI * 200 * i / fs))).slice(fs); assert.ok(share(roar, 200) > 0.995, 'an even roar is turned down, not squared off');
});
test('a bare note leaves the pipe raspy and torn, and pulses stay what they are', () => {
  const run = (much, f) => { const t = new Throat(fs); t.much = much; return Float32Array.from({ length: fs * 2 }, (_, i) => t.run(f(i))).slice(fs); }, note = (i) => 0.2 * Math.sin(2 * Math.PI * 220 * i / fs);
  assert.ok(share(run(0, note), 220) > 0.99); assert.ok(share(run(0.55, note), 220) < 0.93, String(share(run(0.55, note), 220))); assert.ok(share(run(1, note), 220) < 0.8, String(share(run(1, note), 220)));
  assert.ok(run(1, note).every(Number.isFinite));
});
test('idle is far below full throttle, and a very quiet one still comes up', () => {
  const l = new Loudness(); l.tune({ heard: 20, bare: 20 }); const at = (p) => { l.fast = 0; for (let i = 0; i < 400; i++) l.update(p * p, 0.01, 0.34); return 20 * Math.log10(l.gain * p); };
  assert.ok(at(20) - at(2) > 9 && at(20) - at(2) < 20, String(at(20) - at(2))); assert.ok(at(20) - at(0.6) < 22, String(at(20) - at(0.6)));
});
test('at full throttle the exhaust leads and no air box honks over it', () => {
  for (const n of ['Grand', 'Coyote', 'Tuner']) { const s = preset(n); let over = 0; for (const x of [0.27, 0.6, 0.9]) { const e = heldAt(s, s.ecu.redline * x, 1, 0.5); let out = 0, air = 0; for (let i = 0; i < 9600; i++) { const o = e.step(); out += o[0] ** 2 + o[1] ** 2; air += o[2] ** 2; } over += db(out / air); assert.ok(db(out / air) > -3, `${n} at ${x}: ${db(out / air)}`); } assert.ok(over / 3 > 4, `${n} ${over / 3}`); }
});
test('lifting off gives a handful of single bangs, not a hiss of them', () => {
  const s = structuredClone(PRESETS.find((p) => p.name.startsWith('Cammed'))); s.ecu.pops = 0.6; const e = new Engine(s, fs); e.mode = 'hold'; e.target = e.rpm = s.ecu.redline * 0.85; e.pedal = e.throttle = 1; e.ignition = true; for (let i = 0; i < fs * 2; i++) e.step();
  const before = e.bangs || 0; e.mode = 'free'; e.pedal = 0; for (let i = 0; i < fs * 2; i++) e.step(); const n = (e.bangs || 0) - before; assert.ok(n >= 3 && n <= 24, `${n} bangs in two seconds`);
});
