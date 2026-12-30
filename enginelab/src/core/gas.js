// Pipes full of gas. The sums are done in gas/gas.ts, compiled to WebAssembly; here is what a pipe is and what happens at its ends.
//
// What arrives at an end is a wave. J is twice its height: with Z = c / area, the pressure at the end is J - Z * m when m kg/s leave the pipe there.
// Pressures here are above the air outside, in pascals.
import code from './gas.wasm.js';
import { P0, T0, SIGMA } from './air.js';

const REF = 101325, R = 287, PI = Math.PI, MAX = 6144, LOW = -96000; // hardly anything left
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
let made = null;
const module = () => (made ||= new WebAssembly.Module(typeof Buffer !== 'undefined' ? Buffer.from(code, 'base64') : (() => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', back = new Uint8Array(128); for (let i = 0; i < 64; i++) back[A.charCodeAt(i)] = i; const n = code.replace(/=+$/, '').length, out = new Uint8Array(n * 3 >> 2); let bits = 0, held = 0, at = 0; for (let i = 0; i < n; i++) { held = (held << 6 | back[code.charCodeAt(i)]) & 0xffffff; bits += 6; if (bits >= 8) { bits -= 8; out[at++] = held >> bits & 255; } } return out; })()));

// kind: what decides how coarse its slices may be. fast: the highest speed a wave is likely to reach in it, m/s.
export class Pipe {
  constructor(length, dia, { to = dia, fast = 850, g = 0.33, rough = 0.02, bends = 0, drag = 0, still = 0 } = {}) {
    this.L = length; this.d = dia; this.dF = to; this.S = PI / 4 * dia * dia; this.SF = PI / 4 * to * to; this.fast = fast; this.g = g; this.rough = rough; this.bends = bends; this.drag = drag; this.still = still;
    // What is seen at both ends: B is where it begins, F where it leads to. All fields from the start, or it gets slow.
    this.outF = 0; this.outB = 0; this.ZF = 1; this.ZB = 1; this.rhoF = 1.2; this.rhoB = 1.2; this.TF = 300; this.TB = 300; this.hF = 3e5; this.hB = 3e5; this.uF = 0; this.uB = 0; this.pF = 0; this.pB = 0; this.mF = 0; this.mB = 0;
    this.T = 0; this.c = 340; this.rho = 1.2; this.at = 0; this.n = 0; this.i = 0; this.wallT = 0; this.thick = 0.0015; this.metal = null; this.cover = 1; this.K = 0; this.up = []; this.share = 0; this.split = 1; this.dead = false; this.main = false; this.flow = 0; this.ohm = 0; this.name = '';
  }
}

export class Gas {
  constructor(fs, fine = 1) {
    this.fs = fs; this.fine = fine; const X = this.X = new WebAssembly.Instance(module(), {}).exports, B = X.memory.buffer;
    for (const n of ['r', 'm', 'e', 'u', 'p', 'k', 'g', 'a', 'al', 'rub', 'drag', 'hot', 'film', 'still', 'q', 'h', 'ig', 'ka', 'stir']) this[n] = new Float32Array(B, X[n].value, MAX);
    this.table = new Int32Array(B, X.pipes.value, 640); this.inn = new Float32Array(B, X.inn.value, 1280); this.out = new Float32Array(B, X.out.value, 2560); this.pipes = []; this.pairs = []; this.dP = 0;
  }
  // Takes a new set of pipes. Where the old one had the same, the gas and the heat in it stay.
  lay(pipes, pairs, warm) {
    const old = this.pipes.map((p) => ({ n: p.n, name: p.name, T: Float32Array.from({ length: p.n }, (_, j) => this.hot[p.at + j]), v: ['r', 'u', 'p'].map((f) => this[f].slice(p.at, p.at + p.n)) })), by = new Map(old.map((o) => [o.name, o])), dt = 1 / this.fs;
    this.dP = P0 - REF; this.pipes = pipes; this.pairs = pairs; let at = 8;
    pipes.forEach((p, i) => {
      const dx = p.fast * dt / this.fine; p.n = Math.max(4, Math.floor(p.L / dx)); if (at + p.n + 8 > MAX) p.n = 4; p.i = i; p.at = at; at += p.n + 8;
    });
    for (const [a, b] of pairs) b.n = a.n; // a tube and the box around it are cut alike. The box comes last, so there is room.
    at = 8; for (const p of pipes) { p.at = at; at += p.n + 8; } this.used = at;
    for (const p of pipes) {
      const dx = p.L / p.n, was = by.get(p.name), lam = 0.25 / Math.log10(p.rough / 1000 / (3.7 * p.d) + 0.0006) ** 2; p.parts = Math.max(1, Math.ceil(p.fast * dt / dx - 0.01)); this.table.set([p.at, p.n, p.parts, 0], p.i * 4);
      for (let j = -4; j < p.n + 4; j++) {
        const x = clamp((j + 0.5) / p.n, 0, 1), f = clamp(j / p.n, 0, 1), wide = (y) => ((p.d + (p.dF - p.d) * y) / p.d) ** 2, q = p.at + j, d = p.d + (p.dF - p.d) * x;
        this.k[q] = dt / dx; this.g[q] = p.g; this.a[q] = (wide(clamp(f, 0, 1)) + wide(clamp((j + 1) / p.n, 0, 1))) / 2; this.al[q] = wide(f); this.film[q] = 4 / d; this.rub[q] = lam / (2 * d) + p.bends / 2; this.drag[q] = p.drag; this.still[q] = 0.05 * 3.66 / d + p.still; this.q[q] = this.h[q] = 0; this.ig[q] = 1 / p.g; this.ka[q] = this.k[q] / this.a[q]; this.stir[q] = this.rub[q] * 2400 / this.film[q];
        let T, wall, u = 0, pr = this.dP; const z = was && Math.min(was.n - 1, Math.max(0, x * was.n - 0.5)), z0 = Math.floor(z), zf = z - z0, get = (v) => v[z0] * (1 - zf) + v[Math.min(was.n - 1, z0 + 1)] * zf;
        if (was) { wall = get(was.T); pr = get(was.v[2]); u = get(was.v[1]); T = (REF + pr) / (R * get(was.v[0])); if (!(T > 150)) { T = wall; u = 0; pr = this.dP; } } else { T = warm.gas(p); wall = warm.wall(p); }
        this.hot[q] = wall; const r = this.r[q] = (REF + pr) / (R * T); this.u[q] = u; this.p[q] = pr; this.m[q] = r * u; this.e[q] = pr / p.g + 0.5 * r * u * u;
      }
      this.out.set([this.p[p.at], this.r[p.at], 1, 1, this.u[p.at], this.p[p.at]], p.i * 16); // until the first step
    }
    this.X.setPipes(pipes.length); this.look(); for (const p of pipes) { this.near(p, 0, p.outB * 2, p.TB); this.far(p, 0, p.outF * 2, p.TF); }
    if (!old.length || true) { this.offerAll(); }
  }
  offerAll() { this.X.offers(1 / this.fs); this.read(); for (const p of this.pipes) { this.near(p, 0, 2 * p.outB, p.TB); this.far(p, 0, 2 * p.outF, p.TF); } }
  // What the ends offer now.
  read() {
    const o = this.out, dP = this.dP, l = this.pipes;
    for (let i = 0; i < l.length; i++) {
      const p = l[i], b = i * 16, f = b + 8, cp = p.g + 1;
      p.outB = 0.5 * (o[b] - dP); p.rhoB = o[b + 1]; p.ZB = o[b + 2] / p.S; p.TB = o[b + 3]; p.uB = o[b + 4]; p.pB = o[b + 5] - dP; p.hB = cp / p.g * R * p.TB + 0.5 * p.uB * p.uB;
      p.outF = 0.5 * (o[f] - dP); p.rhoF = o[f + 1]; p.ZF = o[f + 2] / p.SF; p.TF = o[f + 3]; p.uF = o[f + 4]; p.pF = o[f + 5] - dP; p.hF = cp / p.g * R * p.TF + 0.5 * p.uF * p.uF;
    }
  }
  // m kg/s flow through the end, along the pipe, at pressure pr. h: what a kilogram that comes in from outside brings along, J/kg.
  near(p, m, pr, h) { const q = p.i * 8, f = m / p.S, inside = m < 0, P = inside ? Math.max(LOW, pr + this.dP) : this.push(2 * p.outB, p.ZB * p.S, p.rhoB, f, p.g, h), rho = inside ? p.rhoB : (REF + P) * (p.g + 1) / (p.g * h); p.mB = m; this.inn[q] = f; this.inn[q + 1] = P + f * f / rho; this.inn[q + 2] = f * (inside ? p.hB : h); }
  far(p, m, pr, h) { const q = p.i * 8 + 4, wide = p.SF / p.S, f = m / p.SF, inside = m >= 0, P = inside ? Math.max(LOW, pr + this.dP) : this.push(2 * p.outF, p.ZF * p.SF, p.rhoF, -f, p.g, h), rho = inside ? p.rhoF : (REF + P) * (p.g + 1) / (p.g * h); p.mF = m; this.inn[q] = f * wide; this.inn[q + 1] = (P + f * f / rho) * wide; this.inn[q + 2] = f * wide * (inside ? p.hF : h); }
  // The pressure at an end through which f kg/s per m² come in: they have to push on what is there, at the speed they need at that pressure. But not faster
  // than sound: then the pressure rises until they fit through.
  push(J, c, r, f, g, h) { const A = J + this.dP + REF, B = r * c * f * h * g / (g + 1), sonic = f * Math.sqrt(2 * g * h / (g + 2)) / (g + 1); return Math.max(0.5 * (A + Math.sqrt(A * A + 4 * B)), sonic, REF + LOW) - REF; }
  step() { const dt = 1 / this.fs; for (const x of this.pairs) this.X.holes(x[0].at, x[1].at, x[0].n, x[2], x[0].S, x[1].S, dt); this.X.step(dt); this.read(); }
  // Fire in a pipe: heat, in joules, spread over its first slices.
  burn(p, Q, share = 0.5) { const n = Math.max(2, Math.round(p.n * share)), each = Q / (n * p.L / p.n * p.S); for (let j = p.at; j < p.at + n; j++) { const T = (REF + this.p[j]) / (R * this.r[j]), y = each * Math.max(0, Math.min(1, (2800 - T) / 500)) /* no flame gets hotter than that */; this.e[j] += y / this.a[j]; this.p[j] += p.g * y / this.a[j]; } }

  look() { for (const p of this.pipes) { let T = 0, mid = 0; for (let j = p.at; j < p.at + p.n; j++) { T += (REF + this.p[j]) / (R * this.r[j]); mid += Math.sqrt((p.g + 1) * (REF + this.p[j]) / this.r[j]); } p.T = T / p.n; p.c = mid / p.n; p.rho = P0 / (R * p.T); } }
  // A few times a second: the walls take up the heat the gas left there and pass it on to the air under the car.
  walls(time, faster = 1) {
    if (!(time > 0)) return; const Ta = T0, step = time * faster;
    for (const p of this.pipes) { let sum = 0; if (p.metal) { const lose = 18 * p.cover, glow = p.metal.glow * SIGMA * p.cover, C = p.metal.rho * p.thick * p.metal.c;
      for (let j = p.at; j < p.at + p.n; j++) { const h = this.h[j] / time, T = this.hot[j], net = this.q[j] / time - lose * (T - Ta) - glow * (T ** 4 - Ta ** 4); this.hot[j] = clamp(T + net * step / (C + (h + lose + 4 * glow * T ** 3) * step), 200, 1500); } }
      for (let j = p.at; j < p.at + p.n; j++) { sum += this.hot[j]; this.q[j] = this.h[j] = 0; } p.wallT = sum / p.n; }
  }
  soak(T) { for (const p of this.pipes) { p.wallT = T; for (let j = p.at - 4; j < p.at + p.n + 4; j++) this.hot[j] = T; } }
  get ok() { let s = 0; for (const p of this.pipes) s += this.p[p.at] + this.p[p.at + p.n - 1]; return Number.isFinite(s); }
}

// Flow from J1 behind Z1 to J2 behind Z2 (both twice the arriving waves), with a loss that grows with the square of the flow. forth, back: that loss in
// Pa/(kg/s)², for each direction. Below zero the pipe widens gently and gives pressure back.
export function through(J1, J2, Z, forth, back) { const d = J1 - J2, C = d > 0 ? forth : back, x = Math.abs(d); if (Math.abs(C) * x < 1e-6 * Z * Z) return d / Z; const root = Math.sqrt(Math.max(0.16 * Z * Z, Z * Z + 4 * C * x)); return (d > 0 ? 2 : -2) * x / (Z + root); }
// The two losses where area A meets area B (Borda and Carnot), with K more of the faster side's own pressure.
export function losses(A, B, rho, K = 0) { const a = 1 / A, b = 1 / B, n = Math.max(a, b), wide = (a - b) ** 2, tight = 0.4 * Math.abs(a - b) * n, k = K * n * n, half = 0.5 / rho; return [half * (b * b - a * a + (a > b ? wide : tight) + k), half * (a * a - b * b + (b > a ? wide : tight) + k)]; }
