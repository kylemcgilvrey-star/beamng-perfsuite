// The engine itself, computed once per sound sample. The sound is not added on top: it is the gas leaving the pipes.
//
// Each cylinder is a volume of gas with a mass, a temperature and a mixture. The piston squeezes it, a flame burns through it, the walls cool it
// (Woschni) and it flows through the valves (compressible orifice flow, choked when it has to be). The gas in every pipe of the intake and the exhaust is
// computed slice by slice (gas.js): its mass, momentum and energy. Where pipes meet, widen or end, mass and pressure have to fit. So a header's length,
// a silencer's chambers or a cam's overlap change the torque and the sound through the same equations.
//
// Pressures in the pipes are in pascals above the air outside. Flows are in kg/s.
import { Biquad } from './dsp.js';
import { Charger, hasTurbo } from './boost.js';
import { P0, T0, breathe, outside, METALS, WRAP, wall } from './air.js';
import { Gas, Pipe, through, losses } from './gas.js';
import { missing, pace, raised, settled, tempo } from './cold.js';
import { isTwo, chambered, chamberVolume, powerValve, Ports } from './two.js';
import { layout, displacement, FUELS, DIESEL, INJECTION, injectionOf, twinPipes } from './spec.js';

const R = 287, G = 1.33, PI = Math.PI, RAD = PI / 180;
const SWIRL = 0.48; // how fast the eddies in the cylinder turn, against the mean speed of the piston
const SQUISH = 0.4; // a two-stroke head comes down to a millimetre from the piston all around: what the flame reaches last lies in there and stays cool
const TURBINE = 0.224; // the narrowest place of a turbine housing with A/R 0.8, against the area of its wheel
const wrap = (a) => ((a % 720) + 720) % 720;
// Did the crank go past angle x in this step?
const passed = (from, to, x) => (from <= to ? from < x && to >= x : from < x || to >= x);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// Flow through an opening of effective area a from pressure pu (absolute) at temperature t to pd < pu.
function orifice(pu, pd, t, a) {
  const r = pd / pu; if (!(r < 1) || pu <= 0) return 0;
  let f = 0.6847;
  if (r > 0.528) { const x = (r - 0.528) / 0.472; f *= Math.sqrt(1 - x * x); } // an ellipse is within 1% of the exact curve
  return a * pu / Math.sqrt(R * t) * f;
}

// Lift of a valve over 720 degrees as effective open area, in half degrees.
function valve(center, duration, lift, count, dia, flow) {
  const t = new Float64Array(1444), most = PI / 4 * dia * dia * 0.82;
  for (let i = 0; i <= 1440; i++) {
    let d = i / 2 - center; d -= 720 * Math.round(d / 720);
    const x = d / (duration / 2), l = Math.abs(x) < 1 ? lift * (1 - x * x) ** 2.3 : 0;
    t[i] = count * flow * Math.min(PI * dia * l, most) * (l > 0 ? 1 : 0);
  }
  return t;
}

// From 1 (late) to -0.6 (early).
const h0 = (gas, x) => { const load = clamp(gas * 2.5, 0, 1), pull = x < 0.45 ? -0.6 : x < 0.8 ? -0.6 * (0.8 - x) / 0.35 : 0; return (1 - load) * (x < 0.35 ? 1 : 0.4) + load * pull; };

// The most that fits through area A, from gas of density r that comes along at speed u; c is its speed of sound.
const choke = (r, u, c, A) => { const M = Math.min(1.2, Math.abs(u) / c), k = 1 + 0.165 * M * M; return 0.585 * r * k * k * k * Math.sqrt(k) * c * A; };
// Flow m into the near end of a pipe from a room at pressure P and temperature T, or out of it: never faster than sound.
const fits = (p, m, P, T) => clamp(m, -choke(p.rhoB, p.uB, p.ZB * p.S, p.S), 0.67 * P / Math.sqrt(R * T) * p.S);
// Where pipes meet: about as much room as the shortest pieces of them that a wave crosses in one step and a half.
const joint = (ins, outs) => { const l = [...ins, ...outs]; return { kind: 'meet', ins, outs, strict: false, push: 0, p: 0, h: 9e5, crit: 1e4, V: l.reduce((a, p) => a + p.S, 0) * Math.max(0.026, 0.3 * Math.max(...l.map((p) => p.d))) }; };
const SOAK = 0.8;
export const OUT = ['exhaustL', 'exhaustR', 'intake', 'mech', 'boost', 'pipe'];
const OIL = { thin: [0.97, 0.7], mid: [1, 1], thick: [1.03, 1.35], race: [1.06, 1.7] }; // what it costs warm, and how much more when cold
const CP = 1150, CPG = R * G / (G - 1), CPA = 1005; // of exhaust gas; the same in the pipes; of air

export class Engine {
  constructor(spec, fs = 48000, seed = 1, fine = 1) {
    this.fs = fs; this.dt = 1 / fs; this.seed = seed >>> 0 || 1;
    this.luck = 0x9e3779b9; // how each charge burns: apart from the hiss, so the same story can be told at another speed
    this.w = 0; this.crank = 0; this.rpm = 0; this.throttle = 0; this.pedal = 0;
    this.ignition = true; this.starter = false; this.launch = false;
    this.mode = 'free'; // free: the engine turns itself. hold: a brake keeps it at target. drive: it moves a car
    this.target = 2000; this.car = { v: 0, gear: 1, clutch: 0, mass: 1500, wheel: 0.33, ratios: [3.4, 2.1, 1.5, 1.15, 0.92, 0.75], final: 3.7, brake: 0, shift: 0 };
    this.out = new Float64Array(6); this.bare = 0; this.goneWas = 0; this.skinLow = 0; this.cold = 0; this.rub = 1; this.wallK = 440; this.idleGoal = spec.ecu.idle;
    this.learnt = 1; this.gas = new Gas(fs, fine); this.build(spec);
  }

  // How finely the pipes are cut: 1 is one slice for every step of a sound wave.
  detail(fine) { if (Math.abs(fine - this.gas.fine) < 0.01) return; this.gas.fine = fine; this.build(this.s); }
  get pb() { return this.charger.pb; }
  get boostT() { return this.charger.T; }
  get shaft() { return this.charger.hp?.w || 0; }
  rnd() { let x = this.seed; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; this.seed = x; return x / 4294967296; }
  both() { return this.rnd() * 2 - 1; }
  dice() { let x = this.luck; x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; this.luck = x; return x / 4294967296; }

  // Takes a new spec. The crank keeps turning, so a slider can be moved while the engine runs.
  build(s) {
    this.s = s; const o = outside(s.air); this.P0 = o.p; this.T0 = o.t; this.dry = o.dry; breathe(o.p, o.t);
    this.coolant ??= s.air.start === 'cold' ? o.t : s.air.coolant + 273;
    const old = this.cyl, fs = this.fs, mm = 1e-3;
    const lay = this.layout = layout(s), N = this.N = s.block.cylinders;
    this.edgeE = 1 - Math.exp(-1 / (0.08 * fs)); this.fuel = FUELS[s.fuel.type]; this.diesel = s.fuel.type === 'diesel'; this.inj = injectionOf(s); this.pump = DIESEL[s.fuel.dieselSystem];
    this.bore = s.block.bore * mm; this.r = s.block.stroke * mm / 2; this.rod = s.block.rod * mm;
    this.A = PI / 4 * this.bore ** 2; this.Vd = this.A * 2 * this.r; this.Vc = chamberVolume(s); this.two = isTwo(s); this.turnOf = this.two ? 360 : 720; const chamber = this.chamber = chambered(s);
    this.total = displacement(s); this.hb = 3.26 * Math.pow(this.bore, -0.2);
    const h = s.head, inC = 360 + h.lobeSeparation - h.camAdvance, exC = 360 - h.lobeSeparation - h.camAdvance;
    const cams = (more, lift) => ({
      in: valve(inC, h.intakeDuration + more, (h.intakeLift + lift) * mm, h.intakeValves, h.intakeValve * mm, h.flow),
      ex: valve(exC, h.exhaustDuration + more, (h.exhaustLift + lift) * mm, h.exhaustValves, h.exhaustValve * mm, h.flow * 0.95),
      inOpen: wrap(inC - (h.intakeDuration + more) / 2), inShut: wrap(inC + (h.intakeDuration + more) / 2), exShut: wrap(exC + (h.exhaustDuration + more) / 2),
    });
    this.cams = [cams(0, 0), cams(h.switchDuration, h.switchLift)]; this.cam = 0;

    // ---- cylinders
    this.banks = s.block.layout === 'I' ? 1 : 2;
    this.cyl = lay.cyl.map((c, i) => {
      const o = old && old.length === N ? old[i] : null;
      const odd = s.block.spread / 100, by = (x) => ((i * 0.618 + x) % 1) * 2 - 1, k = { own: 1 + odd * 1.4 * by(0.29), force: 1 + odd * 1.2 * (((i * 0.382 + 0.71) % 1) * 2 - 1), late: odd * 25 * by(0.83), fire: c.fire, bank: c.bank, m: 0, T: 400, burnt: 0, fuel: 0, p: P0, V: 0, phi: 0, xb: 1, dur: 50, start: 0, heat: 0, on: false, spark: true, inject: true, ivc: false, pr: P0, Tr: 350, knock: 0, knocked: false, pitch: 1, back: 0, flowOut: 0, flowIn: 0, lastP: P0, ring: 0, ringV: 0, gone: 0, amount: 1, retard: 0, hc: 0, ready: false, t: 0, I: 0, pre: 0, burnFuel: 0, lambda: 1, newAir: 0, newFuel: 0, backT: 400, backX: 0, backF: 0, outX: 0.9, outF: 0, pocket: null, mb: 0, me: 0, grab: 0, rate: 0, half: 0, guess: 0, slow: 1, slow0: 0.3, kT: 2, kp: -0.1, stir: 3, rho0: 1, inX: 0 };
      k.V = this.volume((this.crank - c.fire) * RAD); k.m = P0 * k.V / (R * 400);
      if (o) for (const x of ['m', 'T', 'burnt', 'fuel', 'back']) k[x] = o[x] * (x === 'm' || x === 'burnt' || x === 'fuel' ? Math.min(1, k.V / o.V) : 1);
      if (this.two) k.ports = new Ports(s, o?.ports);
      return k;
    });

    // ---- intake
    const I = s.intake;
    this.itb = I.type === 'itb' || I.type === 'slide';
    this.runners = this.cyl.map((c, i) => { const p = new Pipe(I.runnerLength * mm + 0.08, I.runnerDia * mm, { fast: 680, g: 0.4, rough: 0.08, bends: 0.5 / (I.runnerLength * mm + 0.08) }); p.name = 'runner' + i; p.metal = null; p.first = true; return p; });
    this.Vp = Math.max(I.plenum, 0.3) * 1e-3 * (I.type === 'carb' ? 0.7 : 1); this.pp = this.pp || 0; this.Tp = this.Tp || T0 + 10;
    this.throttleArea = 0.86 * PI / 4 * (I.throttle * mm) ** 2;
    // The way in: the mouth, the air box behind it and the duct to the throttle or the charger. An open filter is a short, wide mouth without a box.
    this.air = { was: undefined, lp: 0, a: 1 - Math.exp(-2 * PI * (1500 + 9000 * I.openness ** 2) / fs) };
    const open = I.openness, need = this.total * s.ecu.redline / (this.two ? 72 : 120) * (1 + (hasTurbo(s) || s.boost.type !== 'none' ? s.boost.psi / 14.7 : 0)), least = Math.sqrt(need / (45 + 25 * (1 - open)) * 4 / PI);
    const wide = Math.max(0.035, least * (1 + 0.9 * open)); this.box = { V: 1e-3 * (2 + this.total * 2200 * (1 - open)) + (this.itb ? 1.5 * this.total : 0), q: this.box?.q || 0, md: this.box?.md || 0, mm: this.box?.mm || 0, K: 0.5 + 1.2 * (1 - open) };
    this.mouth = new Pipe(0.09 + 0.42 * (1 - open), wide, { fast: 680, g: 0.4, rough: 0.05, bends: 0.6 * (1 - open) }); this.mouth.name = 'mouth';
    this.duct = new Pipe(0.12 + 0.3 * (1 - open), Math.max(wide, this.itb ? 0.06 : I.throttle * mm), { fast: 680, g: 0.4, rough: 0.05, bends: 0.5 }); this.duct.name = 'duct'; this.lips = { kind: 'tip', a: this.mouth, r: wide / 2, mL: 0, side: 0, n1: 0, n2: 0 };

    // ---- exhaust
    this.pipes = []; this.pairs = []; this.nodes = []; this.tips = []; this.shells = []; this.walls = [];
    const X = s.exhaust, V = s.block.layout === 'I' ? 1 : 2;
    let head = true; // still in the header, or in the pipes behind it
    const bends = X.bends * (X.bend === 'crush' ? 0.6 : 0.16) / Math.max(0.3, (X.pipeLength + X.tailLength) * mm);
    // way: extra for the gas inside: to (width at the far end), drag, still, fast.
    const pipe = (L, d, way = {}) => { const m = METALS[head ? X.headerMetal : X.metal], w = (head ? X.headerWall : X.wall) * mm, p = new Pipe(Math.max(L, 0.02), d, { fast: head ? 1150 : 850, rough: m.rough, bends: head ? 0.35 / Math.max(L, 0.2) : bends, ...way });
      p.thick = w; p.metal = m; p.cover = head ? WRAP[X.headerWrap] : 1; p.name = 'pipe' + this.pipes.length; this.pipes.push(p); return p; };
    const join = (from, to, K = 0) => { to.up.push(from); this.nodes.push({ kind: 'series', a: from, b: to, K, m: 0 }); };
    const meet = (ins, outs) => { const n = joint(ins, outs); for (const o of outs) { o.up.push(...ins); o.split = o.S / outs.reduce((a, x) => a + x.S, 0); } this.nodes.push(n); return n; };
    const tip = (from, bank, d) => this.tips.push({ kind: 'tip', a: from, bank, r: d / 2, mL: 0, m: 0, n1: 0, n2: 0, side: 0 });
    // Lengths differ in a fixed pattern, so the same engine always sounds the same.
    const uneven = (i, x = 0.13) => 1 + X.unequal / 100 * (((i * 0.618 + x) % 1) * 2 - 1);
    const log = X.header === 'log';
    this.primary = this.cyl.map((c, i) => chamber ? pipe(s.chamber.headerLength * mm, X.primaryDia * mm, { to: s.chamber.headerEnd * mm, bends: 1.2 }) : pipe((log ? 0.07 + 0.05 * (i >> (V - 1)) : X.primaryLength * mm * uneven(i)) + 0.06, X.primaryDia * mm));
    this.pockets = [];
    this.turbines = [];
    const banks = [], body = [];
    // An expansion chamber for each cylinder: a cone that widens in two stages, the belly, a cone that narrows and a thin way out.
    if (chamber) for (const [i, from] of this.primary.entries()) {
      const C = s.chamber, d0 = C.headerEnd * mm, d1 = C.bellyDia * mm, dm = d0 + (d1 - d0) * 0.44, cone = (at, L, a, b) => { const p = pipe(L * mm, a, { to: b, fast: 1000, bends: 0.25 }); join(at, p); body.push(p); return p; };
      let at = cone(from, C.diffuserLength * 0.52, d0, dm); at = cone(at, C.diffuserLength * 0.48, dm, d1); at = cone(at, C.bellyLength, d1, d1); at = cone(at, C.baffleLength, d1, C.stingerDia * mm); const out = pipe(C.stingerLength * mm, C.stingerDia * mm); join(at, out); banks.push(out);
      const pocket = { fuel: 0, air: 0, left: 0, pipe: from }; this.pockets.push(pocket); this.cyl[i].pocket = pocket;
    } else for (let b = 0; b < V; b++) {
      const mine = this.cyl.map((c, i) => i).filter((i) => this.cyl[i].bank === b);
      if (X.header === 'open') { for (const i of mine) { const pocket = { fuel: 0, air: 0, left: 0, pipe: this.primary[i] }; this.pockets.push(pocket); this.cyl[i].pocket = pocket; tip(this.primary[i], b, X.primaryDia * mm); } continue; }
      const coll = pipe(X.collectorLength * mm, X.collectorDia * mm, 0);
      if (X.header === 'pairs' && mine.length >= 4) {
        const sorted = [...mine].sort((a, c) => this.cyl[a].fire - this.cyl[c].fire), half = sorted.length >> 1, sec = [];
        for (let k = 0; k < half; k++) {
          const p = pipe((X.secondaryLength || X.primaryLength * 0.6) * mm * uneven(k + b * 3, 0.52), Math.min(X.collectorDia, X.primaryDia * 1.18) * mm, 0);
          meet([sorted[k], sorted[k + half], ...(k === 0 && sorted.length % 2 ? [sorted[sorted.length - 1]] : [])].map((i) => this.primary[i]), [p]); sec.push(p);
        }
        meet(sec, [coll]);
      } else meet(mine.map((i) => this.primary[i]), [coll]);
      const pocket = { fuel: 0, air: 0, left: 0, pipe: coll }; this.pockets.push(pocket);
      for (const i of mine) this.cyl[i].pocket = pocket;
      if (b === 1 && X.bankOffset > 0) { const way = pipe(X.bankOffset * mm, X.collectorDia * mm, 0); join(coll, way, 0.4); banks.push(way); } else banks.push(coll);
    }
    this.twin = V === 2 && !(chamber && N > 2) && (X.header === 'open' || (twinPipes(s) && X.crossover !== 'y')); // each bank has its own way out
    head = false; if (banks.length) this.system(s, banks, { pipe, join, meet, tip, mm });
    // The walls that move when the gas inside them pulses: what one hears beside the car and under it, and little of the tip.
    const skin = (list, metal, thick, dia, length, share) => { if (!list.length) return; const w = wall(metal, thick, dia); this.walls.push({ list, y: 0, f: [1, 2.83, 5.42].map((k, i) => new Biquad().high(Math.min(w.hz * k, fs * 0.42), Math.max(0.7, w.q / (1 + 0.5 * i)), fs)), g: [1, 0.55, 0.3].map((g) => g * share * 1.2 * PI * dia * length / (4 * PI * w.mass) / list.length) }); };
    skin(this.primary, X.headerMetal, X.headerWall, X.primaryDia * mm, X.primaryLength * mm * N, 0.02);
    if (chamber) skin(body, X.headerMetal, X.headerWall, s.chamber.bellyDia * mm * 0.8, (s.chamber.diffuserLength + s.chamber.bellyLength + s.chamber.baffleLength) * mm * N, 0.03); // thin sheet, as wide as a hand: it rings
    else if (banks.length) { skin(this.pipes.filter((p) => p.main), X.metal, X.wall, X.pipeDia * mm, X.pipeLength * mm * banks.length, 0.03); }
    this.flow = this.flow || 0; this.sort();
    this.gas.lay([...this.pipes, ...this.runners, this.mouth, this.duct], this.pairs, { gas: (p) => (p.g === 0.4 ? T0 + 8 : T0 + (this.egt - T0) * 0.8 || 700), wall: (p) => (p.g === 0.4 ? T0 + (p.first ? 30 : 4) : 720) }); this.gas.read();

    // ---- boost
    this.charger = new Charger(s, fs, this.total, this.charger); this.turbo = this.charger.turbo; this.blown = this.charger.blower; this.power = [0, 0]; this.scream = 0;

    // ---- sound of the metal
    const dull = s.block.material === 'iron' ? 0.8 : 1;
    // A block, its covers and its sump have a great many tones that die at once. A few that ring on would be a bell, and a buzz at speed.
    const long = N / this.banks * this.bore * 1.12, own = [1, 1.37, 1.83, 2.41, 3.3, 4.3, 5.9];
    this.modes = own.map((k, i) => { const f = 210 / Math.sqrt(Math.max(long, 0.12) / 0.45) * dull / Math.cbrt(this.total / 0.004) ** 0.4 * k * (1.55 + 0.1 * ((i * 5) % 3)), q = 2 + 0.35 * i, w = 2 * PI * Math.min(f, 9000) / fs, rr = Math.exp(-w / (2 * q) * (dull < 1 ? 1.25 : 1)), g = [1, 0.95, 0.85, 0.7, 0.55, 0.4, 0.25][i]; return { a1: 2 * rr * Math.cos(w), a2: -rr * rr, g: g * (1 - rr) * 0.2, y1: 0, y2: 0 }; });
    const push = h.train === 'push'; this.chain = push ? 0.4 : 1; this.slap = 0.5 * (s.block.clearance / 0.04) ** 1.2;
    const valves = [2300, 3700, 5900].map((f, i) => { const w = 2 * PI * f * (push ? 0.68 : 1) * (0.034 / (h.intakeValve * mm)) ** 0.5 / fs, rr = Math.exp(-w / 4); return { a1: 2 * rr * Math.cos(w), a2: -rr * rr, g: [1, 0.7, 0.35][i], y1: 0, y2: 0 }; });
    this.ticks = valves; this.tick = 0; this.slot = -1; this.blow = { t1: 0, t2: 0, k1: 0, k2: 0, h: 0, hard: 1 - Math.exp(-2 * PI * 2600 / fs), soft: 1 - Math.exp(-2 * PI * 1500 / fs), fast: 1 - Math.exp(-2 * PI * 4500 / fs) };
    this.clicks = [3400, 5600, 8200].map((f, i) => { const w = 2 * PI * f / fs, rr = Math.exp(-w / 5); return { a1: 2 * rr * Math.cos(w), a2: -rr * rr, g: [0.5, 0.45, 0.3][i], y1: 0, y2: 0 }; });
    this.knockF = 1.84 * 950 / (PI * this.bore);

    // ---- control
    this.valveAt = this.two ? powerValve(s, this.rpm) : 1;
    // The air an idling engine needs, as a share of the open throttle.
    const was = this.idleAir ? this.idleAir / this.idleBase : 1.3;
    this.idleBase = this.two ? clamp(0.2 * this.total * s.ecu.idle / 60 * 1.2 * 0.3 / (P0 / Math.sqrt(R * T0) * 0.685) / (this.throttleArea * N), 0.0004, 0.12) : clamp(this.total * s.ecu.idle / 120 * 1.2 * (0.17 + 0.0024 * Math.max(0, (h.intakeDuration + h.exhaustDuration) / 2 - 2 * h.lobeSeparation - h.vvt)) / (P0 / Math.sqrt(R * T0) * 0.685) / (this.throttleArea * (this.itb ? N : 1)), 0.0008, 0.1);
    this.steady = this.two ? 1 : 1 - 0.7 * clamp(((h.intakeDuration + h.exhaustDuration) / 2 - 2 * h.lobeSeparation - 45) / 35, 0, 1); this.beat = this.beat || { at: 0, long: 2 }; this.weak = 0;
    this.idleAir = was * this.idleBase; this.cut = 0; this.acc = null; this.count = 0; this.cycle = 0;
    this.Wsum = 0; this.Tq = this.Tq || 0; this.lastTDC = 0; this.airMass = 0; this.VE = this.VE || 0.5; this.stats = this.stats || { torque: 0, ve: 0, knock: 0, peak: 0, egt: 600, lambda: 1, map: 0, boost: 0, spark: 20, residual: 0 };
    this.sum = { work: 0, air: 0, n: 0, peak: 0, map: 0, back: 0, fuel: 0, knock: 0, residual: 0 }; this.egt = this.egt || 650;
    this.sparkNow = 20; this.trace = this.trace || { p: new Float32Array(360), v: new Float32Array(360), ex: new Float32Array(360), in: new Float32Array(360) };
    this.noise = { a: 0, b: 0 }; this.edge = this.edge || [{ y: 0, e: 0 }, { y: 0, e: 0 }];
    this.slow();
  }

  // From the collectors to the tips.
  system(s, banks, { pipe, join, meet, tip, mm }) {
    const X = s.exhaust, chamber = this.chamber, d = (chamber ? s.chamber.stingerDia : X.pipeDia) * mm, sideOf = (i, n) => (n === 1 || chamber && (n > 2 || s.block.layout === 'I') ? 2 : i);
    let ends = banks;
    // Turbines sit right behind the collectors.
    if (hasTurbo(s)) {
      if (s.boost.count === 1 && ends.length === 2) { const one = pipe(0.35, X.collectorDia * mm * 1.15, { fast: 1100 }); meet(ends, [one]); ends = [one]; }
      const size = s.boost.size * mm;
      ends = ends.map((e) => { const after = pipe(0.25, d); const wheel = (from, to, stage, dia, many) => { to.up.push(from); const t = { kind: 'turbine', a: from, b: to, stage, area: TURBINE * PI / 4 * dia * dia * (s.boost.ar / 0.8) ** 0.65 * many, m: 0, gate: 0, eff: 0.6, h: 9e5 }; this.nodes.push(t); this.turbines.push(t); };
        if (s.boost.stages === 'compound') { const between = pipe(0.2, X.collectorDia * mm * 1.2); wheel(e, between, 0, size, s.boost.count / ends.length); wheel(between, after, 1, size * 1.5, (s.boost.count > 2 ? 2 : 1) / ends.length); } else wheel(e, after, 0, size, s.boost.count / ends.length);
        return after; });
    }
    // A catalyst: a cone, a brick of a thousand narrow channels in which the gas only creeps, and a cone back. 400 cells per square inch, or 200 in a sport one.
    const clean = (e, wide = 1) => { const D = d * wide * 1.75, a = pipe(0.05, d * wide, { to: D }), stock = X.cat === 'stock', c = pipe(stock ? 0.12 : 0.09, D * (stock ? 0.84 : 0.88), { drag: stock ? 2300 : 1050, still: 40 }), b = pipe(0.05, D, { to: d * wide }); join(e, a); join(a, c, 0.4); join(c, b, 0.2); return b; };
    const late = X.catAt === 'joined' && X.crossover === 'y' && ends.length === 2;
    if (X.cat !== 'none' && !late && !chamber) ends = ends.map((e) => clean(e));
    const L = X.pipeLength * mm;
    const at = X.crossoverAt / 100, first = chamber ? ends : ends.map((e) => { const p = pipe(L * at, d); p.main = true; join(e, p); return p; });
    let second;
    if (chamber) second = ends;
    else if (first.length === 2 && X.crossover === 'y') { const p = pipe(L * (1 - at), d * 1.3); if (late && X.cat !== 'none') { const down = pipe(0.25, d * 1.3); meet(first, [down]); join(clean(down, 1.3), p); } else meet(first, [p]); second = [p]; }
    else {
      second = first.map(() => pipe(L * (1 - at), d));
      if (first.length === 2 && (X.crossover === 'h' || X.crossover === 'x')) { // An H-pipe is a tube from one side to the other, whose gas has to be set moving. An X-pipe is hardly longer than its opening.
        const wide = X.crossoverDia * mm, h = X.crossover === 'h' ? pipe(0.3, wide) : pipe(0.03, wide * 1.5); meet([first[0]], [second[0], h]); h.dead = true; second[0].split = 1; second[1].up.push(first[1]); this.nodes.push(joint([first[1], h], [second[1]])); }
      else first.forEach((e, i) => join(e, second[i]));
    }
    second.forEach((e, i) => {
      if (X.resonator >= 20) { const side = pipe(Math.min(2.4, 520 / (4 * X.resonator)), d * 0.8), next = pipe(0.12, d); side.closed = true; side.dead = true; meet([e], [next, side]); e = next; }
      const wide = !chamber && second.length === 1 && banks.length === 2 ? 1.3 : 1, dd = e.d;
      const tail = pipe(X.tailLength * mm, dd);
      const ml = X.mufflerLength * mm, pack = X.packing, room = Math.max(dd * 1.05, Math.sqrt(X.mufflerVolume * 1e-3 * wide / ml * 4 / PI));
      // Wool: gas in it moves against a resistance of up to 12,000 Pa·s/m² for each metre, and gives its heat and its sound to the fibres.
      const wool = { drag: 14000 * pack, still: 60 * pack };
      const inside = (from) => {
        const box = (at, share, K, dia = room, way = wool) => { const c = pipe(ml * share, dia, { fast: 720, ...way }); join(at, c, K); return c; };
        const tube = (at, share, dia, K) => { const c = pipe(ml * share, dia); join(at, c, K); return c; };
        const drilled = (at, share, dia, holes) => { const c = tube(at, share, dia, 0), shell = pipe(ml * share, Math.sqrt(Math.max(room * room - dia * dia * 1.1, dia * dia * 0.15)), { fast: 850, ...wool }); shell.closed = 2; shell.dead = true; shell.up.push(c); this.pairs.push([c, shell, 4 * holes / dia]); return c; };
        // Straight through a tube full of holes, with wool around it.
        if (X.muffler === 'straight') return drilled(from, 1, dd * 1.02, 0.32);
        // Two empty rooms with a short tube between them: what is thrown back at each wall cancels part of what comes after it.
        if (X.muffler === 'chambered') { const thin = { drag: 600 + 5000 * pack, still: 30 * pack }; let at = box(from, 0.4, 0, room, thin); at = tube(at, 0.14, dd * 0.92, 0.2); return box(at, 0.38, 0, room, thin); }
        // There and back again through three tubes with holes, in one box.
        if (X.muffler === 'turbo') { let at = drilled(from, 0.8, dd * 0.95, 0.18); at = box(at, 0.16, 0.4); at = drilled(at, 0.8, dd * 0.95, 0.18); at = box(at, 0.16, 0.4); return drilled(at, 0.8, dd * 0.95, 0.18); }
        // Three rooms joined by narrow tubes, wool in the first and the last.
        let at = box(from, 0.36, 0.3); at = tube(at, 0.5, dd * 0.72, 0.4); at = box(at, 0.3, 0.3); at = tube(at, 0.5, dd * 0.72, 0.4); return box(at, 0.34, 0.2);
      };
      // The skin of a silencer and the holes in its tubes let some of it through. That is most of what is left of a very quiet one.
      if (X.muffler !== 'none') this.shells.push({ a: e, bank: sideOf(i, second.length), r: dd / 2, share: { straight: 0.02, chambered: 0.2, turbo: 0.13, stock: 0.12 }[X.muffler] * { round: 0.7, oval: 1, box: 1.3 }[X.mufflerShape] * Math.min(4, 1.2 * 8000 / (X.shell * METALS[X.metal].rho)), lp: 0, y: 0 });
      if (X.muffler === 'none') join(e, tail);
      else if (X.flap > 0.01) {
        const split = pipe(0.05, dd), last = pipe(0.05, dd), way = pipe(ml + 0.1, dd * Math.sqrt(X.flap));
        // The silencer ends in a tube of its own. A joint takes the pressure in a pipe as it is, so gas that went from a wide room straight into the narrow
        // pipe behind it would get its speed for nothing, and that kept the two ways round howling by themselves.
        const neck = pipe(0.05, dd); join(inside(split), neck, 0); meet([e], [split, way]).strict = true; meet([neck, way], [last]).strict = true; join(last, tail);
      } else join(inside(e), tail);
      const end = pipe(0.12, dd, { to: X.tipDia * mm * (wide > 1 ? 1.15 : 1) }); join(tail, end);
      tip(end, sideOf(i, second.length), end.dF);
    });
  }

  // Pipes in the order the gas passes them, and what share of it each one gets.
  sort() {
    const done = new Set(), order = [], visit = (p) => { if (done.has(p)) return; done.add(p); p.up.forEach(visit); order.push(p); }; this.pipes.forEach(visit); this.order = order;
    for (const p of order) p.share = p.dead ? 0 : p.up.length ? p.up.reduce((a, x) => a + x.share, 0) * p.split : 1 / this.N;
  }

  // The engine itself: fire and friction warm it, the thermostat holds it. rough: how far from warm it is, 0 to 1.
  cool(step) {
    const s = this.s, goal = s.air.coolant + 273, heat = this.rpm > 100 && this.ignition ? (this.fuelRate || 0) * this.fuel.lhv * 0.28 : 0, C = 45e3 + 14e6 * this.total;
    this.coolant += (heat - 25 * Math.max(0, this.coolant - this.T0)) / C * step * s.air.warmup; if (this.mode === 'hold' || this.coolant > goal) this.coolant += (goal - this.coolant) * Math.min(1, step * 3);
    const cold = this.cold = clamp((353 - this.coolant) / 80, 0, 1.4), C0 = this.coolant - 273, [warmOil, coldOil] = OIL[s.block.oil];
    this.rub = warmOil * (1 + 1.05 * coldOil * cold ** 1.2) * (1 - 0.0012 * clamp(this.coolant - 363, -20, 30)); this.wallK = 440 + (this.coolant - 363);
    this.ran = this.ignition && this.rpm > s.ecu.idle * 0.6 ? (this.ran || 0) + step : 0; this.idleGoal = s.ecu.idle * (1 + raised(s, C0) * settled(this.ran)); this.misses = cold > 0 && this.mode !== 'hold' && this.rpm < s.ecu.idle * 2.2 ? missing(s, C0, this.ran) * clamp((this.rpm / this.idleGoal - 0.75) / 0.3, 0, Math.min(1, this.ran / 1.5)) : 0; this.pace = pace(s, C0);
  }

  // As if it had stood outside all night.
  chill() { this.coolant = this.T0; this.ran = 0; this.metal = this.T0; this.egt = Math.max(320, this.T0); this.gas.soak(this.T0); this.cool(0); }

  volume(a) { const s = Math.sin(a), c = Math.cos(a), r = this.r; return this.Vc + this.A * (r + this.rod - r * c - Math.sqrt(this.rod * this.rod - r * r * s * s)); }

  // What changes slowly: temperatures, timing, idle control. A few hundred times a second.
  slow() {
    const s = this.s, fs = this.fs, step = 256 / fs;
    // The pipes themselves stay hot for a while when the gas in them turns cold.
    this.metal = (this.metal || 500) + (this.egt - (this.metal || 500)) * step * (this.egt > (this.metal || 500) ? 0.8 : 0.2);
    if ((this.beatT = ((this.beatT || 0) + 1) % 4) === 0) this.gas.walls(step * 4, this.mode === 'hold' ? 60 : 1); if (this.beatT & 1) this.gas.look();
    this.cool(step);
    const rpm = this.rpm, red = s.ecu.redline, I = s.ignition;
    // Timing.
    let adv;
    if (I.mode === 'map') {
      const x = clamp(rpm / red * 4, 0, 4), t = [I.idle, I.low, I.mid, I.high, I.top], i = Math.min(3, Math.floor(x));
      adv = t[i] + (t[i + 1] - t[i]) * (x - i);
    } else adv = null;
    this.mapAdvance = adv;
    // Which cam, with a little hysteresis.
    const sw = s.head.switchRpm;
    this.cam = sw > 0 && rpm > sw - (this.cam ? 150 : 0) && this.throttle > 0.3 ? 1 : 0;
    // Variable valve timing: the intake cam late at idle for little overlap, early for torque low down, and where it was ground at the top.
    // An engine about to stall gets everything it needs; it may chop again once it has caught itself.
    const x = rpm / red, well = this.well = rpm < s.ecu.idle * 0.7 ? 0 : Math.min(1, (this.well || 0) + step / 1.3), chop = this.chop = this.throttle < 0.05 ? s.ecu.chop * 0.6 * Math.min(1, (s.block.inertia / this.total / 28) ** 0.5 + 0.2) * well * clamp((s.ecu.idle * 1.9 - rpm) / (s.ecu.idle * 0.5), 0, 1) : 0, goal = (h0(this.throttle, x) * (1 - chop) - 0.2 * chop) * s.head.vvt; this.shiftIn = (this.shiftIn || 0) + clamp(goal - (this.shiftIn || 0), -150 * step, 150 * step);
    // Pedal and idle.
    this.slope = (this.slope || 0) + 0.12 * ((rpm - (this.last256 ?? rpm)) / step - (this.slope || 0)); this.last256 = rpm;
    const calm = this.calmRpm = this.two ? (this.calmRpm ?? rpm) + Math.min(1, step / 0.12) * (rpm - (this.calmRpm ?? rpm)) : rpm, soon = this.two ? calm : rpm + this.slope * 0.22; // a light single swings by hundreds of turns between two beats, so only its mean counts
      // where it will be in a moment
    let want = this.pedal;
    const starting = rpm < s.ecu.idle * 0.6;
    if (this.mode !== 'hold') {
      // Air is slow: it has to fill the manifold first. Chasing the beats of a chopping idle with it would only make the engine surge. So that one gets
      // more air and less spark than it needs, and the spark, which works at once, keeps it alive.
      const lope = clamp(Math.max(chop, 0.3 * (1 - this.steady) * well) * 1.6, 0, 1), err = (this.idleGoal * (starting ? 1.2 : 1) - calm) / this.idleGoal;
      const falling = (this.wasRpm ?? rpm) - rpm > 250 * step; this.wasRpm = rpm;
      if (this.ignition && this.pedal < 0.04 && !starting && !(falling && err < -0.3)) this.idleAir = clamp(this.idleAir + clamp(err, -1, 1) * step * this.idleBase * (this.two ? 0.2 : 0.6), this.idleBase * (0.2 + 0.55 * lope), this.idleBase * 6);
      const over = clamp(soon / this.idleGoal - 1.12, 0, 1) * 2.4; // it races away after a stumble: shut the air at once, or it swings up and down for ever
      this.idleQuick = Math.min(starting ? 9 : 1.9, clamp(err * (1.5 - lope), -0.3, 2.5) + clamp((this.idleGoal * (0.97 - 0.32 * lope) - soon) / this.idleGoal * 3, 0, 3 - 2 * lope) + clamp((0.24 * P0 - P0 - this.pp) / P0 * 8, 0, 1.2 - 0.6 * lope)) * this.idleBase;
      if (this.two) { this.idleAir = Math.max(this.idleAir, this.idleBase); this.idleQuick = (clamp(err * 2.5, -0.1, starting ? 3 : 2) + clamp((0.95 - rpm / s.ecu.idle) * 8, 0, 4)) * this.idleBase; } else // hardly more than a stop screw: slower turns breathe deeper by themselves
      if (over > 0) this.idleQuick = Math.min(this.idleQuick, 0) - Math.min(0.75, over) * (this.idleAir - 0.25 * this.idleBase);
      this.late = lope > 0 && !starting ? clamp((this.late || 0) + clamp(err, -0.4, 0.4) * step * 25, -24, 2) : 0;
      this.idleTrim = this.two ? clamp(err * 30 + Math.max(0, 0.8 - rpm / s.ecu.idle) * 30, -6, 14) : clamp(err * (45 - 10 * lope) + this.late * lope, -24 - 14 * lope, 12);
    } else { this.idleQuick = 0; this.idleTrim = 0; }
    if (this.launch && rpm > s.ecu.launch) this.cut = Math.max(this.cut, 0.02);
    if (this.car.shift > 0) want = 0;
    this.throttle += clamp(want - this.throttle, -step / 0.05, step / 0.06);
    // An engine off the pedal gets no fuel until it nears idle, except for what is left on for the pops.
    const over = this.throttle < 0.03 && rpm > this.idleGoal * (this.overrun ? 1.45 : 1.8) + 200 && soon > this.idleGoal * 1.25;
    this.worked = this.throttle > 0.15 ? 1 : (this.worked || 0) * (1 - step / 6); // the pipes stay hot enough for pops only for a while after a pull
    this.valveAt = this.two ? powerValve(s, rpm) : 1;
    // A carburettor knows no overrun: the engine goes on sipping its mixture, and burns it when enough has gathered.
    this.overrun = over && !(this.two && !this.inj.inCyl); if (this.overrun) this.overFor = (this.overFor || 0) + step; else this.overFor = 0;
    // Limiter.
    if (this.cut > 0) this.cut -= step;
    if (this.cut > 0.02 && !this.launch && rpm < red * 0.93) this.cut = 0; // it has fallen far enough: a light engine would drop to half its speed
    if (rpm > red && this.mode !== 'hold') this.cut = Math.max(this.cut, s.ecu.limiter === 'soft' ? 0.012 : s.ecu.cutTime / 1000);
    // The flap in the wastegate, on what the boost is.
    if (this.turbo) {
      const C = this.charger; C.slow(step);
      for (const t of this.turbines) {
        const w = C.stages[t.stage]; t.goal = w.gate || 0;
        // A turbine works best when its blades run at about two thirds of the speed the gas would reach.
        const jet = Math.sqrt(2 * 1150 * t.a.TF * Math.max(0.01, 1 - (1 + clamp(((t.pu || P0) - (t.pd || P0)) / (t.pd || P0), 0.01, 5)) ** -0.25)), u = w.w * w.r * 0.95 / jet; t.eff = clamp(0.74 - 0.75 * (u - 0.66) ** 2, 0.3, 0.74);
      }
    }
    // The fuel on the walls of the intake, in step with the load a moment ago.
    const load = clamp((this.pp + P0) / P0, 0.2, 3); this.wet = (this.wet ?? load) + (load - (this.wet ?? load)) * Math.min(1, step / 0.28);
  }

  // One step. Leaves the sound pressure of every part at one metre, in pascals, in this.out.
  step() {
    breathe(this.P0, this.T0); const s = this.s, dt = this.dt, fs = this.fs, w = this.w, out = this.out, N = this.N, air = s.sound.air;
    if ((w & 255) === 0) this.slow();
    const omega = this.rpm * PI / 30, turn = omega * dt / RAD;
    this.crank = (this.crank + turn) % 720;
    // A chopping idle: a few strong cycles, then a few weak ones that let the engine sink.
    if (this.chop > 0) { const b = this.beat; b.at += turn / 720 / b.long; if (b.at >= 1) { b.at -= 1; b.long = this.dice() < 0.3 ? 3 : 2; } this.weak = this.chop * Math.max(0, Math.sin(2 * PI * b.at)) * clamp(this.rpm / s.ecu.idle * 5 - 3.9, 0, 1); } else this.weak = 0;

    const gas = this.gas, pipes = this.pipes, runners = this.runners, duct = this.duct, mouth = this.mouth, box = this.box;

    // ---- the throttle and what feeds it
    // Lifting off high up, some air goes past the throttle, or the engine would suck its oil up.
    const idle = Math.max(this.idleBase * 0.15, this.idleAir + this.idleQuick) + (this.throttle < 0.04 && !this.two ? this.idleBase * 1.1 * Math.max(0, this.rpm / s.ecu.idle - 1.7) : 0), goal = this.diesel ? 1 : clamp(idle + (1 - idle) * Math.pow(this.throttle, 1.7), 0.001, 1), aim = this.aim = (this.aim ?? goal) + 0.008 * (goal - (this.aim ?? goal)), open = this.open = (this.open ?? goal) + 0.004 * (aim - (this.open ?? goal)); // the flap glides, and starts to move gently: what one hears is how fast the flow changes, so any jolt would click
    const charged = this.charger.on, feed = charged ? this.pb : 2 * duct.outF, Tfeed = charged ? this.boostT : duct.TF; // in front of the throttle: boost, or what the duct brings
    const cooled = this.fuel.cool * this.inj.cool, inside = this.fuel.cool * this.inj.inside;
    let intakeFlow = 0;
    if (this.itb) {
      const I = s.intake.openness, area = this.throttleArea * open, r = 0.5 / (1.2 * area * area), was = this.pp, from = charged ? this.pb : box.q * (1 - I * I); let sum = 0;
      for (let i = 0; i < N; i++) { const p = runners[i], m = fits(p, through(from, 2 * p.outB, p.ZB + 2, r, r), P0 + from, Tfeed); p.m = (p.m || 0) + 0.5 * (m - (p.m || 0)); gas.near(p, p.m, 2 * p.outB + p.ZB * p.m, CPA * Tfeed); intakeFlow += p.m; sum += 2 * p.outB; }
      this.pp = was + 0.002 * (sum / N - was);
    } else {
      // The plenum is a room: what flows in fills it and warms or cools it.
      const pl = P0 + this.pp, a = this.throttleArea * open, Zd = charged ? 0 : duct.ZF; let mt = this.mt || 0;
      { const x = P0 + Math.max(feed - Zd * mt, -0.9 * P0), goal = x >= pl ? orifice(x, pl, Tfeed, a) : -orifice(pl, x, this.Tp, a), slack = 1 + Zd * Math.abs(goal) / Math.max(200, Math.abs(x - pl)); mt += (goal - mt) / slack; }
      // Big throttles and small plenums would swing in one step; a share of what evens them out is all that can pass.
      const most = Math.abs(P0 + feed - pl) * this.Vp / (R * 300 * dt) * 0.5; mt = this.mt = clamp(mt, -most, most);
      let into = mt, heat = mt * (mt > 0 ? Tfeed : this.Tp); intakeFlow = mt;
      for (let i = 0; i < N; i++) { const p = runners[i], half = 0.5 / (p.rhoB * p.S * p.S), m = fits(p, through(this.pp, 2 * p.outB, p.ZB, half * 1.1, 0), pl, this.Tp); gas.near(p, m, 2 * p.outB + p.ZB * m, CPA * this.Tp); into -= m; heat -= m * (m > 0 ? this.Tp : p.TB); }
      const M = pl * this.Vp / (R * this.Tp); this.Tp = clamp(this.Tp + (1.4 * heat - this.Tp * into - 0.4 * this.Tp * into) * dt / M, 200, 700);
      this.pp = clamp(this.pp + 1.4 * R * heat / this.Vp * dt, -0.97 * P0, 9 * P0);
    }

    // ---- cylinders
    const vv = this.shiftIn || 0, cam = this.cams[this.cam], inOpen = wrap(cam.inOpen + vv), inShut = wrap(cam.inShut + vv), kc0 = G * R * dt, red = s.ecu.redline;
    let gone = 0, torque = 0, slam = 0, ring = 0, knockRing = 0; const two = this.two, round = this.turnOf;
    const Sp = 2 * this.r * 2 * this.rpm / 60, pistonA = this.A;
    for (let i = 0; i < N; i++) {
      const c = this.cyl[i], old = c.phi;
      let phi = this.crank - c.fire; if (phi < 0) phi += 720; while (phi >= round) phi -= round; c.phi = phi;
      const a = phi * RAD, sn = Math.sin(a), cs = Math.cos(a), q = Math.sqrt(this.rod * this.rod - this.r * this.r * sn * sn);
      const V = this.Vc + pistonA * (this.r + this.rod - this.r * cs - q);
      // Squeezed or let out.
      const g = clamp(1.4 - 7.2e-5 * (c.T - 300), 1.25, 1.4);
      { const x = c.V / V - 1, k = g - 1; c.T *= 1 + k * x * (1 + 0.5 * (k - 1) * x * (1 + (k - 2) * x / 3)); }
      c.V = V;
      const cv = R / (g - 1);
      // Fire.
      const K = c.ports;
      if (two) {
        if (passed(old, phi, 0)) K.latch(this.valveAt);
        if (passed(old, phi, K.opens)) { const wild = s.two.scatter, lot = () => this.dice() + this.dice() + this.dice() - 1.5; c.gust = 1 + 0.5 * wild * lot(); K.k = K.k0 * (1 + 0.6 * wild * lot()); K.top = -1; K.nw = K.nb = K.nf = 0; }
        if (passed(old, phi, K.topens)) { c.inject = this.decideFuel(c); K.nw = K.nb = K.nf = 0; }
        if (passed(old, phi, K.shuts)) { if (this.inj.inCyl && c.inject) { const f = Math.max(0, c.m - c.burnt - c.fuel) * this.dry / (this.fuel.afr * c.lambda); c.fuel += f; c.m += f; c.T -= inside * 0.8; this.sum.gave = (this.sum.gave || 0) + f; } this.closeIntake(c); }
      } else if (passed(old, phi, inOpen)) { c.inject = this.decideFuel(c); c.newAir = 0; c.newFuel = 0; }
      if (!two && passed(old, phi, inShut)) this.closeIntake(c);
      const before = round - c.start;
      if (!c.on && c.ready && (c.start >= 0 ? phi >= before || phi < 90 : phi >= -c.start && phi < 90)) { c.on = true; c.ready = false; c.xb = 0; c.t = 0; c.I = 0; c.mb = c.me = 0.002; c.half = 0; if (!c.spark) c.on = false; }
      if (c.on) {
        c.t += turn;
        const z = c.t / c.dur; let xb;
        if (this.diesel) { const f = c.pre; xb = 1 - (1 - f) * Math.exp(-4.5 * Math.pow(z, 1.35)) - f * Math.exp(-6 * Math.pow(Math.max(0, z * 7 - 0.6), 2.2)); }
        else { if ((w & 1) === 0 || c.t <= turn) this.flame(c, V, 2 * dt); c.mb = Math.min(1, c.mb + c.rate * dt); c.me = Math.min(1, c.me + c.grab * dt); xb = c.mb; if (c.half === 0 && xb > 0.5) c.half = c.t; }
        if (c.knocked) xb = Math.min(1, Math.max(xb, c.xb + (1 - c.xb) * 0.22));
        const dx = Math.max(0, xb - c.xb); c.xb = xb;
        c.T += dx * c.heat / (c.m * cv); const f = dx * c.burnFuel; c.fuel -= f; c.burnt += f * (1 + this.fuel.afr);
        if ((this.diesel ? z > 1.3 : phi > 130 && phi < (two ? 240 : 360)) || xb > 0.997) { c.on = false; c.fuel = Math.max(0, c.fuel); if (two && c.xb > 0.6) { const left = Math.min(c.fuel, Math.max(0, c.m - c.burnt - c.fuel) / this.fuel.afr); c.burnt += c.fuel - left; c.fuel = left; /* what found no air is spent; what the flame missed stays, with its air */ } }
        // The gas the flame hasn't reached yet gets hot too, and goes off by itself when it has been hot for too long.
        if (!this.diesel && !c.knocked && c.xb < 0.88 && (w & 3) === 0) {
          const Tu = c.Tr * Math.pow(Math.max(0.2, c.p / c.pr), 0.248), atm = c.p / P0;
          if (Tu > 650) c.I += c.slow * (two ? SQUISH : 1) * dt * 4000 * 0.62 / (17.68 * Math.pow(this.fuel.ron / 100, 3.402) * Math.pow(atm, -1.7) * Math.exp(3800 / Tu)) ;
          if (c.I > 1) { c.knocked = true; const hit = (1 - c.xb) * (1 - c.xb) * c.p; c.ring += hit * (this.throttle < 0.05 && this.mode !== 'hold' ? 0.1 : 0.5); c.pitch = 1 + 0.07 * this.both(); this.sum.knock = Math.max(this.sum.knock, 1 - c.xb); if (s.ignition.knockControl) c.retard = Math.min(18, c.retard + 1 + 5 * (1 - c.xb)); }
        }
      }
      // Heat to the walls.
      const p0 = c.m * R * c.T / V;
      const wv = 2.28 * Sp + (c.on ? 7 : 1.5) + 1;
      if (((w + i) & 7) === 0) c.hc = this.hb * Math.exp(0.8 * Math.log(p0 / 1000 * wv) - 0.55 * Math.log(c.T)) * (2.3 * pistonA + PI * this.bore * (V - this.Vc) / pistonA);
      c.T -= c.hc * (c.T - this.wallK) * dt / (c.m * cv);
      if (c.T < 200) c.T = 200;
      let p = c.m * R * c.T / V;

      let after = 0, front = 0, m = 0; const pp = this.primary[i], back = pp.outB, rp = runners[i], bi = rp.outF;
      if (two) {
        [m, after, front] = this.twoStroke(c, K, V, phi, p, pp, rp, kc0, cooled, air); gone += m; p = c.m * R * c.T / V;
      } else {
      // Exhaust valve.
      const j = phi * 2, ji = j | 0, jx = j - ji;
      const ex = (cam.ex[ji] * (1 - jx) + cam.ex[ji + 1] * jx) * c.own; // castings are never all alike
      let k2 = (phi - vv) * 2; if (k2 < 0) k2 += 1440; else if (k2 >= 1440) k2 -= 1440; const ki = k2 | 0, kx = k2 - ki, inn = (cam.in[ki] * (1 - kx) + cam.in[ki + 1] * kx) * c.own;
      after = 2 * back;
      if (ex > 1e-9) {
        m = this.valveFlow(p, c.T, P0 + 2 * back, pp.TB, pp.ZB, ex, kc0 * c.T / V, 0.5 / (pp.rhoB * pp.S * pp.S));
        if (m > 0) {
          const dm = Math.min(m * dt, c.m * 0.4), share = dm / c.m; c.flowOut += dm;
          const mixIn = Math.min(1, dm / (pp.S * pp.L * 0.5 * pp.rhoB)); c.outX += (c.burnt / c.m - c.outX) * mixIn; c.outF += (c.fuel / c.m - c.outF) * mixIn; const lostFuel = c.fuel * share; c.pocket.fuel += lostFuel; c.pocket.air += Math.max(0, (c.m - c.burnt - c.fuel) * share);
          c.burnt -= c.burnt * share; c.fuel -= lostFuel; c.T -= dm * R * c.T / (c.m * cv) * 1; c.m -= dm;
          this.egtSum = (this.egtSum || 0) + dm * c.T; this.egtM = (this.egtM || 0) + dm;
        } else { const dm = -m * dt; c.T += dm * (pp.TB * (cv + R) - cv * c.T) / (c.m * cv + dm * cv); c.m += dm; c.burnt += dm * c.outX; c.fuel += dm * c.outF; }
      }
      gone += m;
      // Gas rushing through a narrow gap is noisy.
      const n = this.noiseOf(m, ex, pp, air);
      after = clamp(2 * back + pp.ZB * (m + n), -0.9 * P0, 14 * P0); gas.near(pp, m + n, after, CPG * c.T);
      // Intake valve.
      let mi = 0;
      if (inn > 1e-9) {
        p = c.m * R * c.T / V;
        const Tin = Math.max(200, rp.TF - cooled);
        mi = this.valveFlow(p, c.T, P0 + 2 * bi, Tin, rp.ZF, inn, kc0 * c.T / V, 0.5 / (rp.rhoF * rp.S * rp.S));
        if (mi > 0) { const dm = Math.min(mi * dt, c.m * 0.4), share = dm / c.m; c.backX = (c.backX * c.back + dm * c.burnt / c.m) / (c.back + dm); c.back += dm; c.backT = c.T; c.burnt -= c.burnt * share; c.fuel -= c.fuel * share; c.T -= dm * R * c.T / (c.m * cv); c.m -= dm; c.backF = c.fuel / c.m; }
        else if (mi < 0) {
          let dm = -mi * dt, T = Tin;
          if (c.back > 0) { const x = Math.min(c.back, dm); c.back -= x; c.burnt += x * c.backX; c.fuel += x * c.backF; if (x < dm) this.fresh(c, dm - x); } else this.fresh(c, dm);
          if (inside > 0 && c.inject && !this.diesel) T -= inside; // sprayed into the cylinder, it cools the air in there
          c.T += dm * (T * (cv + R) - cv * c.T) / (c.m * cv + dm * cv); c.m += dm;
        }
      }
      front = clamp(2 * bi + rp.ZF * mi, -0.95 * P0, 9 * P0); gas.far(rp, -mi, front, CPA * c.T);
      }
      p = c.m * R * c.T / V; c.p = p;
      if (p > this.sum.peak) this.sum.peak = p;
      // On the crank.
      const lever = this.r * sn * (1 + this.r * cs / q);
      torque += (p - (two ? K.p : P0)) * pistonA * lever; // below it is the air outside, or the charge a two-stroke squeezes
      // What the metal hears of it: how fast the pressure rises, the valves landing, the piston changing sides.
      const dp = p - c.lastP; c.lastP = p; slam += dp > 0 ? dp : dp * 0.3;
      if (two) this.tick += K.hit > 0.4 ? 0.05 * K.hit * (0.6 + 0.8 * this.rnd()) : 0; // reeds slap on their seats
      else if (passed(old, phi, cam.exShut) || passed(old, phi, inShut)) this.tick += (1 + 0.6 * this.cold) * (0.5 + 0.5 * this.rnd()) * (0.12 + s.head.lash) * Math.pow(this.rpm / 3000, 1.1);
      // Pushed hard by the fire, the piston crosses over to the other wall.
      if (passed(old, phi, 8)) slam += Math.max(0, p - P0) * 0.1 * this.slap * (1 + 1.6 * this.cold);
      if (c.ring > 1) { c.ring *= 1 - 800 * dt; c.gone += 2 * PI * this.knockF * c.pitch * dt; c.rang = (c.rang || 0) + 0.06 * (c.ring - (c.rang || 0)); knockRing += c.rang * Math.sin(c.gone); }
      if (passed(old, phi, 0)) c.flowOut = 0;
      if (i === 0) { this.sum.back += after; const ti = phi >> 1; for (let k = ti; k < 360; k += round / 2) { this.trace.p[k] = p; this.trace.v[k] = V; this.trace.ex[k] = after; this.trace.in[k] = two ? K.p - P0 : front; } if (old > phi) this.endCycle(); }
    }

    // How loud the engine would be with no exhaust on it at all. The volume goes by this, so a silencer doesn't turn the rest of the engine up or down.
    this.flow += 2.5 * dt * (Math.max(0, gone) - this.flow);
    this.bare += 0.12 * ((gone - this.goneWas) * fs / (4 * PI) - this.bare); this.goneWas = gone;

    // ---- where pipes meet
    const nodes = this.nodes;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (n.kind === 'series') {
        const a = n.a, b = n.b, A = a.SF, B = b.S, x = 1 / A, y = 1 / B, half = 0.5 / (n.m >= 0 ? a.rhoF : b.rhoB), hit = (x - y) * (x - y), tight = 0.4 * Math.abs(x - y) * Math.max(x, y), k = n.K * Math.max(x * x, y * y);
        // The speed changes with the area, and part of that is lost: all of the difference where a jet shoots into a wide room, less where it has to squeeze.
        const m = through(2 * a.outF, 2 * b.outB, a.ZF + b.ZB, half * (y * y - x * x + (x > y ? hit : tight) + k), half * (x * x - y * y + (y > x ? hit : tight) + k));
        const full = m > 0 ? choke(a.rhoF, a.uF, a.ZF * a.SF, Math.min(A, B)) : choke(b.rhoB, b.uB, b.ZB * B, Math.min(A, B)), w = n.m = clamp(m, -full, full);
        gas.far(a, w, 2 * a.outF - a.ZF * w, b.hB); gas.near(b, w, 2 * b.outB + b.ZB * w, a.hF);
      } else if (n.kind === 'meet') {
        // The joint is a small room. What flows in fills and heats it, what leaves empties it; a stream that turns in loses part of its push.
        const { ins, outs, strict } = n; let into = 0, heat = 0, brought = 0, push = 0, asked = 0;
        for (let k = 0; k < ins.length; k++) { const a = ins[k], loss = 0.125 / (a.rhoF * a.SF * a.SF), full = choke(a.rhoF, a.uF, a.ZF * a.SF, a.SF); let free = through(2 * a.outF, n.p, a.ZF, loss, loss);
          if (strict && 2 * a.outF < n.p + n.push) free = -through(n.p + n.push, 2 * a.outF, a.ZF, 4 * loss, 4 * loss);
          const m = clamp(free, -n.crit * a.SF, full); gas.far(a, m, 2 * a.outF - a.ZF * m, n.h); if (strict) { const w = 4 * loss * m * m * m; if (m > 0) { brought += m; push += w; } else asked -= w; } into += m; heat += m * (m > 0 ? a.hF : n.h); }
        for (let k = 0; k < outs.length; k++) { const b = outs[k]; let free = (n.p - 2 * b.outB) / b.ZB;
          // In a ring of pipes the books have to be right: gas that leaves the joint has to be brought up to speed, and that costs pressure. The steady flow
          // brings along two fifths of what it had (a bend and a merge cost the rest), but a wave has to pay in full. Without this, the ring feeds itself and howls.
          const cost = strict ? 0.5 / (b.rhoB * b.S * b.S) : 0; if (strict && n.p + n.push > 2 * b.outB) free = through(n.p + n.push, 2 * b.outB, b.ZB, cost, cost);
          const m = clamp(free, -choke(b.rhoB, b.uB, b.ZB * b.S, b.S), n.crit * b.S); gas.near(b, m, 2 * b.outB + b.ZB * m, n.h); if (strict) { const w = cost * m * m * m; if (m < 0) { brought -= m; push -= w; } else asked += w; } into -= m; heat -= m * (m > 0 ? n.h : b.hB); }
        if (strict) n.push += Math.min(1, 50 * dt) * ((brought > 0 ? 0.4 * Math.min(push, asked) / brought : 0) - n.push);
        const g = G - 1, M = (P0 + n.p) * n.V * CPG / (R * n.h), U = M * n.h / G; // mass in it, and energy
        const now = Math.max(U * 0.5, U + heat * dt); n.p = clamp(now * g / n.V - P0, -0.9 * P0, 14 * P0); n.h = clamp(now * G / Math.max(M * 0.5, M + into * dt), 2.4e5, 3e6); n.crit = 0.67 * (P0 + n.p) / Math.sqrt(R * n.h / CPG);
      } else {
        // A turbine: the gas has to squeeze through it, and what pressure it loses turns the wheel.
        // It chokes like any nozzle: beyond about twice the pressure behind it, only more pressure in front gets more gas through. That is what drives it.
        n.gate += 0.0015 * ((n.goal || 0) - n.gate); const a = n.a, b = n.b, area = n.area * (1 + 2.4 * n.gate), back = Math.min(n.pu || P0, n.pd || P0), over = Math.max(400, Math.abs((n.pu || P0) - (n.pd || P0))), r = over / orifice(back + over, back, a.TF, area);
        const m = 2 * (a.outF - b.outB) / (a.ZF + b.ZB + r); n.m += 0.4 * (m - n.m);
        const past = s.boost.gate === 'air' && m > 0 ? m * 2.4 * n.gate / (1 + 2.4 * n.gate) : 0; this.scream += past;
        const pu = P0 + 2 * a.outF - a.ZF * m, pd = P0 + 2 * b.outB + b.ZB * (m - past); n.pu = clamp(pu, 0.5 * P0, 14 * P0); n.pd = clamp(pd, 0.5 * P0, 14 * P0);
        // What the wheel takes out, the gas behind it no longer has.
        let work = 0; if (m > 0 && pu > pd) { work = n.eff / (1 + 2.4 * n.gate) * a.hF * (1 - Math.pow(pd / pu, 0.25)); this.power[n.stage] += work * m; }
        gas.far(a, m, pu - P0, b.hB); gas.near(b, m - past, pd - P0, a.hF - work);
      }
    }
    for (let i = 0; i < pipes.length; i++) { const p = pipes[i]; if (p.closed) { gas.far(p, 0, 2 * p.outF, 9e5); if (p.closed === 2) gas.near(p, 0, 2 * p.outB, 9e5); } }
    this.fires(dt);

    // ---- the open ends: what doesn't bounce back is what we hear
    let L = 0, Rr = 0, skin = 0;
    for (let i = 0; i < this.tips.length; i++) {
      const t = this.tips[i], a = t.a, w = this.open1(t, dt), u = Math.abs(t.m) / (a.rhoF * a.SF);
      // The gas rushes where it leaves the tip: with the cube of its speed, and in low, soft tones, the lower the wider and slower the jet is. It is wind, not static.
      const kj = Math.min(0.5, 2 * PI * (200 + 0.25 * u / t.r) * (this.two ? 2.5 : 1) * dt), j = u * u * u / a.c * a.rhoF * 0.006 * (this.two ? 10 : 1) * air / Math.sqrt(kj) * this.both(); t.n1 += kj * (j - t.n1); t.n2 += 2 * PI * 120 * dt * (t.n1 - t.n2);
      const raw = w;
      // Off to the side of a pipe the highest tones are weaker: they leave straight ahead.
      t.side += (1 - Math.exp(-2 * PI * 200 / t.r * dt)) * (raw - t.side); const sound = t.side + t.r / 2 * (t.n1 - t.n2); // the hiss is made in the open air, so it goes everywhere
      if (t.bank === 0) L += sound; else if (t.bank === 1) Rr += sound; else { L += sound * 0.7; Rr += sound * 0.7; }
    }
    for (let i = 0; i < this.shells.length; i++) {
      const q = this.shells[i], x = q.a.outF; q.lp += (1 - Math.exp(-q.a.c * 0.95 / q.r * dt)) * (x - q.lp);
      q.y += (1 - Math.exp(-2 * PI * 800 * dt)) * (q.r / 2 * (x - q.lp) * 1.2 / q.a.rhoF * q.share - q.y);
      q.low = (q.low || 0) + (1 - Math.exp(-2 * PI * 110 * dt)) * (q.y - (q.low || 0)); const y = q.y - q.low; // sheet metal hardly moves at the lowest tones
      skin += q.bank === 2 ? y * 1.4 : y;
    }
    for (const q of this.walls) { let x = 0; for (const p of q.list) x += p.outF; for (let k = 0; k < 3; k++) skin += q.g[k] * q.f[k].run(x); }
    this.skinLow += 0.45 * (skin - this.skinLow); out[5] = this.skinLow;
    if (this.tips.length && this.layout.cyl.every((c) => c.bank === 0) && this.tips[0].bank === 0) { L *= 0.7; Rr = L; }
    if (this.turbo && s.boost.gate === 'air') { const y = this.charger.scream(this.scream, this.both()); this.scream = 0; L += y * 0.7; Rr += y * 0.7; }
    out[0] = this.round(this.edge[0], L); out[1] = this.round(this.edge[1], Rr);

    // ---- intake: the mouth of the air box
    // A wheel or rotors in the way keep most of the pulses in.
    const A = this.air; A.gone = (A.gone ?? intakeFlow) + (charged ? 0.35 : 1) * (intakeFlow - (A.was ?? intakeFlow)); A.was = intakeFlow; A.gone += (intakeFlow - A.gone) * 20 * dt; const takes = Math.min(charged ? A.gone : intakeFlow, choke(duct.rhoF, duct.uF, duct.ZF * duct.SF, duct.SF));
    // Single throttles stand in the box itself, all others at the end of the duct. Without a box around them, each is a mouth of its own.
    const bare = this.itb && !charged ? s.intake.openness ** 2 : 0; gas.far(duct, this.itb ? 0 : takes, 2 * duct.outF - (this.itb ? 0 : duct.ZF * takes), CPA * this.Tp);
    // From the mouth into the box, through the paper of the filter, which swallows a little sound (4%: without it a small intake sings by itself at the pitch
    // of its duct), and from the box into the duct. Along the pipes, the air in the mouth flows backwards: its far end is the open one.
    // The paper, the soft walls and the foam of a box also soak up what swings to and fro (SOAK), but not the steady stream, so it costs no power. Without it
    // the intake honked on one note, louder than the exhaust.
    { const hm = 0.5 / (mouth.rhoB * mouth.S * mouth.S), full = P0 + box.q, soak = this.itb ? 0 : SOAK, md = fits(duct, through(box.q + soak * duct.ZB * box.md, 2 * duct.outB, duct.ZB * (1.04 + soak), 0.55 / (duct.rhoB * duct.S * duct.S), 0), full, T0), mm = fits(mouth, through(box.q + soak * mouth.ZB * box.mm, 2 * mouth.outB, mouth.ZB * (1 + soak), hm, hm * box.K), full, T0);
      gas.near(duct, md, 2 * duct.outB + duct.ZB * md, CPA * T0); gas.near(mouth, mm, 2 * mouth.outB + mouth.ZB * mm, CPA * T0); box.md += (md - box.md) * 40 * dt; box.mm += (mm - box.mm) * 40 * dt; const k = 1.4 * R * T0 / box.V * dt; box.q = clamp(box.q - k * (md + mm + (this.itb ? takes * (1 - bare) : 0)) / (1 + k * (1 / duct.ZB + 1 / mouth.ZB)), -0.6 * P0, 0.6 * P0); } // with what the pipes give back in this step: without that a small box fed itself and hummed
    const drawn = this.open1(this.lips, dt) + bare * (intakeFlow - (A.last || 0)) * fs / (4 * PI), hiss = this.both() * intakeFlow * intakeFlow / (this.throttleArea * (this.itb ? N : 1) * open + 1e-5) * 0.004 * air;
    A.hs = (A.hs || 0) + 0.15 * (hiss - (A.hs || 0)); A.last = intakeFlow; A.lp += A.a * (drawn - A.lp);
    out[2] = (A.lp + A.hs * 2.4) * 1.2;

    // ---- metal
    // Metal gives way a little when it is struck, so no blow is over within one step. Without this, every tick is a crack with all tones in it, and forty
    // of those a second are a buzz.
    let mech = 0; const B = this.blow; B.h += B.fast * (slam * 1.0e-5 - B.h); B.t1 += B.hard * (this.tick - B.t1); B.t2 += B.hard * (B.t1 - B.t2); this.tick = 0; const hit = B.h, tk = B.t2 * 1.6;
    for (const o of this.modes) { const y = o.g * hit + o.a1 * o.y1 + o.a2 * o.y2; o.y2 = o.y1; o.y1 = y; mech += y; }
    for (const o of this.ticks) { const y = o.g * tk * 0.12 + o.a1 * o.y1 + o.a2 * o.y2; o.y2 = o.y1; o.y1 = y; mech += y; }
    this.noise.a += 0.12 * (this.both() - this.noise.a);
    mech += knockRing * 3e-6 + this.noise.a * 0.05 * Math.pow(this.rpm / 3000, 1.3);
    // Chain and gears: two whines tied to the crank.
    mech += 0.0022 * this.chain * Math.pow(this.rpm / 4000, 1.3) * (Math.sin(this.crank * RAD * 21) + 0.6 * Math.sin(this.crank * RAD * 38)) * (1 + this.noise.a * 4);
    if (this.starter && !this.recorded) mech += 0.14 * Math.sin(this.crank * RAD * 132) + 0.07 * Math.sin(this.crank * RAD * 264);
    // Belts, pumps and valve gear are what one hears of an idling engine from the front.
    out[3] = mech * 0.9 * (1 + 2.2 * Math.exp(-Math.max(0, this.rpm - 600) / 1500)) + this.fuelNoise();
    out[4] = this.charge(dt, intakeFlow);

    this.turnCrank(torque, dt);
    gas.step(); this.w = (w + 1) & 0x3fffffff;
    this.sum.map += this.pp; this.sum.n++;
    return out;
  }

  // Gas in and out of a two-stroke cylinder, for one step. Gives the flow out of the exhaust port, the pressure behind it and the pressure at the reeds.
  twoStroke(c, K, V, phi, p, pp, rp, kc0, cooled, air) {
    const dt = this.dt, gas = this.gas, x = (V - this.Vc) / this.A, ex = K.exhaust(x) * c.own * (c.gust || 1), back = 2 * pp.outB, cv = R / 0.33; let m = 0; c.p = p;
    if (ex > 1e-9) {
      m = this.valveFlow(p, c.T, P0 + back, pp.TB, pp.ZB, ex, kc0 * c.T / V, 0.5 / (pp.rhoB * pp.S * pp.S));
      if (m > 0) {
        const dm = Math.min(m * dt, c.m * 0.4), T = c.T; const [f, a] = K.leave(dm, c); c.pocket.fuel += f; c.pocket.air += a; c.flowOut += dm;
        c.T -= dm * R * T / (c.m * cv); c.m -= dm; this.egtSum = (this.egtSum || 0) + dm * T; this.egtM = (this.egtM || 0) + dm;
      } else { const dm = -m * dt; K.take(dm, c); c.T += dm * (pp.TB * (cv + R) - cv * c.T) / ((c.m + dm) * cv); c.m += dm; }
    }
    const n = this.noiseOf(m, ex, pp, air), after = clamp(back + pp.ZB * (m + n), -0.9 * P0, 14 * P0); gas.near(pp, m + n, after, CPG * c.T); c.p = c.m * R * c.T / V;
    const share = this.inj.inCyl ? 0 : 1 / (1 + this.fuel.afr * (c.lambda || 1) / this.dry), q = K.step(dt, x, V, this.Vc, c, rp, share, Math.max(220, rp.TF - cooled), phi, gas); this.sum.gave = (this.sum.gave || 0) + q * dt * share; this.sum.in = (this.sum.in || 0) + q * dt * (1 - share);
    return [m, after, 2 * rp.outF - rp.ZF * q];
  }

  // The open end of a pipe. The air in front of it has to be pushed out of the way (0.61 radii of it swing along), and what isn't thrown back is sound.
  // Gives the pressure one metre away, from how fast the volume that comes out changes.
  open1(t, dt) {
    const a = t.a, Z = a.ZF, J = 2 * a.outF, into = t.m < 0 ? 1.5 / (2 * 1.2 * a.SF * a.SF) * -t.m : 0, free = (J + Z * t.mL) / (2 * Z + into), most = choke(a.rhoF, a.uF, Z * a.SF, a.SF), m = t.m = Math.min(free, most), p = J - Z * m, k = 0.6133 * t.r / (a.SF * dt);
    // At the speed of sound the pressure that is left over no longer moves the air outside any faster: it goes on in the jet.
    const hold = free > most ? (m - t.mL) * k : p - into * m; t.mL += hold / k; this.gas.far(a, m, p, CPA * T0); return 0.4076 * t.r * hold * 1.2 / a.rhoF;
  }

  // The front of a pulse is never as sharp in the open air as in a straight, still pipe: swirl and hot streaks tear it up on the way. So the pressure
  // can only jump so far at once, measured by how loud the exhaust is as a whole. The solver makes the shock waves by itself; sound.rasp is how much of their edge is left.
  round(q, x) {
    q.e += this.edgeE * (x * x - q.e); const loud = Math.sqrt(q.e), top = (loud * (0.21 + 0.36 * loud / (loud + 15)) * this.s.sound.rasp + 1e-4) * 48000 / this.fs;
    q.y += top * Math.tanh((x - q.y) / top); return q.y;
  }

  // Injectors click open and shut once per cylinder and cycle, and what feeds them runs along with the engine.
  fuelNoise() {
    const s = this.s, J = this.inj; if (this.rpm < 60 || !this.ignition) return 0;
    const batch = J === INJECTION.batch && !this.diesel, slot = batch ? 360 : 720 / this.N, at = Math.floor(this.crank / slot); let kick = 0;
    if (at !== this.slot) { this.slot = at; const cut = this.overrun || this.cut > 0; if (!cut) kick = this.diesel ? this.pump.tick * 0.8 : J.tick * (J.inCyl ? Math.sqrt(s.fuel.railPressure / 200) : 1) * (batch ? Math.sqrt(this.N) : 1) * (0.6 + 0.8 * ((at * 0.618 + 0.3) % 1)) * (0.8 + 0.4 * this.rnd()); } // no two injectors are alike
    const B = this.blow; B.k1 += B.soft * (kick * 0.7 - B.k1); B.k2 += B.soft * (B.k1 - B.k2); kick = B.k2;
    const a = this.crank * RAD; let y = 0;
    this.clicks.forEach((o, i) => { const v = o.g * kick * (0.9 + 0.2 * (i % 2)) + o.a1 * o.y1 + o.a2 * o.y2; o.y2 = o.y1; o.y1 = v; y += v; });
    y *= 1.1;
    if (this.diesel) y += this.pump.gears * 0.02 * Math.pow(this.rpm / 2000, 0.8) * (Math.sin(a * 17) + 0.5 * Math.sin(a * 34));
    else if (J.inCyl) y += 0.012 * Math.pow(this.rpm / 3000, 0.7) * Math.sin(a * 1.5) * Math.sin(a * 12); // the high-pressure pump on the cam
    else if (J === INJECTION.mech) y += 0.02 * Math.pow(this.rpm / 3000, 0.9) * (Math.sin(a * 5) + 0.6 * Math.sin(a * 10));
    return y;
  }

  // Flow out of the cylinder (above 0) or into it. The pressure on both sides gives way as it flows, so it is solved for, not guessed.
  // D: what stands behind a stream out of the pipe pushes it in: its speed counts as pressure.
  valveFlow(p, T, pd, Td, Z, area, kc, D) {
    const d = p - pd; if (d === 0) return 0;
    const outward = d > 0, k = kc * 1.05 + Z; let lo = 0, hi = Math.abs(d) / k;
    let m = Math.min(hi, outward ? orifice(p, Math.max(pd, 1e3), T, area) : orifice(pd, p, Td, area));
    if (m <= 0) return 0;
    for (let i = 0; i < 5; i++) {
      const pu = outward ? p - kc * m : pd - Z * m + D * m * m, pl = outward ? pd + Z * m : p + kc * m;
      const f = pu > pl ? orifice(pu, Math.max(pl, 1e3), outward ? T : Td, area) - m : -m;
      if (f > 0) lo = m; else hi = m;
      const guess = m + 0.5 * f; m = guess > lo && guess < hi ? guess : 0.5 * (lo + hi);
    }
    return outward ? m : -m;
  }

  noiseOf(m, area, pipe, amount) {
    if (area < 1e-9) return 0;
    const u = Math.min(1, Math.abs(m) / (area * 180 + 1e-9)); // near 1 the gap is choked
    this.noise.b += 0.15 * (this.both() - this.noise.b);
    return m * u * (this.two ? 0.6 : 0.045) * amount * this.noise.b;
  }

  fresh(c, dm) {
    let f = c.inject && !this.diesel ? dm / (1 + this.fuel.afr * c.lambda / this.dry) : 0;
    // Fuel that goes straight into the cylinder takes no room from the air that comes in.
    const extra = f * this.inj.inCyl * (1 + 1 / (this.fuel.afr * c.lambda)); f = f * (1 - this.inj.inCyl) + extra; c.m += extra;
    c.fuel += f; c.newAir += dm - f + extra; c.newFuel += f;
  }

  decideFuel(c) {
    const s = this.s, load = clamp((this.pp + P0) / P0, 0.2, 3);
    const rich = clamp((Math.max(this.throttle, load - 0.35) - 0.55) / 0.35, 0, 1);
    c.lambda = s.fuel.lambdaCruise + (s.fuel.lambda - s.fuel.lambdaCruise) * rich;
    if (this.rpm < s.ecu.idle * 0.8) c.lambda = Math.min(c.lambda, this.two && this.starter ? 0.75 : 0.9);
    if (this.cold > 0) c.lambda = Math.min(c.lambda, 1 - s.cold.choke / 100 * 0.87 * Math.min(1, this.cold));
    const J = this.inj, i = this.cyl.indexOf(c);
    if (J.film && !this.diesel) {
      // Fuel on the walls follows the pedal late: lean for a moment when it opens, rich when it shuts. The far cylinders get less of it.
      c.lambda /= clamp(1 + J.film * clamp((this.wet - load) / load, -0.8, 1.6), 0.7, 1.5);
      c.lambda *= 1 + J.spread * (((i * 0.618 + 0.37) % 1) * 2 - 1) * 1.6 + J.spread * (this.dice() * 2 - 1) * 0.5;
    }
    // A constant-flow pump only knows the engine speed, so off full load there is too much.
    if (J === INJECTION.mech && !this.diesel) c.lambda *= 1 - 0.13 * (1 - rich);
    if (s.fuel.injectorSize > 0 && !this.diesel && J !== INJECTION.carb) {
      // What the injector can pass in the time it has, against what this charge asks for.
      const push = J.inCyl === 1 ? Math.sqrt(s.fuel.railPressure / 200) * 2.4 : 1, most = s.fuel.injectorSize / 60 * 0.75e-3 * 120 / Math.max(this.rpm, 300) * J.time * push;
      const asks = Math.max(1e-9, (c.airWas || 0) / (this.fuel.afr * c.lambda)); if (asks > most) c.lambda *= Math.min(2.2, asks / most);
    }
    c.spark = true;
    // Without injectors nothing stops the fuel. Only the spark can go.
    if (this.two && !J.inCyl) { if (!this.ignition || this.cut > 0 || this.car.shift > 0) c.spark = false; return true; }
    if (!this.ignition) return false;
    if (this.cut > 0) {
      if (s.ecu.limiter === 'spark' || this.launch) { c.spark = false; return true; }
      if (s.ecu.limiter === 'soft') return this.rnd() > 0.55;
      return false;
    }
    if (this.car.shift > 0) { c.spark = false; return this.rnd() < s.ecu.pops ** 0.6 * 0.8; }
    if (this.overrun) {
      if (s.ecu.antilag && this.turbo) { c.spark = this.rnd() < 0.25; c.lambda = 0.8; return true; }
      // Less and less as the pipes cool down.
      // Wet walls go on giving off fuel for a moment.
      const drip = this.inj.film * 0.5 * Math.exp(-this.overFor / 0.55); if (drip > 0.02 && this.rnd() < drip) { c.spark = this.rnd() < 0.5; c.lambda = 1; return true; }
      const much = s.ecu.pops ** 0.6; if (this.rnd() < much * 0.8 * Math.exp(-this.overFor / (0.6 + 3 * much))) { c.spark = this.rnd() < 0.35; c.lambda = 0.75; return true; }
      return false;
    }
    // What is left out now is missed only when that cylinder's turn comes. Three in a row would stop a light engine.
    const skip = (this.weak > 0 || this.misses > 0) && this.dice() < this.weak * 0.85 + this.misses && (this.missed || 0) < (this.N > 4 ? 1.3 : 0.9); this.missed = (this.missed || 0) * 0.6 + (skip ? 1 : 0);
    return !skip;
  }

  // The flame starts as a kernel at the plug and grows as a ball, until it meets the piston and the walls. Eddies carry it into the fresh gas at the speed
  // they turn at, and what they have wrapped up burns from their edges (Blizard and Keck). How fast the flame eats into still gas follows from pressure,
  // temperature and mixture (Metghalchi and Keck). So bore, compression, engine speed, boost, mixture and timing all change the burn by themselves.
  flame(c, V, dt) {
    const Tu = c.Tr * Math.pow(Math.max(0.3, c.p / c.pr), 0.25), ru = c.p / (R * Tu), SL = c.slow0 * Math.pow(Tu / 298, c.kT) * Math.pow(c.p / 101325, c.kp), up = c.stir * Math.cbrt(ru / c.rho0), h = V / this.A;
    const thin = 1 + 2100 / Tu, vol = V * (c.mb * thin + c.me - c.mb) / (c.mb * thin + 1 - c.mb), ball = Math.cbrt(vol * 3 / (2 * PI)), r = ball < h ? ball : Math.sqrt((vol + PI * h * h * h / 3) / (PI * h)), full = vol / V, area = (r < h ? 2 * PI * r * r : 2 * PI * r * h) * Math.sqrt(Math.max(0.003, 1 - full * full));
    const L = Math.min(0.35 * h, 0.012), fine = L * Math.sqrt(15 * 5.5e-5 / (ru * up * L)), tau = fine / SL, eat = ru * area / c.m;
    c.grab = c.me < 1 ? eat * (SL + up * (1 - Math.exp(-r / Math.max(L, 1e-3)))) : 0; c.rate = Math.min(1 / dt, eat * SL + Math.max(0, c.me - c.mb) / tau);
  }

  // The charge is in: how will it burn?
  closeIntake(c) {
    const s = this.s, F = this.fuel; c.pr = c.p; c.Tr = c.T; c.knocked = false; c.on = false; c.ready = true; c.retard *= 0.985;
    let airIn = Math.max(1e-9, (c.m - c.burnt - c.fuel) * this.dry);
    c.airWas = airIn; this.sum.air += airIn; this.sum.fuel += c.fuel; const res = clamp(c.burnt / c.m, 0, 1); c.slow = Math.max(0.05, 1 - 1.8 * Math.max(0, res - 0.1)); this.sum.residual += res; // burnt gas in the charge holds knock back
    if (this.diesel) {
      const idleShare = clamp((s.ecu.idle * 1.15 - this.rpm) / s.ecu.idle * 0.5 + this.idleAir / this.idleBase * 0.06, 0.03, 0.6);
      const top = 1 / Math.max(1.02, s.fuel.lambda), pedal = this.mode === 'hold' ? Math.max(0.05, this.throttle) : Math.max(this.throttle, this.rpm < s.ecu.idle * 1.6 ? idleShare : 0);
      let f = c.inject ? airIn / F.afr * top * pedal : 0;
      if (this.mode === 'hold' && this.throttle < 0.03) f = airIn / F.afr * 0.12;
      if (this.cut > 0) f = 0;
      c.fuel = f; c.burnFuel = f; this.sum.fuel += f; c.heat = f * F.lhv * 0.97;
      const D = this.pump, pilot = s.fuel.dieselSystem === 'rail' ? s.fuel.pilot : 0;
      c.pre = clamp((0.5 - 0.4 * pedal) * D.premix * (pilot === 0 ? 1.5 : pilot === 1 ? 1 : pilot === 2 ? 0.72 : 0.55), 0.05, 0.8); c.dur = (34 + 42 * pedal + this.rpm / 400) * D.slow; c.start = (this.mapAdvance ?? 6 + this.rpm / 900) + s.ignition.trim; c.ready = f > 0; this.sparkNow = c.start;
      return;
    }
    const lambda = c.fuel > 1e-10 ? airIn / (c.fuel * F.afr) : 9;
    // The flame is fast when the gas is stirred up (it keeps pace with the engine speed, nearly) and slow when it is thin, too rich or full of burnt gas.
    const mix = 1 + 5.5 * (lambda - 0.9) ** 2, dirt = 1 + 1.4 * res + 6 * res ** 2.5;
    let dur = 62 * Math.pow(Math.max(this.rpm, 300) / 3000, 0.27) * mix * dirt * Math.pow(this.bore / 0.088, 0.4) * Math.pow(10.5 / s.block.compression, 0.25) * Math.pow(P0 / clamp(c.pr, 2e4, 4e5), 0.1) / F.burn;
    // A coarse spray hasn't mixed yet when the engine turns fast.
    const coarse = this.inj.inCyl * clamp(1 - s.fuel.railPressure / 180, 0, 1) * clamp(this.rpm / 5000, 0.2, 1.6);
    const shaky = clamp((this.two ? 0.034 + 0.166 * s.two.scatter : 0.034) + 0.1 * coarse + 0.75 * Math.max(0, res - 0.1) ** 1.3 + 0.25 * Math.max(0, lambda - 1.12), 0, 0.4); let luck = (this.dice() * 2 - 1) + (this.dice() * 2 - 1);
    // The engine control times the spark so that half of the charge has burnt 8 degrees after the top. It learns from every cycle how long that takes.
    if (c.half > 5 && c.guess > 5 && !c.knocked) this.learnt += 0.06 * (clamp(c.half / c.guess, 0.4, 2.5) - this.learnt);
    c.guess = 0.517 * dur - 1; c.half = 0; const best = c.guess * this.learnt - 8;
    // What the flame meets: how much the charge swirls (it keeps its own from the intake stroke, no two cycles the same), and how readily it burns.
    const phiF = 1 / clamp(lambda, 0.5, 2), sl = Math.max(0.05, 0.305 - 0.549 * (phiF - 1.21) ** 2) * F.burn; c.slow0 = sl * Math.max(0.08, 1 - 2.1 * Math.min(0.42, res)) / (1 + 0.12 * this.cold); c.kT = 2.18 - 0.8 * (phiF - 1); c.kp = -0.16 + 0.22 * (phiF - 1);
    c.stir = (this.two ? 1.25 : 1) * SWIRL * 4 * this.r * Math.max(this.rpm, 150) / 60 * clamp(1 - shaky * luck * 1.6, 0.35, 1.8) * (1 - 0.35 * coarse) + 0.25; c.rho0 = c.pr / (R * c.Tr);
    const calm = this.throttle < 0.05 && this.mode !== 'hold' ? clamp((s.ecu.idle * 1.9 - this.rpm) / (s.ecu.idle * 0.5), 0, 1) : this.throttle < 0.03 ? 1 : 0;
    let adv = clamp((this.mapAdvance ?? Math.min(50, best * (1 - 0.45 * calm))) + s.ignition.trim + (this.throttle < 0.05 && this.mode !== 'hold' ? this.idleTrim - 12 * this.weak : 0) - c.retard, -35, 65);
    if (this.two && this.rpm < s.ecu.idle * 0.4) adv = Math.min(adv, 2); // or it kicks back
    c.dur = clamp(dur * (1 + 0.12 * this.cold), 18, 190); c.start = adv + c.late; this.sparkNow = adv;
    // A two-stroke lives with more burnt gas: hot as it is and stirred by the squish, it still lights. Beyond that a turn is missed, and the next one has twice the
    // fresh charge: the four-stroking of an idling two-stroke.
    const burnable = Math.min(c.fuel, airIn / F.afr), dirty = this.two ? 0.58 : 0.48;
    if (this.two && this.rpm < s.ecu.idle * 0.7) luck = Math.max(0, luck); let good = (0.95 - 0.09 * coarse) * (1 - shaky * 0.7 * (Math.max(0, luck * -1) - (this.two ? 0.33 : 0)));
    if (lambda > 1.75 || lambda < 0.42 || res > (this.two ? (this.rpm < s.ecu.idle * 0.75 ? 0.95 : c.dead > 1 ? 0.88 : 0.82) : 0.7) || (res > dirty && !(this.two && (c.dead > 1 || this.rpm < s.ecu.idle * 0.75)) && this.dice() < (res - dirty) * (this.two ? 1.5 : 1.8))) { c.ready = false; good = 0; c.dead = (c.dead || 0) + 1; } else c.dead = 0; // it didn't light
    // Cars don't start on the first turn.
    c.burnFuel = burnable * good; c.heat = c.burnFuel * F.lhv * c.force;
  }

  // Unburnt fuel that reached the exhaust goes off there when it is hot enough.
  fires(dt) {
    this.popWait = (this.popWait || 0) - dt;
    for (const k of this.pockets) {
      if (k.left > 0) {
        // A sharp front, then it dies away.
        k.age += dt; const x = k.age / k.rise, y = x < 1 ? x : Math.exp(-(k.age - k.rise) / k.fall);
        const q = k.peak * y * (1 + 0.5 * this.both());
        this.gas.burn(k.pipe, q * dt * 1150 * Math.max(700, k.pipe.T));
        if (y < 0.01) k.left = 0;
        continue;
      }
      if (k.fuel <= 0) continue;
      const hot = Math.max(this.egt * 0.9, this.metal * 0.95), one = this.total / this.N * 1.2 / this.fuel.afr;  // fuel of one full cylinder
      k.fuel *= 1 - dt * 2.5; k.air *= 1 - dt * 2.5;
      // While the engine burns its fuel the way it should, what is left over is thinned by the burnt gas around it and glows away. It takes a cut
      // spark or fuel meant for it to make a bang.
      const wild = (this.overrun && this.worked > 0.2) || this.cut > 0 || this.car.shift > 0; if (!wild) { const x = 1 - dt * 30; k.fuel *= x; k.air *= x; continue; }
      const usable = Math.min(k.fuel, (k.air + one * 2.2) / this.fuel.afr * 1.2);
      // It takes a while to gather and to find a spark or a glowing spot, then all of it goes at once. In recordings there are five to ten bangs a second,
      // in bursts, each of them 10 to 20 dB above the engine. If every bit went off as it came, they would run together into a hiss.
      if (usable > one * 0.08 && hot > 600 && this.popWait <= 0 && this.rnd() < dt * 60 * clamp((hot - 560) / 200, 0.2, 2) * Math.min(3, usable / (one * 0.3))) {
        this.popWait = this.rnd() < 0.4 ? 0.02 + 0.05 * this.rnd() : 0.06 - Math.log(1 - 0.98 * this.rnd()) * 0.11 * (1.6 - this.s.ecu.pops);
        const Q = usable * this.fuel.lhv * 0.75, mass = Q / (1150 * hot); // as if that much gas appeared
        k.rise = 0.00025 + 0.0004 * this.rnd(); k.fall = 0.0012 + 0.0022 * this.rnd(); k.peak = Math.min(0.9, mass / (k.fall + k.rise / 2)); k.age = 0; k.left = 1; k.fuel -= usable; k.air = 0;
        this.bangs = (this.bangs || 0) + 1;
        if (this.s.ecu.antilag && this.turbo) { const h = this.charger.hp; h.w = Math.min(h.top * 0.8, h.w + Q * 0.05 / Math.max(h.J * h.w, 0.05)); }
      }
    }
  }

  // Turbo or supercharger: pressure in front of the throttle, and its whistle.
  charge(dt, flow) {
    const C = this.charger; if (!C.on) return 0;
    const y = C.step(dt, flow, this.power, this.pp, this.throttle, this.rpm, this.diesel, this.rnd()); this.power[0] = this.power[1] = 0; this.lossTorque = C.loss; return y;
  }

  frictionTorque() {
    const Sp = 2 * this.s.block.stroke / 1000 * this.rpm / 60; // mean piston speed. A two-stroke runs on rollers and turns no cams.
    const bar = (this.two ? 0.3 + 0.018 * Sp + 0.0026 * Sp * Sp : 0.78 + 0.022 * Sp + 0.0030 * Sp * Sp + (this.diesel ? 0.45 : 0)) * this.s.block.friction * this.rub;
    return bar * 1e5 * this.total / (4 * PI) * Math.min(1, this.rpm / 60);
  }

  turnCrank(gas, dt) {
    const loss = this.frictionTorque() + (this.lossTorque || 0), net = gas - loss;
    this.sum.work += net * this.rpm;
    this.sum.turn = (this.sum.turn || 0) + this.rpm;
    if (this.mode === 'hold') { this.rpm += clamp(this.target - this.rpm, -30000 * dt, 30000 * dt); return; }
    let J = this.s.block.inertia, t = net;
    // A kick starter only pushes for a moment. Then the engine is on its own until the next kick.
    const K = this.kick, tempoNow = K ? tempo(this.pace ?? 1) : 1; this.kicked = this.starter ? (this.kicked || 0) + dt * tempoNow : 0; const turned = this.starter && !(K && this.kicked % K.every > K.stroke);
    if (turned && this.two && this.rpm < this.s.ecu.idle * 0.8) J += 0.05 * Math.min(1, this.total / 2e-4); // a light crank turns with the leg, or the armature, that swings it: without it the compression would throw it about
    const top = K ? 900 : 420; if (turned && this.rpm < top) t += (170 + this.total * 52000) * (1 - this.rpm / top) * (this.cranked ? clamp((this.cranked * (this.pace ?? 1) * 1.3 - this.rpm) / (this.cranked * (this.pace ?? 1) * 0.5), 0, 1) : 1); // cranked: the speed its recorded starter turns at
    const car = this.car;
    if (this.mode === 'drive') {
      if (car.shift > 0) { car.shift -= dt; if (car.shift <= 0) { car.shift = 0; car.gear = car.next; } }
      const ratio = car.ratios[car.gear - 1] * car.final, wheelRpm = car.v / car.wheel * ratio * 30 / PI;
      const drag = 0.42 * car.v * car.v + (car.v > 0.05 ? 0.014 * car.mass * 9.81 : 0) + car.brake * car.mass * 8 * (car.v > 0.05 ? 1 : 0);
      const slip = this.rpm - wheelRpm, cap = Math.max(250, 90000 * this.total * (1 + this.pb / P0) * 1.8);
      let grip = 0;
      if (car.shift <= 0) {
        // The clutch lets go below idle and slips until both sides turn alike.
        const bite = wheelRpm < this.s.ecu.idle * 1.15 ? clamp((this.rpm - this.s.ecu.idle * 1.05) / (900 + 1500 * this.pedal), 0, 1) * (this.launch ? 0 : 1) : 1;
        grip = clamp(slip * J * 9, -cap, cap) * bite;
      }
      t -= grip;
      const force = Math.min(grip * ratio / car.wheel, car.mass * 9.81 * 1.05);
      car.v = Math.max(0, car.v + (force - drag) / car.mass * dt);
      car.slip = slip;
    }
    this.rpm = Math.max(0, this.rpm + t / J * dt * 30 / PI);
    if (!this.ignition && !this.starter && this.rpm < 25) this.rpm = 0;
  }

  shift(up) {
    const c = this.car; if (this.mode !== 'drive' || c.shift > 0) return;
    const next = clamp(c.gear + (up ? 1 : -1), 1, c.ratios.length); if (next === c.gear) return;
    c.next = next; c.shift = up ? 0.09 : 0.14;
  }

  // Once per engine cycle: the averages the gauges show.
  endCycle() {
    const a = this.sum, s = this.stats; if (a.n < 8) return;
    s.torque = a.turn > 0 ? a.work / a.turn : 0;
    s.ve = a.air / (this.Vd * this.N * 1.204); s.lambda = a.fuel > 1e-9 ? a.air / (a.fuel * this.fuel.afr) : 0;
    s.map = (a.map / a.n + P0) / 1000; s.boost = this.pb / 6895; s.peak = a.peak / 1e5; s.knock = a.knock; s.residual = a.residual / this.N; s.fuel = this.two ? a.gave || 0 : a.fuel; s.delivery = (a.in || 0) / (this.Vd * this.N * 1.204); s.back = a.back / a.n / 1000; s.coolant = this.coolant - 273; s.metal = this.order[0].wallT; s.tail = this.order.at(-1).TF; this.fuelRate = s.fuel / (a.n * this.dt);
    if (this.egtM > 0) { const T = this.egtSum / this.egtM; this.egt += (clamp(T, 320, 1450) - this.egt) * clamp(a.n * this.dt * 6, 0, 0.5); this.egtSum = 0; this.egtM = 0; }
    s.egt = 330 + (this.egt - 330) * 0.84; s.spark = this.sparkNow; s.shaft = this.shaft * 30 / PI; s.retard = Math.max(...this.cyl.map((c) => c.retard));
    this.sum = { work: 0, air: 0, n: 0, peak: 0, map: 0, back: 0, fuel: 0, knock: 0, residual: 0, turn: 0 };
    this.cycle++; if (this.onCycle) this.onCycle(s);
  }
}
