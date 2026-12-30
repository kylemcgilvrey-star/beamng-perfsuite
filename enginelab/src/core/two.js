// What a two-stroke has instead of valves: ports in the cylinder wall that the piston opens and shuts, a crankcase that pumps the fresh charge up into the
// cylinder, reeds that let it in, and a pipe that first pulls the burnt gas out and then pushes the charge that followed it back in.
import { P0, T0 } from './air.js';
import { through } from './gas.js';

const R = 287, PI = Math.PI, RAD = PI / 180, clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const isTwo = (s) => s.block.strokes === 'two';
export const chambered = (s) => isTwo(s) && s.exhaust.header === 'chamber';
// Crank degrees from fire to fire of one cylinder.
export const cycleOf = (s) => (isTwo(s) ? 360 : 720);

// How far the piston has come down from the top, metres.
export function down(s, deg) { const r = s.block.stroke / 2000, l = s.block.rod / 1000, a = deg * RAD, sn = Math.sin(a); return r + l - r * Math.cos(a) - Math.sqrt(l * l - r * r * sn * sn); }
// The room above the piston at the top. A two-stroke only squeezes what is left once the exhaust port has shut, and that is how its compression is given.
export function chamberVolume(s) { const A = PI / 4 * (s.block.bore / 1000) ** 2, swept = A * (isTwo(s) ? down(s, 180 - s.two.exhaustDuration / 2) : s.block.stroke / 1000); return swept / (s.block.compression - 1); }

// How wide the power valve is open at this speed, 0 to 1.
export const powerValve = (s, rpm) => (!s.two.valve ? 1 : clamp((rpm - s.two.valveOpens) / Math.max(100, s.two.valveFull - s.two.valveOpens), 0, 1));

// The pipe that suits an engine (after Jennings and Bell): the wave the port sends out when it opens has to be back from the baffle just before the port
// shuts again, at the speed the pipe is tuned to. Millimetres.
export function pipeFor(s) {
  const T = s.two, one = s.block.bore ** 2 * PI / 4 * s.block.stroke / 1e6, port = Math.sqrt(4 / PI * (s.block.bore / 10 * T.exhaustWidth / 100) * (down(s, 180) - down(s, 180 - T.exhaustDuration / 2)) * 100 * 0.82) * 10;
  const head = clamp(port * 1.02, 16, 80), wave = 515, L = wave * T.exhaustDuration / 360 / (s.chamber.tuned / 60) / 2 * 1000; // from the piston to the middle of the baffle
  const belly = clamp(head * 2.65, 45, 240), stinger = clamp(head * (0.62 - 0.0002 * Math.min(200, one * 0.4)), 10, 50), end = head * 1.1, baffle = (belly - stinger) / 2 / Math.tan(11.5 * RAD), diffuser = L * 0.47, headLong = L * 0.31, rest = L - headLong - diffuser - baffle / 2, r5 = (x) => Math.round(x / 5) * 5, r1 = (x) => Math.round(x * 2) / 2;
  return { 'exhaust.primaryDia': r1(head), 'chamber.headerLength': r5(headLong), 'chamber.headerEnd': r1(end), 'chamber.diffuserLength': r5(diffuser), 'chamber.bellyDia': Math.round(belly), 'chamber.bellyLength': r5(Math.max(10, rest)), 'chamber.baffleLength': r5(baffle), 'chamber.stingerDia': r1(stinger), 'chamber.stingerLength': r5(stinger * 10) };
}
export const chamberLength = (s) => { const c = s.chamber; return c.headerLength + c.diffuserLength + c.bellyLength + c.baffleLength + c.stingerLength; };

// What to change on an engine that becomes a two-stroke, or stops being one.
export const turnInto = (s, kind) => {
  const N = s.block.cylinders, one = s.block.bore ** 2 * PI / 4 * s.block.stroke / 1000; // cc
  if (kind === 'two') return { 'intake.type': 'slide', 'intake.throttle': Math.round(clamp(6.1 * Math.cbrt(one), 14, 60)), 'intake.runnerDia': Math.round(clamp(6.3 * Math.cbrt(one), 18, 62)), 'intake.runnerLength': 90, 'two.reedArea': Math.round(clamp(one * 0.1, 3, 80)), 'exhaust.header': 'chamber', 'exhaust.cat': 'none', 'exhaust.muffler': 'straight', 'exhaust.mufflerLength': 300, 'exhaust.mufflerVolume': Math.round(clamp(one / 110, 1, 8) * 2) / 2, 'exhaust.packing': 0.5, 'exhaust.tailLength': 50, 'exhaust.flap': 0, 'exhaust.headerMetal': 'mild', 'exhaust.headerWall': 1, 'chamber.auto': true, 'chamber.tuned': Math.round(clamp(s.ecu.redline * 0.93, 3000, 16000) / 50) * 50, 'block.compression': 8.5, 'block.friction': 0.9, 'boost.type': 'none', 'fuel.injection': 'port', 'ecu.chop': 0, 'ecu.pops': 0, 'ecu.idle': 1600, 'two.valveOpens': Math.round(s.ecu.redline * 0.6 / 50) * 50, 'two.valveFull': Math.round(s.ecu.redline * 0.8 / 50) * 50, ...(s.fuel.type === 'diesel' ? { 'fuel.type': 'p98' } : {}) };
  return { 'intake.type': N > 1 ? 'plenum' : 'slide', 'exhaust.header': 'merge', 'block.compression': 11, 'exhaust.primaryDia': 44.5, 'exhaust.tipDia': 60, 'ecu.idle': Math.min(s.ecu.idle, 1400) };
};

// ---------------------------------------------------------------- one cylinder's ports, crankcase and reeds

const BINS = 512, E_REED = 55e9, RHO_REED = 1550;
export class Ports {
  constructor(s, old) {
    this.s = s; const T = s.two, mm = 1e-3, B = s.block.bore * mm; this.B = B; this.Vd = PI / 4 * B * B * s.block.stroke * mm; this.bdc = down(s, 180);
    this.Vlow = this.Vd / (T.case - 1); // crankcase and transfer ducts with the piston at the bottom
    this.xt = down(s, 180 - T.transferDuration / 2); this.Wt = B * T.transferWidth / 100; this.topens = 180 - T.transferDuration / 2;
    this.Wx = B * T.exhaustWidth / 100; this.Lt = 1.5 * Math.cbrt(this.Vd); this.k = this.k0 = 1 + 4 * T.scavenging; // how the leaving gas thins out: 1 is stirred up, more is pushed out in front of the charge
    // A reed: a strip of carbon or glass fibre, 38 mm from its screws to its tip on a 250.
    const l = this.l = 0.0376 * Math.cbrt(this.Vd / 2.5e-4), t = T.reedThick * mm; this.w0 = 3.52 / (l * l) * Math.sqrt(E_REED * t * t / (12 * RHO_REED)); this.push = 1.5 * l ** 4 / (E_REED * t ** 3); // tip lift for each pascal
    this.stop = T.reedLift * mm; this.S = T.reedArea * 1e-4; this.wide = this.S / (0.7 * l);
    this.x = old?.x || 0; this.v = old?.v || 0; this.hit = 0; this.reed = T.induction === 'reed'; this.kind = T.induction;
    this.xi = down(s, 180 - T.portDuration / 2) ; this.skirt = 0; // piston port: open for this long around the top
    this.m = 0; this.T = old?.T || T0 + 45; this.b = old?.b || 0; this.f = old ? old.f : 0.07; this.p = P0; this.q = 0; this.mt = 0; this.V = 0; // the charge down there: mass, temperature, burnt share, fuel share
    this.bin = this.Vd * 1.2 / 60; this.stack = new Float32Array(BINS * 6); this.top = -1; this.nw = this.nb = this.nf = 0; this.bm = 0; this.bb = 0; this.bf = 0; this.latch(old ? old.open : 1); this.given = 0; this.old = old;
  }
  room(V, Vc) { return this.Vlow + this.Vd - (V - Vc); }
  // Once per turn: where the power valve stands.
  latch(open) { const T = this.s.two; this.open = open; const d = T.valve ? T.valveDuration + (T.exhaustDuration - T.valveDuration) * open : T.exhaustDuration; this.opens = 180 - d / 2; this.shuts = 180 + d / 2; this.xo = down(this.s, this.opens); }
  // Open areas at this piston position, m². Ports have round corners, so they open gently.
  exhaust(x) { const h = x - this.xo; if (h <= 0) return 0; const H = this.bdc - this.xo; return this.Wx * h * (0.62 + 0.3 * Math.min(1, h / (0.35 * H))) * 0.8; }
  transfer(x) { const h = x - this.xt; return h > 0 ? this.Wt * h * 0.72 : 0; }

  // Gas that leaves the cylinder is laid on a pile, and what the pipe pushes back comes off its top: last out, first in.
  lay(dm, b, f, n, nb, nf) {
    const st = this.stack; while (dm > 0) { if (this.top < 0 || st[this.top * 6] >= this.bin) { if (this.top >= BINS - 1) { st.copyWithin(0, 6 * 64); this.top -= 64; } this.top++; st.fill(0, this.top * 6, this.top * 6 + 6); } const q = this.top * 6, x = Math.min(dm, this.bin * 1.0001 - st[q]); if (x <= 0) { st[q] = this.bin; continue; } st[q] += x; st[q + 1] += x * b; st[q + 2] += x * f; st[q + 3] += x * n; st[q + 4] += x * nb; st[q + 5] += x * nf; dm -= x; }
  }
  take(dm, c) {
    const st = this.stack; while (dm > 1e-12) {
      if (this.top < 0) { c.burnt += dm; return; } const q = this.top * 6, M = st[q]; if (M <= 1e-12) { this.top--; continue; }
      const x = Math.min(dm, M), a = x / M; c.burnt += st[q + 1] * a; c.fuel += st[q + 2] * a; this.nw += st[q + 3] * a; this.nb += st[q + 4] * a; this.nf += st[q + 5] * a; for (let i = 0; i < 6; i++) st[q + i] *= 1 - a; dm -= x; if (a >= 0.999999) this.top--;
    }
  }
  // dm kg leave through the exhaust port. Gives the unburnt fuel and the air in them.
  leave(dm, c) {
    const old = Math.max(1e-12, c.m - this.nw), P = clamp(this.nw / c.m, 0, 1), n = Math.min(P ** this.k, this.nw / dm), nb = this.nw > 1e-12 ? this.nb / this.nw : 0, nf = this.nw > 1e-12 ? this.nf / this.nw : 0, ob = clamp((c.burnt - this.nb) / old, 0, 1), of = clamp((c.fuel - this.nf) / old, 0, 1);
    const b = n * nb + (1 - n) * ob, f = n * nf + (1 - n) * of; c.burnt = Math.max(0, c.burnt - dm * b); c.fuel = Math.max(0, c.fuel - dm * f); this.nw = Math.max(0, this.nw - dm * n); this.nb = Math.max(0, this.nb - dm * n * nb); this.nf = Math.max(0, this.nf - dm * n * nf); this.lay(dm, b, f, n, n * nb, n * nf); return [f * dm, (1 - b - f) * dm];
  }

  // The crankcase and the transfers for one step. x: piston position, V: room above it, c: the cylinder. rp: the intake pipe, whose far end is at the reeds. fuel: share of
  // fuel in what the carburettor sends. Gives how much comes in through the intake, kg/s.
  step(dt, x, V, Vc, c, rp, fuel, Tin, phi, gas) {
    const Vk = this.room(V, Vc); if (!this.m) { this.m = P0 * Vk / (R * this.T); this.V = Vk; }
    // Squeezed by the piston from below; its walls are warm.
    this.T *= 1 + 0.4 * (this.V / Vk - 1); this.V = Vk; this.T += (T0 + 75 - this.T) * Math.min(0.5, (9 + 260 * Math.abs(this.mt + this.q)) * dt * 0.6); let p = this.m * R * this.T / Vk; const kc = 1.4 * R * this.T / Vk * dt;
    // ---- up through the transfers: a column of gas that has to be set moving
    const at = this.transfer(x); let mt = this.mt;
    if (at > 0) {
      const up = mt >= 0, rho = up ? p / (R * this.T) : c.p / (R * c.T), A = Math.max(at, this.Wt * (this.bdc - this.xt) * 0.6), a = dt * A / this.Lt, K = 0.5 / (rho * at * at * 0.55), y = mt + a * (p - c.p), full = 0.58 * at * Math.max(p, c.p) / Math.sqrt(R * (up ? this.T : c.T)); mt = clamp(2 * y / (1 + Math.sqrt(1 + 4 * a * K * Math.abs(y))), -full, full);
      const dm = mt * dt, cv = R / 0.38;
      if (dm > 0) { // what was pushed down into the ducts comes back first
        const d = Math.min(dm, this.m * 0.3), back = Math.min(this.bm, d), fresh = d - back; let b = 0, f = 0; if (back > 0) { b = this.bb * back / this.bm; f = this.bf * back / this.bm; this.bm -= back; this.bb -= b; this.bf -= f; }
        const nb = fresh * this.b, nf = fresh * this.f; c.burnt += b + nb; c.fuel += f + nf; this.nw += fresh; this.nb += nb; this.nf += nf; c.T += d * (this.T * (cv + R) - cv * c.T) / ((c.m + d) * cv); c.m += d; this.m -= d; this.T *= 1 - 0.4 * d / this.m; this.given += d;
      } else if (dm < 0) { // sucked back down: first the charge that has only just come up and still stands at the ports, then what is in the cylinder
        const d = Math.min(-dm, c.m * 0.3), n = Math.min(d, this.nw), o = d - n, nb = this.nw > 0 ? this.nb * n / this.nw : 0, nf = this.nw > 0 ? this.nf * n / this.nw : 0, rest = Math.max(1e-12, c.m - this.nw), b = nb + Math.max(0, c.burnt - this.nb) / rest * o, f = nf + Math.max(0, c.fuel - this.nf) / rest * o;
        this.bm += d; this.bb += b; this.bf += f; c.burnt = Math.max(0, c.burnt - b); c.fuel = Math.max(0, c.fuel - f); this.nw -= n; this.nb -= nb; this.nf -= nf; c.T *= 1 - 0.36 * d / c.m; c.m -= d; this.T += d * (1.4 * c.T - this.T) / this.m; this.m += d; }
    } else { mt = 0; if (this.bm > 0) { const M = this.m; this.b = clamp((this.b * (M - this.bm) + this.bb) / M, 0, 1); this.f = clamp((this.f * (M - this.bm) + this.bf) / M, 0, 1); this.bm = this.bb = this.bf = 0; } }
    this.mt = mt; p = this.m * R * this.T / Vk;
    // ---- in through the reeds, a port the skirt opens, or a disc on the crank
    let area; const up = 2 * rp.outF;
    if (this.reed) {
      const d = P0 + up - rp.ZF * this.q - p; this.v += dt * this.w0 * (this.w0 * (this.push * d * 0.75 - this.x) - 2 * 0.09 * this.v / 1); this.x += dt * this.v; this.hit = 0;
      if (this.x < 0) { this.hit = -this.v; this.x = 0; this.v *= -0.25; } else if (this.x > this.stop) { this.hit = this.v * 0.5; this.x = this.stop; this.v *= -0.2; }
      area = Math.min(this.x * (this.wide + this.l), this.S * 0.8) * 0.72;
    } else if (this.kind === 'port') { const h = this.xi_(x); area = h > 0 ? this.S * Math.min(1, h) * 0.72 : 0; }
    else { const T = this.s.two, open = 360 - T.discOpens, shut = T.discCloses, into = phi >= open ? phi - open : phi < shut ? phi + 360 - open : -1, left = into < 0 ? -1 : T.discOpens + shut - into; area = into < 0 ? 0 : this.S * Math.min(1, into / 28, left / 28) * 0.75; }
    let q = 0;
    if (area > 1e-8) { const rhoIn = rp.rhoF, rhoK = p / (R * this.T), k = 0.5 / (area * area); q = through(up, p - P0, rp.ZF + kc, k / rhoIn, k / rhoK); const full = 0.58 * area * Math.max(p, P0 + up) / Math.sqrt(R * 300); q = clamp(q, -full, full); }
    this.q = q; const dq = q * dt;
    if (dq > 0) { this.b = this.b * this.m / (this.m + dq); this.f = (this.f * this.m + dq * fuel) / (this.m + dq); this.T += dq * (1.4 * Tin - this.T) / (this.m + dq) ; this.m += dq; } else if (dq < 0) { this.T *= 1 + 0.4 * dq / this.m; this.m += dq; }
    if (!(this.T > 200)) this.T = 200; if (this.m < 1e-9) this.m = 1e-9; this.p = this.m * R * this.T / Vk;
    gas.far(rp, q, up - rp.ZF * q, 1005 * this.T); return q;
  }
  // Piston port: the skirt uncovers it on the way up. 0 shut, 1 open.
  xi_(x) { return (this.xiShut - x) / Math.max(1e-4, this.xiShut * 0.6); }
  get xiShut() { return this.xp ??= down(this.s, this.s.two.portDuration / 2); }
}
