// Sound tools without any browser parts, so the live sound, the export and the tests use the same ones.

export class Biquad {
  constructor() { this.b0 = 1; this.b1 = this.b2 = this.a1 = this.a2 = 0; this.x1 = this.x2 = this.y1 = this.y2 = 0; }
  put(b0, b1, b2, a0, a1, a2) { this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0; return this; }
  // The well-known audio EQ cookbook.
  shelf(hz, db, fs, high) {
    const A = 10 ** (db / 40), w = 2 * Math.PI * Math.min(hz, fs * 0.45) / fs, c = Math.cos(w) * (high ? -1 : 1), a = Math.sin(w) / 2 * Math.SQRT2, q = 2 * Math.sqrt(A) * a, s = high ? -1 : 1;
    return this.put(A * ((A + 1) - (A - 1) * c + q), s * 2 * A * ((A - 1) - (A + 1) * c), A * ((A + 1) - (A - 1) * c - q), (A + 1) + (A - 1) * c + q, s * -2 * ((A - 1) + (A + 1) * c), (A + 1) + (A - 1) * c - q);
  }
  peak(hz, q, db, fs) { const A = 10 ** (db / 40), w = 2 * Math.PI * Math.min(hz, fs * 0.45) / fs, c = Math.cos(w), a = Math.sin(w) / (2 * q); return this.put(1 + a * A, -2 * c, 1 - a * A, 1 + a / A, -2 * c, 1 - a / A); }
  low(hz, q, fs) { const w = 2 * Math.PI * Math.min(hz, fs * 0.45) / fs, c = Math.cos(w), a = Math.sin(w) / (2 * q); return this.put((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a); }
  high(hz, q, fs) { const w = 2 * Math.PI * Math.min(hz, fs * 0.45) / fs, c = Math.cos(w), a = Math.sin(w) / (2 * q); return this.put((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a); }
  run(x) { const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2; this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y + 1e-24; return y; }
}

// The channel of the mixer: low, mid, high, drive and level of one part of the engine.
export class Strip {
  constructor(fs) { this.fs = fs; this.l = new Biquad(); this.m = new Biquad(); this.h = new Biquad(); this.dc = new Biquad().high(18, 0.707, fs); this.deep = new Biquad(); this.set({}); }
  set({ level = 0, low = 0, mid = 0, midHz = 700, high = 0, drive = 0, depth = 0 }) {
    // The ground next to a tail pipe throws the low tones back in step with the pipe, so they are twice as strong there as in free air.
    this.depth = depth; this.deep.shelf(150, depth, this.fs, false);
    this.gain = level <= -40 ? 0 : 10 ** (level / 20); this.drive = drive; this.flat = !low && !mid && !high;
    this.l.shelf(140, low, this.fs, false); this.m.peak(midHz, 0.9, mid, this.fs); this.h.shelf(3200, high, this.fs, true);
    this.push = 1 + 9 * drive * drive; this.back = 1 / (1 + 2.2 * drive);
  }
  // x is about 0.2 on average when loud.
  run(x) {
    x = this.dc.run(x); if (this.depth) x = this.deep.run(x);
    if (!this.flat) x = this.h.run(this.m.run(this.l.run(x)));
    if (this.drive > 0) { const y = x * this.push + 0.08 * this.drive; x = (y / (1 + Math.abs(y)) * 1.6 - 0.08 * this.drive) * this.back; }
    return x * this.gain;
  }
}

// From pascals to something a loudspeaker can play. range 1 keeps the real difference between idle and full throttle, 0 takes it away.
// Two tail pipes as somebody hears them who doesn't stand exactly in the middle.
// Added up as they are, whatever one bank does against the other cancels out, and with it the burble and all that a crossover changes.
// Two chains of all-pass filters put a quarter turn between the sides at every frequency, so both what they share and what they don't is heard.
const QUARTER = [[0.6923878, 0.9360654322959, 0.988229522686, 0.9987488452737], [0.4021921162426, 0.856171088242, 0.9722909545651, 0.9952884791278]].map((c) => c.map((a) => a * a));
export class Sides {
  constructor() { this.z = [0, 1].map(() => Array.from({ length: 4 }, () => new Float64Array(4))); this.late = 0; this.left = 0; this.right = 0; }
  chain(k, x) { for (let i = 0; i < 4; i++) { const z = this.z[k][i], y = QUARTER[k][i] * (x + z[3]) - z[1]; z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y; x = y; } return x; }
  run(l, r) { this.left = this.late; this.late = this.chain(0, l); this.right = this.chain(1, r); }
}

// Sets the volume, so that idle can be heard and full throttle doesn't hurt.
// It goes by how loud the bare engine is, without its exhaust. So a silencer takes away from the exhaust and nothing else changes.
export class Loudness {
  constructor() { this.fast = 0; this.top = 1; this.gain = 0; }
  // heard and bare: the loudest this engine gets, in pascals, as it is and without an exhaust.
  tune({ heard, bare }) {
    this.top = Math.max(bare, 0.1);
    // An engine that is quiet as it is stays quieter than an open one, though not by as much as it really is.
    this.level = 0.2 / Math.max(heard, 0.1) * Math.max(0.35, Math.min(1, (heard / 25) ** 0.4));
  }
  // It follows a rise at once and a fall slowly: the beats of a chopping idle and the drop when one lifts off are meant to be heard.
  // energy: mean square of the bare engine now. seconds: how long this block is. range: 1 is as it really is.
  update(energy, seconds, range) {
    this.fast += (energy - this.fast) * (1 - Math.exp(-seconds / (energy > this.fast ? 0.06 : 1.5)));
    return this.gain = this.level * Math.max(Math.sqrt(this.fast) / this.top, 1e-3) ** (range - 1);
  }
}

export function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = i; k < i + h; k++) { const r = re[k + h] * cr - im[k + h] * ci, m = re[k + h] * ci + im[k + h] * cr; re[k + h] = re[k] - r; im[k + h] = im[k] - m; re[k] += r; im[k] += m; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; }
    }
  }
}

// Averaged strength per frequency (power), size/2 values.
export function spectrum(x, size = 8192) {
  const out = new Float64Array(size / 2); let n = 0;
  for (let at = 0; at + size <= x.length; at += size >> 1, n++) {
    const re = new Float64Array(size), im = new Float64Array(size);
    for (let i = 0; i < size; i++) re[i] = x[at + i] * (0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
    fft(re, im); for (let i = 0; i < size / 2; i++) out[i] += re[i] * re[i] + im[i] * im[i];
  }
  for (let i = 0; i < out.length; i++) out[i] /= Math.max(1, n) * size * size / 8;
  return out;
}

// What a sound is like in numbers: for Claude, who can't listen, and for the tests.
export const BANDS = [31.5, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export function describe(x, fs, cycleHz = 0) {
  const size = 8192, s = spectrum(x, size), hz = fs / size, bands = BANDS.map((f) => { let e = 0; for (let i = Math.max(1, Math.round(f / Math.SQRT2 / hz)); i < Math.min(s.length, f * Math.SQRT2 / hz); i++) e += s[i]; return e; });
  let total = 0, w = 0, peak = 0, sum = 0; for (let i = 1; i < s.length; i++) { total += s[i]; w += s[i] * i * hz; }
  for (const v of x) { peak = Math.max(peak, Math.abs(v)); sum += v * v; }
  const rms = Math.sqrt(sum / x.length), db = (e) => Math.round(10 * Math.log10(e / total + 1e-12) * 10) / 10;
  const r = { rms, peak, crest: Math.round(20 * Math.log10(peak / rms) * 10) / 10, brightness: Math.round(w / total), bands: Object.fromEntries(BANDS.map((f, i) => [f + ' Hz', db(bands[i])])) };
  if (cycleHz > 0) {
    // Strength of each engine order (times per crank turn) and how much is noise between them.
    r.orders = {}; const at = (f) => { let m = 0; const c = f / hz; for (let i = Math.max(1, Math.floor(c - 1.5)); i <= c + 1.5 && i < s.length; i++) m = Math.max(m, s[i]); return m; };
    let best = 0; const list = []; for (let k = 1; k <= 32; k++) { const e = at(k * cycleHz); list.push([k / 2, e]); best = Math.max(best, e); }
    for (const [k, e] of list) r.orders['x' + k] = Math.round(10 * Math.log10(e / best + 1e-12));
  }
  return r;
}

export function wav(channels, fs) {
  const c = Array.isArray(channels) ? channels : [channels], n = c[0].length, size = n * c.length * 2, b = new ArrayBuffer(44 + size), v = new DataView(b);
  const say = (at, t) => { for (let i = 0; i < t.length; i++) v.setUint8(at + i, t.charCodeAt(i)); };
  say(0, 'RIFF'); v.setUint32(4, 36 + size, true); say(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, c.length, true); v.setUint32(24, fs, true); v.setUint32(28, fs * c.length * 2, true); v.setUint16(32, c.length * 2, true); v.setUint16(34, 16, true); say(36, 'data'); v.setUint32(40, size, true);
  let at = 44; for (let i = 0; i < n; i++) for (const ch of c) { v.setInt16(at, Math.max(-32768, Math.min(32767, Math.round(ch[i] * 32767))), true); at += 2; }
  return new Uint8Array(b);
}

// Reads WAV files: 8 to 32 bit and float, any number of channels, mixed to one.
export function readWav(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (i) => String.fromCharCode(v.getUint8(i), v.getUint8(i + 1), v.getUint8(i + 2), v.getUint8(i + 3));
  if (v.byteLength < 44 || tag(0) !== 'RIFF' || tag(8) !== 'WAVE') throw new Error('Not a WAV file');
  let fmt = null;
  for (let at = 12; at + 8 <= v.byteLength;) {
    const id = tag(at), size = v.getUint32(at + 4, true), d = at + 8;
    if (id === 'fmt ') { fmt = { kind: v.getUint16(d, true), ch: v.getUint16(d + 2, true), fs: v.getUint32(d + 4, true), bits: v.getUint16(d + 14, true) }; if (fmt.kind === 0xfffe) fmt.kind = v.getUint16(d + 24, true); }
    if (id === 'data' && fmt) {
      const step = fmt.bits / 8, n = Math.floor(Math.min(size, v.byteLength - d) / step / fmt.ch), x = new Float32Array(n);
      const get = fmt.kind === 3 ? (step === 8 ? (i) => v.getFloat64(i, true) : (i) => v.getFloat32(i, true)) : step === 1 ? (i) => (v.getUint8(i) - 128) / 128 : step === 2 ? (i) => v.getInt16(i, true) / 32768 : step === 3 ? (i) => (v.getUint8(i) | (v.getUint8(i + 1) << 8) | (v.getInt8(i + 2) << 16)) / 8388608 : step === 4 ? (i) => v.getInt32(i, true) / 2147483648 : null;
      if (!get || ![1, 3].includes(fmt.kind)) throw new Error('This kind of WAV file isn\'t supported');
      for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < fmt.ch; c++) s += get(d + (i * fmt.ch + c) * step); x[i] = s / fmt.ch; }
      return { x, fs: fmt.fs };
    }
    at = d + size + (size & 1);
  }
  throw new Error('The WAV file has no sound in it');
}

// To another sample rate or pitch: speed 2 is an octave up and half as long.
export function resample(x, speed) {
  const n = Math.max(1, Math.floor(x.length / speed)), y = new Float32Array(n), cut = Math.min(1, 1 / speed), half = Math.ceil(8 / cut);
  for (let i = 0; i < n; i++) {
    const p = i * speed, c = Math.floor(p); let s = 0, w = 0;
    for (let k = c - half + 1; k <= c + half; k++) { if (k < 0 || k >= x.length) continue; const d = (k - p) * cut, a = Math.PI * d, h = Math.abs(d) < 1e-9 ? 1 : Math.sin(a) / a * (0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, Math.abs(d) / 8))); s += x[k] * h; w += h; }
    y[i] = w ? s / w : 0;
  }
  return y;
}

// Never above 1, and hardly changes what stays below 0.6.
export const soften = (x) => x / Math.cbrt(1 + Math.abs(x * x * x));
