// Pipes full of gas. The sums are done in gas/gas.ts, compiled to WebAssembly; here is what a pipe is and what happens at its ends.
//
// What arrives at an end is a wave. J is twice its height: with Z = c / area, the pressure at the end is J - Z * m when m kg/s leave the pipe there.
// Pressures here are above the air outside, in pascals.
import code from './gas.wasm.js';
import { P0, T0, SIGMA } from './air.js';

const REF = 101325, R = 287, PI = Math.PI, MAX = 8192, LOW = -96000; // hardly anything left
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const MOST = 256, ROW = 516, NONE = new Float32Array(ROW * 7); // as in gas.c
let made = null;
const module = () => (made ||= new WebAssembly.Module(typeof Buffer !== 'undefined' ? Buffer.from(code, 'base64') : (() => { const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/', back = new Uint8Array(128); for (let i = 0; i < 64; i++) back[A.charCodeAt(i)] = i; const n = code.replace(/=+$/, '').length, out = new Uint8Array(n * 3 >> 2); let bits = 0, held = 0, at = 0; for (let i = 0; i < n; i++) { held = (held << 6 | back[code.charCodeAt(i)]) & 0xffffff; bits += 6; if (bits >= 8) { bits -= 8; out[at++] = held >> bits & 255; } } return out; })()));

// kind: what decides how coarse its slices may be. fast: the highest speed a wave is likely to reach in it, m/s.
export class Pipe {
  constructor(length, dia, { to = dia, fast = 850, g = 0.33, rough = 0.02, bends = 0, drag = 0, still = 0 } = {}) {
    this.L = length; this.d = dia; this.dF = to; this.S = PI / 4 * dia * dia; this.SF = PI / 4 * to * to; this.fast = fast; this.g = g; this.rough = rough; this.bends = bends; this.drag = drag; this.still = still;
    // What is seen at both ends: B is where it begins, F where it leads to. All fields from the start, or it gets slow.
    // Its ends lie in E, where the solver leaves them: a row for each value, B at b and F right after it.
    this.E = NONE; this.b = 0;
    this.T = 0; this.c = 340; this.rho = 1.2; this.at = 0; this.n = 0; this.i = 0; this.wallT = 0; this.thick = 0.0015; this.metal = null; this.cover = 1; this.K = 0; this.up = []; this.share = 0; this.split = 1; this.dead = false; this.main = false; this.flow = 0; this.ohm = 0; this.name = '';
  }
  // Height of the wave that arrives, impedance, density, temperature, enthalpy, speed, pressure.
  get outB() { return this.E[this.b]; } get ZB() { return this.E[this.b + ROW]; } get rhoB() { return this.E[this.b + ROW * 2]; } get TB() { return this.E[this.b + ROW * 3]; } get hB() { return this.E[this.b + ROW * 4]; } get uB() { return this.E[this.b + ROW * 5]; } get pB() { return this.E[this.b + ROW * 6]; }
  get outF() { return this.E[this.b + 1]; } get ZF() { return this.E[this.b + ROW + 1]; } get rhoF() { return this.E[this.b + ROW * 2 + 1]; } get TF() { return this.E[this.b + ROW * 3 + 1]; } get hF() { return this.E[this.b + ROW * 4 + 1]; } get uF() { return this.E[this.b + ROW * 5 + 1]; } get pF() { return this.E[this.b + ROW * 6 + 1]; }
}

// The numbers of a cylinder of a four-stroke, which lie in the solver's memory in this order (gas.c), and the gas that gathers unburnt behind it.
const FIELDS = 'own force late fire bank m T burnt fuel p V phi xb dur start heat on spark inject pr Tr knocked pitch back flowOut lastP ring gone rang retard hc ready t I pre burnFuel lambda newAir newFuel backX backF outX outF mb me grab rate half guess slow slow0 kT kp stir rho0 airWas pot quick gap early'.split(' ');
export class Cylinder { constructor(rows, i, values) { this.rows = rows; this.i = i * 64; for (const k of FIELDS) this[k] = 0; Object.assign(this, values); } }
FIELDS.forEach((k, n) => Object.defineProperty(Cylinder.prototype, k, { get() { return this.rows[this.i + n]; }, set(v) { this.rows[this.i + n] = v; } }));
export class Pocket { constructor(rows, i, pipe) { this.rows = rows; this.i = i * 2; this.left = 0; this.pipe = pipe; this.fuel = this.air = 0; this.age = this.rise = this.fall = this.peak = 0; } get fuel() { return this.rows[this.i]; } set fuel(v) { this.rows[this.i] = v; } get air() { return this.rows[this.i + 1]; } set air(v) { this.rows[this.i + 1] = v; } }
// Places of the numbers in plan and dial, as in gas.c.
export const DIAL = Object.fromEntries('ANGLE TURN DT SHIFT CAM COOLED INSIDE AIR SPEED WALL COLD RPM HIT GONE TORQUE SLAM TICK RINGING AFTER FRONT PEAK KNOCK EGT EGTM BACK HISS INTO HEAT BLOW_A BLOW_B BLOW_C BRAKE'.split(' ').map((k, i) => [k, i]));

export class Gas {
  constructor(fs, fine = 1) {
    this.fs = fs; this.fine = fine; this.slack = true; const X = this.X = new WebAssembly.Instance(module(), { m: Math }).exports, B = X.memory.buffer;
    for (const n of ['r', 'm', 'e', 'u', 'p', 'k', 'g', 'a', 'al', 'rub', 'drag', 'hot', 'film', 'still', 'q', 'h', 'ig', 'ka', 'stir']) this[n] = new Float32Array(B, X[n].value, MAX);
    this.table = new Int32Array(B, X.pipes.value, MOST * 4); this.ends = new Float32Array(B, X.ends.value, ROW * 7); this.give = new Float32Array(B, X.give.value, ROW * 3); this.geo = new Float32Array(B, X.geo.value, ROW * 4); this.pipes = []; this.pairs = []; this.dP = 0;
    const D = (n, l) => new Float64Array(B, X[n].value, l); this.cyls = D('cyls', 1024); this.pots = D('pots', 32); this.lifts = D('lifts', 5776); this.plan = D('plan', 24); this.dial = D('dial', 40); this.reach = D('reach', 16); this.seed = new Uint32Array(B, X.seed.value, 1); this.event = new Int32Array(B, X.event.value, 16); this.cylPipes = new Int32Array(B, X.cylPipes.value, 32);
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
      const dx = p.L / p.n, was = by.get(p.name), lam = 0.25 / Math.log10(p.rough / 1000 / (3.7 * p.d) + 0.0006) ** 2; p.parts = Math.max(1, Math.ceil(p.fast * dt / dx - 0.01)); [p.S, p.SF].forEach((S, s) => [S, S / p.S, s ? -1 : 1, p.g].forEach((v, x) => { this.geo[x * ROW + p.i * 2 + s] = v; }));
      // Thick slices need no step for every sample. How many samples it may wait: until its fastest wave has crossed one.
      p.every = this.slack ? clamp(Math.floor(dx / (p.fast * dt) + 0.02), 1, 4) : 1; this.table.set([p.at, p.n, p.parts, p.every], p.i * 4);
      for (let j = -4; j < p.n + 4; j++) {
        const x = clamp((j + 0.5) / p.n, 0, 1), f = clamp(j / p.n, 0, 1), wide = (y) => ((p.d + (p.dF - p.d) * y) / p.d) ** 2, q = p.at + j, d = p.d + (p.dF - p.d) * x;
        this.k[q] = dt / dx; this.g[q] = p.g; this.a[q] = (wide(clamp(f, 0, 1)) + wide(clamp((j + 1) / p.n, 0, 1))) / 2; this.al[q] = wide(f); this.film[q] = 4 / d; this.rub[q] = lam / (2 * d) + p.bends / 2; this.drag[q] = p.drag; this.still[q] = 0.05 * 3.66 / d + p.still; this.q[q] = this.h[q] = 0; this.ig[q] = 1 / p.g; this.ka[q] = this.k[q] / this.a[q]; this.stir[q] = this.rub[q] * 2400 / this.film[q];
        let T, wall, u = 0, pr = this.dP; const z = was && Math.min(was.n - 1, Math.max(0, x * was.n - 0.5)), z0 = Math.floor(z), zf = z - z0, get = (v) => v[z0] * (1 - zf) + v[Math.min(was.n - 1, z0 + 1)] * zf;
        if (was) { wall = get(was.T); pr = get(was.v[2]); u = get(was.v[1]); T = (REF + pr) / (R * get(was.v[0])); if (!(T > 150)) { T = wall; u = 0; pr = this.dP; } } else { T = warm.gas(p); wall = warm.wall(p); }
        this.hot[q] = wall; const r = this.r[q] = (REF + pr) / (R * T); this.u[q] = u; this.p[q] = pr; this.m[q] = r * u; this.e[q] = pr / p.g + 0.5 * r * u * u;
      }
      p.E = this.ends; p.b = p.i * 2;
    }
    // four ends are worked on at once: the last ones are never empty
    for (let q = pipes.length * 2; q < pipes.length * 2 + 4; q++) for (let x = 0; x < 4; x++) this.geo[x * ROW + q] = [1, 1, 1, 0.33][x];
    const X = this.X, tie = new Int32Array(X.memory.buffer, X.pairs.value, 64), holes = new Float32Array(X.memory.buffer, X.open_.value, 64); pairs.forEach(([a, b, size], i) => { tie.set([a.i, b.i], i * 2); holes[i] = size; b.every = a.every = Math.min(a.every, b.every); for (const p of [a, b]) this.table[p.i * 4 + 3] = p.every; });
    X.setPairs(pairs.length); X.setPipes(pipes.length, this.dP); this.look(); X.offers(); for (const p of pipes) { this.near(p, 0, 2 * p.outB, p.TB); this.far(p, 0, 2 * p.outF, p.TF); }
  }
  // Takes the joints, the closed ends and the open ones. nodes() works out what flows through all of them. Each gets its place in the solver's memory: at.
  join(series, meets, shut, tips) {
    const X = this.X, B = X.memory.buffer, I = (n, l) => new Int32Array(B, X[n].value, l), D = (n, l) => new Float64Array(B, X[n].value, l);
    const s = I('series', MOST * 2), sN = D('seriesN', MOST * 2), m = I('meets', 1536), mN = D('meetN', 512), t = I('tips', 32); this.tipN = D('tipN', 128);
    if (series.length > MOST || meets.length > 64 || shut.length > MOST || tips.length > 32) throw new Error('Too many pipes');
    series.forEach((n, i) => { s.set([n.a.i, n.b.i], i * 2); sN.set([n.K, 0], i * 2); });
    meets.forEach((n, i) => { m.set([n.ins.length, n.outs.length, ...n.ins.map((p) => p.i), ...n.outs.map((p) => p.i)], i * 24); mN.set([0, 9e5, 1e4, n.V, n.strict ? 1 : 0, 0, 0, 0], i * 8); });
    I('shut', MOST).set(shut); tips.forEach((n, i) => { t[i] = n.a.i; this.tipN.set([n.r, n.mL, n.m, 0], i * 4); n.at = i * 4; }); X.setNodes(series.length, meets.length, shut.length, tips.length);
  }
  nodes() { this.X.nodes(1 / this.fs, T0); }
  // m kg/s flow through the end, along the pipe, at pressure pr. h: what a kilogram that comes in from outside brings along, J/kg.
  near(p, m, pr, h) { const q = p.b, G = this.give; G[q] = m; G[q + ROW] = pr; G[q + ROW * 2] = h; }
  far(p, m, pr, h) { const q = p.b + 1, G = this.give; G[q] = m; G[q + ROW] = pr; G[q + ROW * 2] = h; }
  step() { this.X.step(1 / this.fs); }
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
