// The slow sums, away from the window and the sound.
import { dyno, steady, together, rawLoop, finishLoops, finishTurbo } from '../core/render.js';
import { describe, Strip, soften } from '../core/dsp.js';
import { fromRecording, fromLoops, loopOf } from '../core/recording.js';
import { build } from '../ui/ship3d.js';

const jobs = {
  dyno: ({ spec, points }) => dyno(spec, { points }),
  // The mix as it is heard, and each part, in numbers.
  listen({ spec, rpm, gas }) {
    const s = steady(spec, rpm, gas, { seconds: 1.4 }), n = s.n, S = spec.sound, both = together(s); let e = 0; for (const c of s.ch.filter((_, i) => i !== 4)) for (let i = 0; i < n; i++) e += c[i] * c[i];
    const parts = { exhaust: both, intake: s.ch[2], mech: s.ch[3], boost: s.ch[4], pipe: s.ch[5] }, full = new Float32Array(n), out = {}; const g = 0.25 / Math.sqrt(e / n + 1e-9);
    for (const [k, ch] of Object.entries(parts)) { const st = new Strip(s.fs), y = new Float32Array(n); st.set(k === 'exhaust' ? { ...S[k], depth: S.depth, throat: S.throat } : S[k]); for (let i = 0; i < n; i++) { y[i] = soften(st.run(ch[i] * g)); full[i] += y[i]; } out[k] = describe(y, s.fs, rpm / 120); }
    return { rpm, throttle: gas, pascal_at_1m: Math.round(Math.sqrt(e / n) * 100) / 100, decibel_at_1m: Math.round(20 * Math.log10(Math.sqrt(e / n) / 2e-5)), mix: describe(full, s.fs, rpm / 120), parts: out };
  },
  loop: ({ spec, rpm, load, most }) => rawLoop(spec, rpm, load, most),
  finish: ({ spec, raw, bank }) => finishLoops(spec, raw, 44100, bank ? loopOf(bank) : null),
  turbo: ({ spec, raw }) => finishTurbo(spec, raw),
  recording: ({ sound, fs, options }) => fromRecording(sound, fs, options),
  // The engine as one sees it. Its shapes are handed over, not copied.
  body: (o) => build(o),
  loops: ({ list, options }) => fromLoops(list, options),
};
self.onmessage = ({ data }) => { try { const r = jobs[data.kind](data.args); if (r?.send) self.postMessage({ id: data.id, value: r.value }, r.send); else self.postMessage({ id: data.id, value: r }); } catch (e) { self.postMessage({ id: data.id, error: e.message }); } };
