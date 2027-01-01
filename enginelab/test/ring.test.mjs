// An engine that idles may not ring. Pipe joints that lie close together (an X-pipe, the flap around a silencer) once fed themselves, and one bare note of
// 2,400 Hz stood 28 dB above the whole engine. Here no narrow band above 1.2 kHz may come near what is below it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, clone, clean, set } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';

const N = 8192, FS = 48000;
function lone(spec, rpm = 0) {
  const e = new Engine(spec, FS); e.ignition = true; e.egt = e.metal = 800; if (rpm) { e.mode = 'hold'; e.rpm = e.target = rpm; e.pedal = e.throttle = 0.02; } else { e.rpm = spec.ecu.idle; e.starter = true; }
  for (let i = 0; i < FS * 1.3; i++) { if (i > FS * 0.3) e.starter = false; e.step(); }
  const x = new Float64Array(N); for (let i = 0; i < N; i++) x[i] = e.step()[0] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
  const at = (k) => { const c = 2 * Math.cos(2 * Math.PI * k / N); let a = 0, b = 0; for (let i = 0; i < N; i++) { const t = x[i] + c * a - b; b = a; a = t; } return a * a + b * b - c * a * b; };
  let low = 0; for (let k = 3; k < 1200 * N / FS; k++) low += at(k); const band = []; for (let k = Math.round(1200 * N / FS); k < 6000 * N / FS; k++) band.push(at(k));
  let best = 0, hz = 0; for (let k = 5; k < band.length - 5; k++) { let s = 0; for (let j = -5; j <= 5; j++) s += band[k + j]; if (s > best) { best = s; hz = (k + 1200 * N / FS) * FS / N; } } return { db: 10 * Math.log10(best / low), hz: Math.round(hz) };
}
const quiet = (s, what, rpm) => { const r = lone(clean(s), rpm); assert.ok(r.db < -5, `${what}: ${r.hz} Hz, ${r.db.toFixed(0)} dB against the engine`); };
test('no ready-made engine rings at idle', () => { for (const p of PRESETS) if (p.block.strokes !== 'two') quiet(clone(p), p.name); });
test('nor with an X-pipe and the flap open', () => {
  for (const name of ['NPP', 'Supercar V10', 'Coyote']) for (const muffler of ['chambered', 'stock']) for (const rpm of [0, 1200]) { const s = clone(PRESETS.find((p) => p.name.includes(name))); for (const [k, v] of [['crossover', 'x'], ['flap', 1], ['muffler', muffler]]) set(s, 'exhaust.' + k, v); quiet(s, `${name}, ${muffler}, ${rpm || 'idle'}`, rpm); }
});
