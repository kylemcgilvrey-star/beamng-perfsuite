// Turbos and superchargers, computed like the rest of the engine: air goes through a wheel or between rotors into the pipe in front of the throttle,
// and what that takes comes out of the exhaust gas or off the crank. Their sound is made from the same numbers: how fast the wheel turns, how many
// blades pass, how much air goes through and how hard it is pushed.
//
// Flows in kg/s, pressures in pascals above the air outside, sounds in pascals at one metre.
import { P0, T0 } from './air.js';

const R = 287, CP = 1005, PI = Math.PI, TAU = 2 * PI;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const TIP = 620;        // m/s: about as fast as the edge of a wheel cut from one piece can go
const WHEEL = 1.32;     // outer against inner diameter of a compressor wheel
const SPREAD = [1, 0.62, 1.31, 0.83, 1.18, 0.71, 1.09, 0.9, 1.24, 0.77, 1.02, 0.69, 1.15, 0.95]; // no two blades are quite the same

export const hasTurbo = (s) => s.boost.type === 'turbo' || s.boost.type === 'twin';
export const hasBlower = (s) => ['roots', 'screw', 'centrifugal', 'twin'].includes(s.boost.type);

const SINE = Float64Array.from({ length: 4097 }, (_, i) => Math.sin(TAU * i / 4096));
const sine = (turns) => { const x = (turns - Math.floor(turns)) * 4096, i = x | 0; return SINE[i] + (SINE[i + 1] - SINE[i]) * (x - i); };

// Noise around one pitch.
class Band {
  constructor(fs) { this.k = PI / fs; this.a = 0; this.b = 0; }
  run(x, hz, q) { const g = Math.min(1.2, this.k * hz * 1.02), d = 1 / (1 + g * (g + 1 / q)), v1 = d * (this.a + g * (x - this.b)), v2 = this.b + g * v1; this.a = 2 * v1 - this.a; this.b = 2 * v2 - this.b; return v1; }
}

function orifice(pu, pd, t, a) { const r = pd / pu; if (!(r < 1)) return 0; let f = 0.6847; if (r > 0.528) { const x = (r - 0.528) / 0.472; f *= Math.sqrt(1 - x * x); } return a * pu / Math.sqrt(R * t) * f; }

// A compressor wheel with its map. Too little air at high pressure and the flow breaks down and runs backwards: surge. Too much and it chokes.
export class Wheel {
  constructor(size, count = 1) { this.size = size; this.n = count; this.r = size / 1000 * WHEEL / 2; this.top = TIP / this.r; this.A = count * PI / 4 * (size / 1000) ** 2 * 0.8; this.choke = count * 1.55e-4 * size * size; this.w = 0; this.m = 0; this.x = 0; this.ratio = 1; this.heat = 0; this.power = 0; }
  // The faster it turns, the narrower the span between surge and choke.
  map(x, u) { const top = this.peak = 0.12 + 0.38 * Math.min(1, u * u); if (x < 0) return 0.62 + 6 * x * x; if (x < top) { const y = x / top; return 0.62 + 0.38 * y * y * (3 - 2 * y); } return 1 - ((x - top) / (1 - top)) ** 2.6; }
  // How much this wheel can pass at its speed, and what it does to the pressure at flow m.
  limit(w, pin, tin) { return this.choke * (0.34 + 0.66 * w / this.top) * (P0 + pin) / P0 * Math.sqrt(T0 / tin); }
  press(w, m, pin, tin) { const U = w * this.r, x = this.x = m / this.limit(w, pin, tin); return Math.max(0.12, 1 + 0.53 * U * U * this.map(clamp(x, -0.8, 1.6), w / this.top) / (CP * tin)) ** 3.5; }
  step(pin, tin, pout, dt, back) {
    const U = this.w * this.r; this.ratio = this.press(this.w, this.m, pin, tin);
    const drag = 0.6 * this.m * Math.abs(this.m) / (2 * 1.2 * this.A * this.A);
    this.m += this.A / 0.5 * ((P0 + pin) * this.ratio - (P0 + pout) - drag) * dt; if (!back && this.m < 0) this.m = 0;
    this.m = clamp(this.m, -0.6 * this.choke, 1.5 * this.choke * (P0 + pin) / P0);
    this.heat = 0.7 * U * U / CP; this.power = (Math.abs(this.m) * (this.x < this.peak * 0.75 ? 0.6 : 1) + 0.006 * this.choke * this.w / this.top) * 0.7 * U * U; // stalled blades drag the same air round and take less. With the throttle shut next to nothing brakes the wheel: a Supra's runs down for ten seconds
  }
}

// What one hears of a wheel. Measured on recordings of a Supra and a turbo big block on the dyno, a WRX, an F350, a Leopard tank, a locomotive and a Vortech. Under
// boost the clearest part is the note of the full blades passing, but it sits high up (10 kHz and more on a car) and is never a clean tone: it smears over some
// hundred hertz. With it goes the rush of the air, as strong as the note, in two broad humps at about a quarter and a half of it: that is the whistle one hears
// across a street. The shaft's own speed and its double are in there too. When the throttle shuts, the note gives way to its octave, and the lower rush takes over
// and sinks for seconds: on the Supra it is half of all there is to hear. (1.14 had the bare note and hardly anything else, a thin beep.)
export class Whistle {
  constructor(fs, blades, count) { this.fs = fs; this.blades = blades; this.count = count; this.at = 0; this.at2 = 0.3; this.rush = new Band(fs); this.deep = new Band(fs); this.deep2 = new Band(fs); this.wander = 0; this.fray = 0; this.calm = 0; this.saw = Array.from({ length: 5 }, (_, i) => SPREAD[(i * 3 + blades) % SPREAD.length]); this.k = { fray: 1 - Math.exp(-TAU * 110 / fs), calm: 1 - Math.exp(-TAU * 9 / fs) }; }
  run(wheel, noise, level, dt) {
    const f = wheel.w / TAU, u = clamp(wheel.w / wheel.top, 0, 1.2), B = this.blades; this.calm += this.k.calm * (clamp(wheel.x, 0, 1) - this.calm); const load = 0.75 * this.calm + 0.25 * clamp(wheel.x, 0, 1), pull = clamp((load - 0.22) * 2.8, 0, 1);
    this.wander += 0.0006 * (noise - this.wander); this.fray += this.k.fray * (noise - this.fray); const turn = f * dt * (1 + 0.2 * this.wander + 0.06 * this.fray);
    this.at = (this.at + turn) % 4096; this.at2 = (this.at2 + turn * 78 / 77) % 4096;
    if (u < 0.04) return 0;
    const hz = f * B, top = this.fs * 0.44, air = (k) => (hz * k < top ? 1 / (1 + (hz * k / 15000) ** 2) : 0), full = (0.2 + 0.8 * pull) * air(1), half = (0.42 - 0.34 * pull) * air(2), three = 0.09 * (1 - 0.7 * pull) * air(3), four = 0.06 * (1 - 0.8 * pull) * air(4);
    // Near the speed of sound every blade drags a shock along, each a little different: a trace of the wheel's own speed and its multiples.
    const shock = clamp((u - 0.6) * 2.5, 0, 1), rag = 1 + 2 * this.fray, near = hz * 1.3 < top ? 0.05 : 0;
    const tone = (at) => { let y = rag * (full * sine(B * at) + (half ? half * sine(2 * B * at + 0.1) : 0) + (three ? three * sine(3 * B * at) : 0) + (four ? four * sine(4 * B * at) : 0)) + 0.15 * sine(at) + 0.13 * rag * sine(2 * at + 0.2) + shock * 0.05 * (this.saw[0] * sine(2 * at) + this.saw[1] * sine(3 * at)); if (near) y += near * (this.saw[2] * sine((B - 1) * at) + this.saw[3] * sine((B + 1) * at)); return y; };
    const loud = level * 52 * u ** 2 * (0.5 + 0.5 * load), pair = this.count > 1 ? 0.62 : 0;
    // The air: through two filters in a row it whistles, through one it hisses.
    const low = clamp(0.25 * hz, 350, 4200), deep = this.deep2.run(this.deep.run(noise, low, 2.2), low * 1.06, 1.6) * Math.sqrt(3000 / low), hiss = this.rush.run(noise, clamp(900 + 0.5 * hz, 900, 7500), 0.8);
    return loud * (pair ? pair * (tone(this.at) + tone(this.at2)) : tone(this.at)) + (0.15 + level) * u ** 1.7 * (deep * DEEP * (1.25 - 0.5 * load) + hiss * HISS * (0.25 + 0.75 * load));
  }
}
const DEEP = 30, HISS = 5;

export class Charger {
  constructor(s, fs, total, old) {
    const B = this.B = s.boost; this.fs = fs; this.s = s; this.turbo = hasTurbo(s); this.kind = B.type === 'twin' ? 'roots' : B.type; this.blower = hasBlower(s); this.on = B.type !== 'none'; this.twin = B.type === 'twin';
    this.pb = old?.pb || 0; this.T = old?.T || T0; this.vent = 0; this.lift = 0; this.gate = old?.gate || 0; this.loss = 0; this.dump = 0; this.dumpWas = 0; this.dumped = 0; this.was = 0; this.puff = 0; this.clutch = 1; this.pass = 0; this.lowPass = 0; this.back = 0;
    this.V = (this.turbo || this.kind === 'centrifugal' ? 0.0075 : 0.003) + 0.0006 * B.intercooler / 10; this.p1 = old?.p1 || 0; this.T1 = T0; this.stages = [];
    if (this.turbo) {
      const two = B.stages === 'compound', n = B.count;
      const stage = (size, count, i) => { const w = new Wheel(size, count); w.J = 30e-6 * (size / 50) ** 4.6 * count; w.fric = (B.bearing === 'ball' ? 0.35 : 1) * 420 * (size / 58) ** 2 * count; w.w = Math.min(w.top, old?.stages[i]?.w || w.top * 0.06); w.voice = new Whistle(fs, B.blades, count); w.gain = 0; return w; };
      this.stages.push(stage(B.size, n, 0)); if (two) this.stages.push(stage(B.size * 1.5, n > 2 ? 2 : 1, 1));
    }
    if (this.blower) this.fit(s, total);
    this.hum = 0; this.gear = 0; this.mean = 0; this.gulp = 0; this.fray = 0; this.hiss = new Band(fs); this.whoosh = new Band(fs); this.whoosh2 = new Band(fs); this.flap = new Band(fs); this.k = { spin: 1 - Math.exp(-TAU * 1400 / fs), dump: 1 - Math.exp(-TAU * 5000 / fs), mean: 1 - Math.exp(-TAU * 3 / fs), gulp: 1 - Math.exp(-TAU * 400 / fs), fray: 1 - Math.exp(-TAU * 40 / fs) };
  }
  // Pulley and rotors that suit the engine, unless they are set by hand.
  fit(s, total) {
    const B = this.B, red = s.ecu.redline, want = B.psi * 6895, hot = T0 + (T0 * ((1 + want / P0) ** 0.286 - 1) / 0.65) * (1 - B.intercooler / 100), at = this.twin ? red * 0.45 : red;
    const need = total * at / 120 * 1.2 * (P0 + want) / (R * hot);
    if (this.kind === 'centrifugal') {
      this.wheel = new Wheel(B.size, 1); this.wheel.voice = new Whistle(this.fs, B.blades, 1); let w = this.wheel.top * 0.2; while (w < this.wheel.top && this.wheel.press(w, need, 0, T0) < 1 + want * 1.03 / P0) w += this.wheel.top * 0.005;
      this.ratio = B.pulley > 0 ? B.pulley : w / (red * PI / 30); this.wheel.J = 0;
    } else {
      this.case = (B.case > 0 ? B.case : total * 1000 * (this.twin ? 0.36 : 0.42)) * 1e-3; const leak = this.leak(want);
      this.ratio = B.pulley > 0 ? B.pulley : clamp((need * 1.1 + leak) / (1.204 * this.case * at / 60 * 0.97), 0.3, 12);
    }
  }
  leak(dp) { return dp > 0 ? orifice(P0 + dp, P0, 340, 1.3e-5 * (this.kind === 'screw' ? 0.6 : 1.5) * (this.case * 1000) ** 0.667) : 0; }
  get hp() { return this.stages[0]; }
  // Up to speed at once, for a sound or a dyno run that starts under load.
  prime(share, psi) { this.stages.forEach((w, i) => { w.w = w.top * share * (i ? 0.7 : 1); }); this.pb = psi * 6895; this.p1 = this.stages[1] ? this.pb * 0.4 : 0; }

  // A few hundred times a second: the wastegate, which holds the boost where it should be.
  slow(step, over) {
    if (!this.turbo) return; const psi = this.pb / 6895, goal = this.B.psi, rate = 2 * (psi + 14.7) * this.stages.reduce((a, w) => { const d = (w.w - (w.was ?? w.w)) / step / Math.max(w.w, 1); w.was = w.w; return a + d; }, 0); // where the boost is going, seen by the wheel: the pressure itself jumps with every gulp of the engine
    // A spring that gives way near the wanted boost, and a slow hand on top of it that makes up the rest. The hand alone would always come too late, and boost and whistle would swing.
    const off = psi - goal * 0.985, k = 3.2 / (goal + 4); this.trim = clamp((this.trim || 0) + (off > -0.15 * goal - 1 ? off * k * 1.3 : -2) * step, 0, 2.5); const want = clamp(this.trim + k * off + clamp(rate * 0.1 * k, -0.6, 0.8), 0, 2.5); this.gate += (want - this.gate) * Math.min(1, step / 0.015);
    // A wheel about to turn too fast is held back too, a little at first. All at once, the gate would bang open and shut, and with it everything one hears.
    // Of two in a row both go round their turbines at nearly the same time. With the small one alone giving way, the big one ran off and the two swung against each other.
    this.stages.forEach((w, i) => { const fast = w.w / w.top; w.held = clamp((w.held || 0) + (fast - 0.97 + clamp((fast - (w.fastWas ?? fast)) / step * 0.12, -0.05, 0.05)) * step * 25, 0, 2.5); w.fastWas = fast; w.gate = Math.max(i ? Math.max(0, this.gate - 0.2) : this.gate, w.held); });
  }
  // power: from the turbines, per stage. flow: what the engine takes. pp: pressure in the manifold. Gives the sound.
  step(dt, flow, power, pp, throttle, rpm, diesel, rnd) {
    const B = this.B, cool = 1 - B.intercooler / 100, noise = rnd * 2 - 1, wasP = this.pb; let into = 0, heat = 0, moved = 1e-6, sound = 0, y = 0; const level = B.whine;
    // ---- wheels on turbines
    if (this.turbo) {
      const [hp, lp] = this.stages; let pin = 0, tin = T0, by = 0;
      if (lp) {
        lp.step(0, T0, this.p1, dt, false); pin = this.p1; this.T1 += clamp(dt * 20, 0, 1) * (T0 + lp.heat * 0.6 - this.T1); tin = this.T1;
        // Once the big one blows harder than the small one, a flap opens and its air goes past the small one. Without it the small one would choke the engine.
        by = this.p1 > this.pb ? orifice(P0 + this.p1, P0 + this.pb, this.T1, 1.2e-3 * Math.min(1, (this.p1 - this.pb) / 3000)) : 0;
        this.p1 = clamp(this.p1 + 1.4 * R * this.T1 / 0.004 * (lp.m - hp.m - by) * dt, -0.7 * P0, 8 * P0);
      }
      hp.step(pin, tin, this.pb, dt, !this.twin && !lp); into += hp.m + by; const g = Math.abs(hp.m) + 1e-6; heat += g * (tin - T0 + hp.heat) + by * (tin - T0); moved += g + by;
      const rolls = diesel ? 1 : 0.2 + 0.8 * Math.max(clamp(throttle * 6, 0, 1), clamp(this.pb / 90000, 0, 1)); // once the boost is gone the same air goes round and round and hardly brakes the wheel
      this.stages.forEach((w, i) => { w.w = clamp(w.w + ((power[i] || 0) - w.power * rolls - w.fric * (w.w / w.top) ** 2) / (w.J * Math.max(w.w, w.top * 0.05)) * dt, w.top * 0.01, w.top * 1.08); sound += w.voice.run(w, noise, level * (i ? 0.8 : 1), dt); });
    }
    // ---- on the crank
    this.loss = 0; const omega = rpm * PI / 30;
    if (this.blower) {
      const open = diesel ? 1 : clamp(throttle * 4, 0, 1);
      if (this.twin) { const alone = P0 * (this.hp.ratio - 1), off = alone > B.psi * 6895 * 0.92 || rpm > this.s.ecu.redline * 0.62; this.clutch += clamp((off ? 0 : 1) - this.clutch, -dt * 5, dt * 8); }
      const go = omega * this.ratio * this.clutch, dp = Math.max(0, this.pb), u = rpm / this.s.ecu.redline;
      if (this.kind === 'centrifugal') {
        const w = this.wheel; w.w = Math.min(go, w.top * 1.1); w.step(0, T0, this.pb, dt, false); into += w.m; heat += w.m * w.heat; moved += w.m; this.loss = w.power / 0.94 / Math.max(omega, 5); sound += w.voice.run(w, noise, level * 0.7, dt);
        this.gear = (this.gear + go / TAU * 0.24 * 37 * dt) % 4096; sound += level * 1.5 * u ** 1.1 * (0.3 + 0.7 * clamp(dp / (B.psi * 6895), 0, 1)) * (sine(this.gear) * (1 + 0.2 * sine(this.gear / 37)) + 0.3 * sine(2 * this.gear)) * 0.6; // straight-cut gears
      } else {
        const turns = go / TAU, m = Math.max(0, 1.204 * this.case * turns * 0.97 - this.leak(dp) * Math.min(1, turns / 5)), roots = this.kind === 'roots';
        // Roots rotors only move the air; the pressure flows back in at every lobe. Screws squeeze it on the way, with less work, less heat and less noise.
        const ideal = CP * T0 * ((1 + dp / P0) ** 0.286 - 1), work = roots ? this.case * turns * dp / 0.92 : 1.204 * this.case * turns * ideal / 0.78, rise = m > 1e-5 ? work / (m * CP) : 0;
        into += m; heat += m * Math.min(rise, 400); moved += m; this.loss = work / Math.max(omega, 5) + this.case * 1000 * 0.35 * (0.3 + turns / 200) * this.clutch;
        this.hum = (this.hum + turns * dt) % 4096; const L = B.lobes * (roots ? 2 : 1), a = this.hum * L, hz = turns * L, ok = (k) => hz * k < this.fs * 0.44, push = clamp(dp / P0, 0, 2) + 0.06;
        // The engine takes its air in gulps, and the crank that drives the rotors never turns quite evenly. Both leave their mark on every tone; without them it sounds
        // like an organ. The harder it pushes, the sharper the edge. A screw's timing gears sing far above: on a Ford GT that is the one note that carries.
        this.mean += this.k.mean * (flow - this.mean); this.gulp += this.k.gulp * (clamp(flow / (this.mean + 1e-4) - 1, -1, 1.5) - this.gulp); this.fray += this.k.fray * (noise - this.fray);
        const sway = a + 0.035 * this.gulp + 0.5 * this.fray, edge = 0.55 + 0.45 * Math.min(1, push), teeth = roots ? 31 : 28;
        y = sine(sway) + (ok(2) ? edge * (roots ? 0.7 : 0.5) * sine(2 * sway + 0.07) : 0) + (ok(3) ? edge * (roots ? 0.5 : 0.28) * sine(3 * sway + 0.2) : 0) + (ok(4) ? edge * (roots ? 0.34 : 0.17) * sine(4 * sway + 0.4) : 0) + (ok(5) ? edge * edge * 0.2 * sine(5 * sway + 0.3) : 0) + (ok(6) ? edge * edge * 0.13 * sine(6 * sway) : 0);
        y *= (1 + 0.1 * sine(this.hum) + 0.07 * sine(this.hum * 2 + 0.3)) * (1 + 0.28 * this.gulp) * (1 + 1.6 * this.fray);
        if (turns * teeth < this.fs * 0.44) y += (roots ? 0.16 : 0.3) * (1 + 0.15 * sine(this.hum) + 1.6 * this.fray) * sine(this.hum * teeth + 0.05 * this.gulp);
        sound += level * (roots ? 7 : 6) * push ** 0.75 * clamp(turns / 160, 0, 1.6) ** 0.8 * y + this.hiss.run(noise, clamp(700 + hz, 700, 6000), 0.8) * (0.3 + level) * 5 * push * clamp(turns / 200, 0, 1.4);
      }
      // Off the pedal the air goes round in a circle, and above the wanted boost a valve lets some of it go.
      const spare = orifice(P0 + dp, P0, this.T, 1.6e-3 * (1 - open)) + orifice(P0 + dp, P0, this.T, 3e-3 * clamp((this.pb - B.psi * 6895) / 9000, 0, 1)); this.pass += 0.2 * (spare - this.pass); into -= Math.min(this.pass, dp / (1.4 * R * this.T / this.V * dt) * 0.5);
    }
    // ---- the valve that lets the boost out when the throttle shuts
    if (this.turbo && !diesel) {
      const pull = this.pb - pp, want = B.valve === 'none' || throttle > 0.3 ? 0 : clamp((pull - 38000) / 15000, 0, 1) * clamp((this.pb - 7000) / 9000, 0, 1); this.lift += clamp(want - this.lift, -dt * 14, dt * 160);
      const mv = this.pb > 0 ? orifice(P0 + this.pb, P0, this.T, 3.2e-4 * this.lift) : 0; into -= mv;
      if (mv > 1e-5) {
        const bar = clamp(this.pb / P0, 0, 3), open = B.valve === 'bov', gust = (0.8 + 0.2 * sine(this.puff)); this.puff = (this.puff + dt * (38 + 30 * bar)) % 4096;
        // A jet of air: low and broad when it starts, sharper while the pressure is high.
        sound += mv * gust * (open ? 260 : 60) * (this.whoosh.run(noise, 900 + 1500 * bar, 0.8) + (open ? 0.7 : 0.2) * this.whoosh2.run(noise, 3200 + 2600 * bar, 0.9)) * Math.sqrt(bar + 0.1);
      }
      this.vent = mv;
    }
    // Air that breaks away from the wheel and shoots back out of its mouth, again and again: the flutter.
    if (this.turbo && !this.twin) { const w = this.hp, jump = (w.m - this.was) * this.fs / (4 * PI); this.was = w.m; this.lowPass += this.k.spin * (jump - this.lowPass); const fast = w.w / w.top; this.back += 0.02 * ((w.x < w.peak * 0.75 ? clamp((fast - 0.12) * 6, 0, 1) : 0) - this.back); sound += this.back * (0.5 * this.lowPass + this.flap.run(noise, clamp(w.w / TAU * B.blades * 0.95, 1400, 8000), 1.5) * 60 * fast * fast * (w.m < 0 ? 1 : 0.33)); }
    this.pb = clamp(this.pb + 1.4 * R * this.T / this.V * (into - flow) * dt, -0.75 * P0, 9 * P0); if (!Number.isFinite(this.pb)) this.pb = wasP || 0;
    this.T += clamp(dt * 12, 0, 1) * (T0 + clamp(heat / moved, 0, 500) * cool - this.T);
    return sound;
  }
  // Gas that goes past the turbine through a pipe of its own, straight into the air.
  scream(m, noise) { this.dump += this.k.dump * (m - this.dump); const y = (this.dump - this.dumpWas) * this.fs / (4 * PI) * 7; this.dumpWas = this.dump; return y + this.dump * noise * 40; }
}
