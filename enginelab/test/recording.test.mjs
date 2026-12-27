import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, clone } from '../src/core/spec.js';
import { Engine } from '../src/core/sim.js';
import { fromRecording, fromLoops, readName, Sampler } from '../src/core/recording.js';
import { rawLoop } from '../src/core/render.js';
import { readBlend } from '../src/app/importer.js';
import { wav, readWav } from '../src/core/dsp.js';

const rev = (s, from, to, sec, fs = 48000) => { const e = new Engine(s, fs, 3), n = sec * fs, y = new Float32Array(n); e.mode = 'hold'; e.pedal = 1; e.rpm = from; for (let i = -fs / 2; i < n; i++) { e.target = from + Math.max(0, i) / n * (to - from); const o = e.step(); if (i >= 0) y[i] = (o[0] + o[1]) / 400; } return y; };
test('finds the engine speed in a recording and makes loops of it', () => { const s = clone(PRESETS.find((p) => p.name.startsWith('High-rev'))), b = fromRecording(rev(s, 2000, 7500, 4), 48000, { cylinders: 4 }); assert.ok(b.loops.length > 9); const n = b.trace.rpm.length; let good = 0; b.trace.rpm.forEach((r, i) => { const real = 2000 + i / n * 5500; if (Math.abs(r / real - 1) < 0.04) good++; }); assert.ok(good / n > 0.9, `${good} of ${n}`); const p = new Sampler(b, 48000); let e = 0, m = 0; for (let i = 0; i < 24000; i++) { const v = p.step(4000 + i / 24, 1); e += v * v; m = Math.max(m, Math.abs(v)); } assert.ok(e > 1 && m < 4); });
test('loops with the speed in their names', () => { assert.deepEqual(readName('x/B4_on_3500.wav'), { rpm: 3500, on: true }); assert.deepEqual(readName('engine off 4500rpm.ogg'), { rpm: 4500, on: false }); assert.equal(readName('idle.wav').rpm, 0); const s = PRESETS[0], l = [1500, 3000].map((rpm) => ({ rpm, on: true, fs: 44100, x: rawLoop(s, rpm, true).loops.exhaust })), b = fromLoops(l, { cylinders: 8 }); assert.equal(b.loops.length, 2); assert.ok(b.loops.every((x) => x.cycles >= 8)); assert.throws(() => fromLoops([], {}), /No steady/); });
test('the game\'s list of loops, and WAV', () => { assert.deepEqual(readBlend('{"samples":[[["a_off.wav",900],],[["a_on.wav",1000]]],} // end'), [{ path: 'a_off.wav', rpm: 900, on: false }, { path: 'a_on.wav', rpm: 1000, on: true }]); const x = Float32Array.from({ length: 99 }, (_, i) => Math.sin(i)), r = readWav(wav([x, x], 32000)); assert.equal(r.fs, 32000); assert.ok(r.x.every((v, i) => Math.abs(v - x[i]) < 1e-4)); assert.throws(() => readWav(new Uint8Array(60)), /Not a WAV/); });
