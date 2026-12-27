// The slow sums, away from the window and the sound.
import { dyno, steady, rawLoop, finishLoops } from '../core/render.js';
import { describe, Strip, Loudness, soften } from '../core/dsp.js';
import { fromRecording, fromLoops, loopOf } from '../core/recording.js';

const jobs = {
  dyno: ({ spec, points }) => dyno(spec, { points }),
  // The mix as it is heard, and each part, in numbers.
  listen({ spec, rpm, gas }) {
    const s = steady(spec, rpm, gas, { seconds: 1.4 }), n = s.n, S = spec.sound, loud = new Loudness(s.fs); let e = 0; for (const c of s.ch.slice(0, 4)) for (let i = 0; i < n; i++) e += c[i] * c[i];
    const parts = { exhaust: [0, 1], intake: [2], mech: [3], boost: [4] }, full = new Float32Array(n), out = {}; void loud; void Loudness; const g = 0.25 / Math.sqrt(e / n + 1e-9);
    for (const [k, ch] of Object.entries(parts)) { const st = new Strip(s.fs), y = new Float32Array(n); st.set(S[k]); for (let i = 0; i < n; i++) { let v = 0; for (const c of ch) v += s.ch[c][i]; y[i] = soften(st.run(v * g)); full[i] += y[i]; } out[k] = describe(y, s.fs, rpm / 120); }
    return { rpm, throttle: gas, pascal_at_1m: Math.round(Math.sqrt(e / n) * 100) / 100, decibel_at_1m: Math.round(20 * Math.log10(Math.sqrt(e / n) / 2e-5)), mix: describe(full, s.fs, rpm / 120), parts: out };
  },
  loop: ({ spec, rpm, on }) => rawLoop(spec, rpm, on),
  finish: ({ spec, raw, bank }) => finishLoops(spec, raw, 44100, bank ? loopOf(bank) : null),
  recording: ({ sound, fs, options }) => fromRecording(sound, fs, options),
  loops: ({ list, options }) => fromLoops(list, options),
};
self.onmessage = ({ data }) => { try { self.postMessage({ id: data.id, value: jobs[data.kind](data.args) }); } catch (e) { self.postMessage({ id: data.id, error: e.message }); } };
