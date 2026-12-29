// What the tests of the physics share.
import { PRESETS, clone, clean } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { dyno, steady, together } from '../src/core/render.js';
import { describe } from '../src/core/dsp.js';

export const preset = (n) => clone(PRESETS.find((p) => p.name.startsWith(n))), change = (s, o) => { const c = clone(s); for (const [k, v] of Object.entries(o)) { const [a, b] = k.split('.'); c[a][b] = v; } return clean(c); }, order = (s, rpm) => { const r = steady(s, rpm, 1, { seconds: 1 }); return describe(r.ch[0], r.fs, rpm / 120); };
export const at = (s, rpm) => dyno(s, { points: 2, from: rpm, to: rpm + 100 });
export const orders = (s, rpm, gas = 1) => { const r = steady(s, rpm, gas, { seconds: 1 }); return describe(together(r), r.fs, rpm / 120).orders; };
// Runs an engine by itself: started, then left alone.
export const alone = (s, seconds, each) => { const e = new Engine(s, 48000); e.ignition = true; e.starter = true; for (let i = 0; i < 48000; i++) e.step(); e.starter = false; for (let i = 0; i < 48000 * 3; i++) e.step(); for (let i = 0; i < 48000 * seconds; i++) each?.(e.step(), e, i); return e; };
export const heldAt = (s, rpm, gas, sec = 1.2) => { const e = new Engine(s, 48000); e.mode = 'hold'; e.target = e.rpm = rpm; e.pedal = e.throttle = gas; for (let i = 0; i < sec * 48000; i++) e.step(); return e; };
