// What the game is given: enough loops, close to each other, with the life of the engine still in them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { speeds, rawLoop, finishLoops, finishTurbo, COUNT } from '../src/core/render.js';
import { even, bite } from '../src/core/loops.js';
import { spectrum } from '../src/core/dsp.js';

const preset = (t) => PRESETS.find((p) => p.name.includes(t)), db = (x) => { let e = 0; for (const v of x) e += v * v; return 10 * Math.log10(e / x.length + 1e-12); }, crest = (x) => { let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); return 20 * Math.log10(p) - db(x); };

test('every engine is recorded at many speeds, close together, from below idle to above the redline', () => {
  for (const p of PRESETS) { const l = speeds(p); assert.ok(l.length >= COUNT - 2 && l.length <= COUNT, `${p.name}: ${l.length}`); assert.ok(l[0] < p.ecu.idle && l.at(-1) > p.ecu.redline, p.name); for (let i = 1; i < l.length; i++) assert.ok(l[i] / l[i - 1] < 1.11, `${p.name}: ${l[i - 1]} to ${l[i]}`); }
});
test('loops for the game keep the difference between idling, rolling and flat out, and their beats', () => {
  const s = preset('Voodoo'), made = finishLoops(s, [900, 3000, 4500, 6000, 7500].flatMap((r) => [0, 1].map((l) => rawLoop(s, r, l)))), of = (rpm, load) => made.filter((l) => l.load === load).reduce((a, b) => (Math.abs(b.rpm - rpm) < Math.abs(a.rpm - rpm) ? b : a)).exhaust;
  for (const r of [3000, 4500, 6000, 7500]) { const less = db(of(r, 1)) - db(of(r, 0)); assert.ok(less > 4 && less < 20, `${r}: ${less.toFixed(1)} dB less off the gas`); assert.ok(crest(of(r, 1)) > 7, `${r}: crest ${crest(of(r, 1)).toFixed(1)}`); }
  const idle = db(of(7500, 1)) - db(of(900, 0)); assert.ok(idle > 5 && idle < 18, `idle ${idle.toFixed(1)} dB below full throttle`); assert.ok(db(of(7500, 1)) > -16, 'still loud');
  for (const l of made) for (const k of ['exhaust', 'engine']) assert.ok(l[k].every((v) => Math.abs(v) <= 1), 'nothing clips');
});
test('a loop that stands out from its neighbours is brought closer to them', () => {
  const fs = 44100, rows = Array.from({ length: 9 }, (_, i) => ({ rpm: 3000 * 1.07 ** i, x: Float32Array.from({ length: 8820 }, (_, n) => 0.1 * (i === 4 ? 4 : 1) * Math.sin(2 * Math.PI * 500 * n / fs)) })), was = db(rows[4].x) - db(rows[0].x); even(rows, 'x', fs, 0.5, 6);
  const is = db(rows[4].x) - db(rows[0].x); assert.ok(was > 11 && is < was - 4 && is > 0, `${was} ${is}`);
});
test('a small open intake doesn\'t sing by itself', () => {
  const s = preset('V-twin'), fs = 44100, e = new Engine(s, fs); e.rpm = s.ecu.idle; e.ignition = true; e.egt = 700; e.starter = true; for (let i = 0; i < fs * 2.5; i++) { if (i > fs * 0.8) e.starter = false; e.step(); }
  const x = Float32Array.from({ length: 16384 }, () => e.step()[2]), high = 10 * Math.log10(Math.max(...spectrum(x, 8192).slice(60))); assert.ok(high < -20, `a tone of ${high.toFixed(0)} dB`);
});
test('a turbo is heard next to the exhaust, louder and higher the faster it turns, and without a seam', () => {
  const s = preset('Rally'), red = s.ecu.redline, raw = [0.5, 0.85].map((u) => rawLoop(s, Math.round(red * u), 1)), t = finishTurbo(s, raw), at = (load) => t.loops.filter((l) => l.load === load), on = at(1), loudest = Math.max(...finishLoops(s, raw).map((l) => db(l.exhaust)));
  const near = on.reduce((a, b) => (Math.abs(b.rpm - t.full) < Math.abs(a.rpm - t.full) ? b : a)), less = loudest - db(near.turbo); assert.ok(less > 0 && less < 14, `${less.toFixed(1)} dB below the exhaust at full boost`);
  for (let i = 1; i < on.length; i++) assert.ok(db(on[i].turbo) > db(on[i - 1].turbo) && db(on[i].turbo) > db(at(0)[i].turbo), `${on[i].rpm}`);
  for (const { turbo: x, rpm } of t.loops) { let most = 0; for (let i = 1; i < x.length; i++) most = Math.max(most, Math.abs(x[i] - x[i - 1])); assert.ok(Math.abs(x[0] - x.at(-1)) <= most && x.every((v) => Math.abs(v) <= 1), `seam at ${rpm}`); }
  assert.equal(finishTurbo(preset('Voodoo'), [rawLoop(preset('Voodoo'), 4000, 1)]), null);
});
test('a dull loop gets its bite back, a bright one stays as it is', () => {
  const fs = 44100, make = (g) => Float32Array.from({ length: fs }, (_, n) => 0.3 * Math.sin(2 * Math.PI * 120 * n / fs) + g * Math.sin(2 * Math.PI * 2000 * n / fs)), least = [-14, -13, -17, -20, -25], high = (x) => { let e = 0; for (let n = 0; n < fs; n++) e += x[n] * Math.sin(2 * Math.PI * 2000 * n / fs) * 2 / fs; return 20 * Math.log10(e); };
  assert.ok(high(bite(make(0.003), fs, least, 0.6, 16)) > high(make(0.003)) + 8); assert.ok(Math.abs(high(bite(make(0.2), fs, least, 0.6, 16)) - high(make(0.2))) < 0.3);
});
test('the engine varies from turn to turn, as in a recording of a real one', () => {
  const s = preset('Voodoo'), l = rawLoop(s, 6000, 1), x = l.loops.exhaust, w = x.length / l.count; let same = 0, all = 0, y = 0, z = 0; for (let i = 0; i < x.length; i++) { const v = x[i] - 2 * y + z; z = y; y = x[i]; const j = Math.round(i + w * 2) % x.length; if (i > 2) { const o = x[j] - 2 * x[(j - 1 + x.length) % x.length] + x[(j - 2 + x.length) % x.length]; same += (v - o) ** 2 / 2; all += v * v; } }
  assert.ok(same / all > 0.05, `${(100 * same / all).toFixed(0)}% of its edge is chance`);
});
