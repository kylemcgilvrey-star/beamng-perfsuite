// The flap opens a way around the silencer. It may only let through what the silencer held back: the two ways form a ring of pipes, and a ring that
// makes sound by itself shows up as an exhaust louder than the same one without any silencer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { steady } from '../src/core/render.js';
import { preset, change } from './shared.mjs';
const loud = (name, muffler, flap, rpm, gas) => { const { ch } = steady(change(preset(name), { 'exhaust.muffler': muffler, 'exhaust.flap': flap }), rpm, gas, { seconds: 0.12 }); let x = 0; for (const c of ch.slice(0, 2)) for (const v of c) x += v * v; return Math.sqrt(x / ch[0].length); };
for (const name of ['Coyote', 'Big block', 'Rally']) test(`no howl with the flap open: ${name}`, () => {
  for (const [rpm, gas] of [[900, 0.05], [3000, 1], [5500, 1]]) {
    const open = loud(name, 'none', 0, rpm, gas);
    for (const m of ['chambered', 'stock', 'turbo', 'straight']) { const shut = loud(name, m, 0, rpm, gas); for (const flap of [0.05, 0.4, 1]) { const x = loud(name, m, flap, rpm, gas), most = 1.5 * Math.max(open * 0.7, shut); assert.ok(x < most, `${m}, flap ${flap}, ${rpm} rpm: ${x.toFixed(2)} Pa; shut ${shut.toFixed(2)}, without a silencer ${open.toFixed(2)}`); } }
  }
});
