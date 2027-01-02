// What makes an engine sound alive: beats that keep their height, a growl that tears, an exhaust that leads, and pops that are single bangs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { round, Throat, Loudness } from '../src/core/dsp.js';
import { hear, knob } from '../src/core/hear.js';
import { Engine } from '../src/core/sim.js';
import { PRESETS } from '../src/core/spec.js';
import { heldAt, preset } from './shared.mjs';

const fs = 48000, db = (x) => 10 * Math.log10(x), mean = (x) => { let n = 0; for (const v of x) n += v * v; return n / x.length; };
const share = (x, hz) => { let a = 0, b = 0; const n = x.length; for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / n); a += x[i] * w * Math.cos(2 * Math.PI * hz * i / fs); b += x[i] * w * Math.sin(2 * Math.PI * hz * i / fs); } return (a * a + b * b) * 8 / n / n / mean(x); };

test('the last step rounds off a bang and leaves everything after it alone', () => {
  for (const x of [0, 0.1, -0.5, 0.7]) assert.equal(round(x), x); let was = -2; for (let x = -8; x < 8; x += 0.01) { const y = round(x); assert.ok(y >= was && Math.abs(y) <= 0.981); was = y; }
});
test('a bare note leaves the pipe raspy and torn, and pulses stay what they are', () => {
  const run = (much, f) => { const t = new Throat(fs); t.much = much; return Float32Array.from({ length: fs * 2 }, (_, i) => t.run(f(i))).slice(fs); }, note = (i) => 0.2 * Math.sin(2 * Math.PI * 220 * i / fs);
  assert.ok(share(run(0, note), 220) > 0.99); assert.ok(share(run(0.55, note), 220) < 0.93, String(share(run(0.55, note), 220))); assert.ok(share(run(1, note), 220) < 0.8, String(share(run(1, note), 220)));
  assert.ok(run(1, note).every(Number.isFinite));
});
test('the volume goes by the speed of the engine and by nothing it has heard', () => {
  const l = new Loudness(); l.tune({ heard: 20, still: 1.5, tips: 15 }, { idle: 800, redline: 7000 }); const db = (rpm, range = 0.34) => 20 * Math.log10(l.at(rpm, range));
  assert.equal(db(800), db(950), 'a lumpy idle moves nothing'); assert.equal(db(5200), db(7000)); assert.ok(db(800) - db(6000) > 6 && db(800) - db(6000) < 12, String(db(800) - db(6000))); assert.ok(Math.abs(db(800, 1) - db(7000, 1)) < 1e-9, 'at 100 it is the same at every speed');
  const a = db(800); for (let i = 0; i < 500; i++) l.at(7000, 0.34); assert.equal(db(800), a);
});
test('the knob goes by the place alone, and the tips are still the loudest place', () => {
  const at = { exhaustL: [0, 0.3, -3], exhaustR: [0, 0.3, -3], intake: [0, 1.2, 0], mech: [0, 0.9, 0], boost: [0.4, 0.8, 0], pipe: [0, 0.25, -1] }, far = hear(at, [3, 1.6, 2]), near = hear(at, [0.3, 0.6, -3.8]), loud = (h) => h.exhaustL.gain * knob(h);
  assert.equal(knob(far), 1); assert.ok(loud(near) > 1.2 * loud(far) && loud(near) < 4 * loud(far), String(loud(near) / loud(far)));
});
test('at full throttle the exhaust leads and no air box honks over it', () => {
  for (const n of ['Grand', 'Coyote', 'Tuner']) { const s = preset(n); let over = 0; for (const x of [0.27, 0.6, 0.9]) { const e = heldAt(s, s.ecu.redline * x, 1, 0.5); let out = 0, air = 0; for (let i = 0; i < 9600; i++) { const o = e.step(); out += o[0] ** 2 + o[1] ** 2; air += o[2] ** 2; } over += db(out / air); assert.ok(db(out / air) > -3, `${n} at ${x}: ${db(out / air)}`); } assert.ok(over / 3 > 4, `${n} ${over / 3}`); }
});
test('lifting off gives a handful of single bangs, not a hiss of them', () => {
  const s = structuredClone(PRESETS.find((p) => p.name.startsWith('Cammed'))); s.ecu.pops = 0.6; const e = new Engine(s, fs); e.mode = 'hold'; e.target = e.rpm = s.ecu.redline * 0.85; e.pedal = e.throttle = 1; e.ignition = true; for (let i = 0; i < fs * 2; i++) e.step();
  const before = e.bangs || 0; e.mode = 'free'; e.pedal = 0; for (let i = 0; i < fs * 2; i++) e.step(); const n = (e.bangs || 0) - before; assert.ok(n >= 3 && n <= 24, `${n} bangs in two seconds`);
});
