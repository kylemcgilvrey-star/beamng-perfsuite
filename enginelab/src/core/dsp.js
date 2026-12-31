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

const STEEP = 1.1;
// The throat of an exhaust. The growl above the firing note isn't there all the time: it rides on the pressure of each pulse, tears where the pulse is steep
// and is nearly gone between two of them, and no pulse is torn up like the last. In recordings of V8s at full throttle it swings two to three times as hard
// as sums of still pipes alone make it. much: 0 to 1. loop: set for a recording that comes round after so many samples, so that chance comes round with it.
// When a pipe resonates, nearly all of it is one bare note, which sounds like a synthesizer. Real ones keep at most about two thirds in one note: the crests of
// a loud wave run faster than its troughs and catch up with them, so it leaves the pipe steep and raspy, tears at the mouth and loses strength there.
// steep: 0 to 1, how bare the note is, from the shape of the wave (a sine is flat on top, pulses are not).
export class Throat {
  constructor(fs) { this.fs = fs; this.steep = 0; this.four = 1e-9; this.turn = 0; this.last = 0; this.late = Math.ceil(fs * 0.004); this.line = new Float32Array(1024); this.w = 0; this.much = 0; this.loop = 0; this.at = 0; this.a = this.b = this.c = 0; this.size = this.two = 1e-5; this.gust = this.gust1 = 0; this.seed = 48271; const k = (hz) => 1 - Math.exp(-2 * Math.PI * hz / fs); this.kl = k(230); this.kp = k(420); this.ks = k(5); this.kg = k(45); this.wide = 1 / Math.sqrt(this.kg / 2) * 0.8; }
  run(x) {
    if (!this.much) return x;
    const d = x - this.last, x2 = x * x, w = this.w = (this.w + 1) & 1023; this.last = x; this.line[w] = x;
    this.two += this.ks * (x2 - this.two); this.four += this.ks * (x2 * x2 - this.four); this.turn += this.ks * (d * d - this.turn);
    const shape = this.four / (this.two * this.two + 1e-12), bare = shape < 1.6 ? 1 : shape < 2.8 ? (2.8 - shape) / 1.2 : 0; this.steep += this.ks * (bare - this.steep); const s = this.steep * this.much;
    // Each point of the wave comes earlier the higher it is: by up to a seventh of a turn.
    let back = this.late; if (s > 0.01) { let k = this.line[(w - back) & 1023] / Math.sqrt(this.two + 1e-12); k = k > 1.6 ? 1.6 : k < -1.6 ? -1.6 : k; back -= Math.max(-back + 2, Math.min(back - 2, s * STEEP * k * Math.sqrt(this.two / (this.turn + 1e-14)))); }
    const whole = back | 0, bit = back - whole, y0 = this.line[(w - whole) & 1023]; x = (y0 + bit * (this.line[(w - whole - 1) & 1023] - y0)) * (1 - 0.45 * s);
    this.a += this.kl * (x - this.a); this.b += this.kl * (this.a - this.b); const low = this.b, rest = x - low; // the body of the note, and what growls on top of it
    this.c += this.kp * (x - this.c); const p = this.c; this.size += this.ks * (p * p - this.size);
    let r; if (this.loop) { const h = Math.sin(this.at * 12.9898 + 4.1) * 43758.5453; r = (h - Math.floor(h)) * 2 - 1; if (++this.at === this.loop) this.at = 0; } else { this.seed = (this.seed * 16807) % 2147483647; r = this.seed / 1073741823.5 - 1; } this.gust1 += this.kg * (r - this.gust1); this.gust += this.kg * (this.gust1 - this.gust);
    const at = p / Math.sqrt(this.size + 1e-9), m = this.much; let g = 1 + m * (0.95 * at + this.gust * this.wide * (2.4 + 2 * s)); g = g < 0.12 ? 0.12 : g > 3.2 ? 3.2 : g;
    return low * (1 + 0.25 * m) + rest * g * (1 + 0.35 * m);
  }
}

// The last thing before the loudspeaker: it keeps the sound below full scale without pressing the beats flat. A limiter that lets go between two beats
// turns every one of them down and the engine sounds squashed. This one does what a person at a recording desk does: it turns the whole take down at
// once when it gets too loud, and brings it back over seconds. Every beat keeps its height against the others. Peaks a little over the top are rounded off.
export class Desk {
  constructor(fs) { this.fs = fs; this.n = Math.round(fs * 0.004); this.l = new Float32Array(this.n); this.r = new Float32Array(this.n); this.i = 0; this.gain = 1; this.goal = 1; this.held = 0; this.mean = 0; this.slow = 1 - Math.exp(-1 / (fs * 0.25)); this.down = 1 - Math.exp(-1 / (fs * 0.0011)); this.up = 1 - Math.exp(-1 / (fs * 2.2)); }
  // Writes both sides into this.a and this.b.
  run(l, r) {
    const p = Math.max(Math.abs(l), Math.abs(r)), most = 1.35; // so much is rounded off: 3 dB
    if (p * this.goal > most) { this.goal = most / p; this.held = this.fs * 0.35; } else if (this.held > 0) this.held--; else this.goal += (1 - this.goal) * this.up;
    // An even roar without high peaks would be squared off all the time. It is turned down as a whole instead, over a quarter of a second, and keeps its shape.
    this.mean += ((l * l + r * r) / 2 - this.mean) * this.slow; const calm = this.mean > 0.07 ? Math.sqrt(0.07 / this.mean) : 1, goal = calm < this.goal ? calm : this.goal;
    this.gain += (goal - this.gain) * (goal < this.gain ? this.down : 0.002);
    const i = this.i, a = this.l[i] * this.gain, b = this.r[i] * this.gain; this.l[i] = l; this.r[i] = r; this.i = i + 1 === this.n ? 0 : i + 1; this.a = round(a); this.b = round(b);
  }
}
// Straight up to 0.7, then bends over, and never goes above 0.98.
const round = (x) => { const a = x < 0 ? -x : x; if (a <= 0.7) return x; const y = 0.7 + 0.28 * Math.tanh((a - 0.7) / 0.28); return x < 0 ? -y : y; };

// The channel of the mixer: low, mid, high, drive and level of one part of the engine.
export class Strip {
  constructor(fs) { this.fs = fs; this.l = new Biquad(); this.m = new Biquad(); this.h = new Biquad(); this.dc = new Biquad().high(18, 0.707, fs); this.deep = new Biquad(); this.throat = new Throat(fs); this.sub = new Biquad().high(24, 0.707, fs); this.set({}); }
  set({ level = 0, low = 0, mid = 0, midHz = 700, high = 0, drive = 0, depth = 0, throat = 0 }) {
    // The ground next to a tail pipe throws the low tones back in step with the pipe, so they are twice as strong there as in free air.
    this.throat.much = throat / 100; this.depth = depth; this.deep.shelf(150, depth, this.fs, false);
    this.gain = level <= -40 ? 0 : 10 ** (level / 20); this.drive = drive; this.flat = !low && !mid && !high;
    this.l.shelf(140, low, this.fs, false); this.m.peak(midHz, 0.9, mid, this.fs); this.h.shelf(3200, high, this.fs, true);
    this.push = 1 + 9 * drive * drive; this.back = 1 / (1 + 2.2 * drive);
  }
  // x is about 0.2 on average when loud.
  run(x) {
    x = this.dc.run(x); if (this.throat.much) x = this.sub.run(this.throat.run(x)); // tearing leaves a slow rumble nobody hears, which only takes up room
    if (this.depth) x = this.deep.run(x);
    if (!this.flat) x = this.h.run(this.m.run(this.l.run(x)));
    if (this.drive > 0) { const y = x * this.push + 0.08 * this.drive; x = (y / (1 + Math.abs(y)) * 1.6 - 0.08 * this.drive) * this.back; }
    return x * this.gain;
  }
}

// Two tail pipes as somebody hears them who doesn't stand exactly in the middle.
// Added up as they are, whatever one bank does against the other cancels out, and with it the burble and all that a crossover changes.
// Two chains of all-pass filters put a quarter turn between the sides at every frequency, so both what they share and what they don't is heard.
const QUARTER = [[0.6923878, 0.9360654322959, 0.988229522686, 0.9987488452737], [0.4021921162426, 0.856171088242, 0.9722909545651, 0.9952884791278]].map((c) => c.map((a) => a * a));
export class Sides {
  constructor() { this.z = [0, 1].map(() => Array.from({ length: 4 }, () => new Float64Array(4))); this.late = 0; this.left = 0; this.right = 0; }
  chain(k, x) { for (let i = 0; i < 4; i++) { const z = this.z[k][i], y = QUARTER[k][i] * (x + z[3]) - z[1]; z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y; x = y; } return x; }
  run(l, r) { this.left = this.late; this.late = this.chain(0, l); this.right = this.chain(1, r); }
}

// From pascals to something a loudspeaker can play. range 1 keeps the real difference between idle and full throttle, 0 most of it away.
// Sets the volume, so that idle can be heard and full throttle doesn't hurt.
// It goes by how loud the bare engine is, without its exhaust. So a silencer takes away from the exhaust and nothing else changes.
export class Loudness {
  constructor() { this.fast = 0; this.top = 1; this.gain = 0; this.tame = 1; }
  // heard and bare: the loudest this engine gets, in pascals, as it is and without an exhaust.
  tune({ heard, bare, tips = 0 }) {
    this.top = Math.max(bare, 0.1);
    // An engine that is quiet as it is stays quieter than an open one, though not by as much as it really is.
    this.level = 0.2 / Math.max(heard, 0.1) * Math.max(0.35, Math.min(1, (heard / 25) ** 0.4));
    // An open exhaust fitted to a quiet engine would drown everything. So the exhaust is held back by half of what it is too loud, always by the same: if that
    // came and went with the pedal, full throttle would hardly be louder than cruising.
    const over = tips * this.level / 0.26; this.tame = over > 1 ? over ** -0.5 : 1;
  }
  // It follows a rise at once and a fall slowly: the beats of a chopping idle and the drop when one lifts off are meant to be heard.
  // energy: mean square of the bare engine now. seconds: how long this block is. range: 1 is as it really is.
  update(energy, seconds, range) {
    this.fast += (energy - this.fast) * (1 - Math.exp(-seconds / (energy > this.fast ? 0.06 : 1.5)));
    // Even at 0 a quarter of the real difference stays, or idling would be as loud as full throttle.
    // Only what is very quiet even so comes up further, up to 7 dB, or nobody hears the lope of a silenced idle.
    const x = Math.max(Math.sqrt(this.fast) / this.top, 1e-3), low = x < 0.12 && range < 0.95 ? Math.min(2.2, (0.12 / x) ** 0.6) : 1;
    return this.gain = this.level * low * x ** ((range - 1) * 0.72);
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
