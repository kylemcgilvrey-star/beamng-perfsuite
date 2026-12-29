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
    this.heat = 0.7 * U * U / CP; this.power = (Math.abs(this.m) + 0.03 * this.choke * this.w / this.top) * 0.7 * U * U;
  }
}

// What one hears of a wheel: the hum of the shaft, the whistle of its blades with a ragged edge to it, and the rush of the air.
export class Whistle {
  constructor(fs, blades, count) { this.fs = fs; this.blades = blades; this.count = count; this.at = 0; this.at2 = 0.3; this.rush = new Band(fs); this.wander = 0; this.saw = Array.from({ length: 5 }, (_, i) => SPREAD[(i * 3 + blades) % SPREAD.length]); }
  run(wheel, noise, level, dt) {
    const f = wheel.w / TAU, u = clamp(wheel.w / wheel.top, 0, 1.2), load = clamp(wheel.x, 0, 1), B = this.blades;
    this.wander += 0.0006 * (noise - this.wander); const turn = f * dt * (1 + 0.25 * this.wander);
    this.at = (this.at + turn) % 4096; this.at2 = (this.at2 + turn * 78 / 77) % 4096;
    if (u < 0.04) return 0;
    const tone = (at) => {
      // Near the speed of sound every blade drags a shock along, each a little different: the wheel growls at multiples of its own speed too.
      const shock = clamp((u - 0.55) * 2.6, 0, 1), body = 0.5 * sine(at) + 0.22 * sine(2 * at) + shock * (0.28 * this.saw[0] * sine(3 * at) + 0.2 * this.saw[1] * sine(4 * at));
      const hz = f * B, air = 1 / (1 + (hz / 9000) ** 2), edge = 1 + 0.3 * sine(at + 0.2);
      let y = hz < this.fs * 0.44 ? sine(B * at) * edge + 0.22 * this.saw[2] * sine((B - 1) * at) : 0; if (hz * 1.2 < this.fs * 0.44) y += 0.22 * this.saw[3] * sine((B + 1) * at); if (hz * 2 < this.fs * 0.44) y += 0.25 * sine(2 * B * at);
      return 0.6 * body + air * y;
    };
    const loud = level * 17.5 * u ** 2.2 * (0.45 + 0.55 * load), pair = this.count > 1 ? 0.62 : 0;
    const hiss = this.rush.run(noise, clamp(900 + 0.42 * f * B, 900, 9000), 0.9) * (0.3 + level) * 14 * u ** 2 * load;
    return loud * (pair ? pair * (tone(this.at) + tone(this.at2)) : tone(this.at)) + hiss;
  }
}

export class Charger {
  constructor(s, fs, total, old) {
    const B = this.B = s.boost; this.fs = fs; this.s = s; this.turbo = hasTurbo(s); this.kind = B.type === 'twin' ? 'roots' : B.type; this.blower = hasBlower(s); this.on = B.type !== 'none'; this.twin = B.type === 'twin';
    this.pb = old?.pb || 0; this.T = old?.T || T0; this.vent = 0; this.lift = 0; this.gate = old?.gate || 0; this.loss = 0; this.dump = 0; this.dumpWas = 0; this.dumped = 0; this.was = 0; this.puff = 0; this.clutch = 1; this.pass = 0; this.lowPass = 0; this.back = 0;
    this.V = (this.turbo || this.kind === 'centrifugal' ? 0.0055 : 0.003) + 0.0004 * B.intercooler / 10; this.p1 = old?.p1 || 0; this.T1 = T0; this.stages = [];
    if (this.turbo) {
      const two = B.stages === 'compound', n = B.count;
      const stage = (size, count, i) => { const w = new Wheel(size, count); w.J = 14e-6 * (size / 50) ** 4.4 * count; w.fric = (B.bearing === 'ball' ? 0.35 : 1) * 420 * (size / 58) ** 2 * count; w.w = Math.min(w.top, old?.stages[i]?.w || w.top * 0.06); w.voice = new Whistle(fs, B.blades, count); w.gain = 0; return w; };
      this.stages.push(stage(B.size, n, 0)); if (two) this.stages.push(stage(B.size * 1.5, n > 2 ? 2 : 1, 1));
    }
    if (this.blower) this.fit(s, total);
    this.hum = 0; this.gear = 0; this.hiss = new Band(fs); this.whoosh = new Band(fs); this.whoosh2 = new Band(fs); this.flap = new Band(fs); this.k = { spin: 1 - Math.exp(-TAU * 1400 / fs), dump: 1 - Math.exp(-TAU * 5000 / fs) };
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
    if (!this.turbo) return; const psi = this.pb / 6895, goal = this.B.psi, rate = (this.pb - (this.pbWas ?? this.pb)) / 6895 / step; this.pbWas = this.pb;
    this.gate = clamp(this.gate + (psi + clamp(rate * 0.06, -3, 5) - goal * 0.985) * step * 1.8 * Math.min(2, 14 / goal + 0.4), 0, 2.5);
    // A wheel about to turn too fast is held back too, a little at first. All at once, the gate would bang open and shut, and with it everything one hears.
    this.stages.forEach((w, i) => { const fast = w.w / w.top; w.held = clamp((w.held || 0) + (fast - 0.97 + clamp((fast - (w.fastWas ?? fast)) / step * 0.12, -0.05, 0.05)) * step * 25, 0, 2.5); w.fastWas = fast; w.gate = Math.max(i ? Math.max(0, this.gate - 0.6) : this.gate, w.held); });
  }
  // power: from the turbines, per stage. flow: what the engine takes. pp: pressure in the manifold. Gives the sound.
  step(dt, flow, power, pp, throttle, rpm, diesel, rnd) {
    const B = this.B, cool = 1 - B.intercooler / 100, noise = rnd * 2 - 1, wasP = this.pb; let into = 0, heat = 0, moved = 1e-6, sound = 0, y = 0; const level = B.whine;
    // ---- wheels on turbines
    if (this.turbo) {
      const [hp, lp] = this.stages; let pin = 0, tin = T0;
      if (lp) {
        lp.step(0, T0, this.p1, dt, false); pin = this.p1; this.T1 += clamp(dt * 20, 0, 1) * (T0 + lp.heat * 0.6 - this.T1); tin = this.T1;
        this.p1 = clamp(this.p1 + 1.4 * R * this.T1 / 0.004 * (lp.m - hp.m) * dt, -0.7 * P0, 8 * P0);
      }
      hp.step(pin, tin, this.pb, dt, !this.twin && !lp); into += hp.m; const g = Math.abs(hp.m) + 1e-6; heat += g * (tin - T0 + hp.heat); moved += g;
      this.stages.forEach((w, i) => { w.w = clamp(w.w + ((power[i] || 0) - w.power - w.fric * (w.w / w.top) ** 2) / (w.J * Math.max(w.w, w.top * 0.05)) * dt, w.top * 0.01, w.top * 1.08); sound += w.voice.run(w, noise, level * (i ? 0.8 : 1), dt); });
    }
    // ---- on the crank
    this.loss = 0; const omega = rpm * PI / 30;
    if (this.blower) {
      const open = diesel ? 1 : clamp(throttle * 4, 0, 1);
      if (this.twin) { const alone = P0 * (this.hp.ratio - 1), off = alone > B.psi * 6895 * 0.92 || rpm > this.s.ecu.redline * 0.62; this.clutch += clamp((off ? 0 : 1) - this.clutch, -dt * 5, dt * 8); }
      const go = omega * this.ratio * this.clutch, dp = Math.max(0, this.pb), u = rpm / this.s.ecu.redline;
      if (this.kind === 'centrifugal') {
        const w = this.wheel; w.w = Math.min(go, w.top * 1.1); w.step(0, T0, this.pb, dt, false); into += w.m; heat += w.m * w.heat; moved += w.m; this.loss = w.power / 0.94 / Math.max(omega, 5); sound += w.voice.run(w, noise, level * 0.7, dt);
        this.gear = (this.gear + go / TAU * 0.24 * 37 * dt) % 4096; sound += level * 1.5 * u ** 1.1 * (0.3 + 0.7 * clamp(dp / (B.psi * 6895), 0, 1)) * (sine(this.gear) * (1 + 0.25 * sine(this.gear / 37)) + 0.3 * sine(2 * this.gear)); // straight-cut gears
      } else {
        const turns = go / TAU, m = Math.max(0, 1.204 * this.case * turns * 0.97 - this.leak(dp) * Math.min(1, turns / 5)), roots = this.kind === 'roots';
        // Roots rotors only move the air; the pressure flows back in at every lobe. Screws squeeze it on the way, with less work, less heat and less noise.
        const ideal = CP * T0 * ((1 + dp / P0) ** 0.286 - 1), work = roots ? this.case * turns * dp / 0.92 : 1.204 * this.case * turns * ideal / 0.78, rise = m > 1e-5 ? work / (m * CP) : 0;
        into += m; heat += m * Math.min(rise, 400); moved += m; this.loss = work / Math.max(omega, 5) + this.case * 1000 * 0.35 * (0.3 + turns / 200) * this.clutch;
        this.hum = (this.hum + turns * dt) % 4096; const L = B.lobes * (roots ? 2 : 1), a = this.hum * L, hz = turns * L, ok = (k) => hz * k < this.fs * 0.44, push = clamp(dp / P0, 0, 2) + 0.06;
        y = sine(a) + (ok(2) ? (roots ? 0.6 : 0.42) * sine(2 * a + 0.07) : 0) + (ok(3) ? (roots ? 0.42 : 0.2) * sine(3 * a + 0.2) : 0) + (ok(4) ? (roots ? 0.24 : 0.12) * sine(4 * a + 0.4) : 0) + (ok(6) ? 0.12 * sine(6 * a) : 0);
        y *= 1 + 0.14 * sine(this.hum) + 0.08 * sine(this.hum * 2 + 0.3); const teeth = 31; if (turns * teeth < this.fs * 0.44) y += 0.16 * sine(this.hum * teeth);
        sound += level * (roots ? 7 : 6) * push ** 0.75 * clamp(turns / 160, 0, 1.6) ** 0.8 * y + this.hiss.run(noise, clamp(700 + hz, 700, 6000), 0.8) * (0.3 + level) * 5 * push * clamp(turns / 200, 0, 1.4);
      }
      // Off the pedal the air goes round in a circle, and above the wanted boost a valve lets some of it go.
      const spare = orifice(P0 + dp, P0, this.T, 1.6e-3 * (1 - open)) + orifice(P0 + dp, P0, this.T, 3e-3 * clamp((this.pb - B.psi * 6895) / 9000, 0, 1)); this.pass += 0.2 * (spare - this.pass); into -= Math.min(this.pass, dp / (1.4 * R * this.T / this.V * dt) * 0.5);
    }
    // ---- the valve that lets the boost out when the throttle shuts
    if (this.turbo && !diesel) {
      const pull = this.pb - pp, want = B.valve === 'none' || throttle > 0.3 ? 0 : clamp((pull - 38000) / 15000, 0, 1) * clamp(this.pb / 6000, 0, 1); this.lift += clamp(want - this.lift, -dt * 14, dt * 160);
      const mv = this.pb > 0 ? orifice(P0 + this.pb, P0, this.T, 6.5e-4 * this.lift) : 0; into -= mv;
      if (mv > 1e-5) {
        const bar = clamp(this.pb / P0, 0, 3), open = B.valve === 'bov', gust = (0.8 + 0.2 * sine(this.puff)); this.puff = (this.puff + dt * (38 + 30 * bar)) % 4096;
        // A jet of air: low and broad when it starts, sharper while the pressure is high.
        sound += mv * gust * (open ? 150 : 34) * (this.whoosh.run(noise, 900 + 1500 * bar, 0.8) + (open ? 0.7 : 0.2) * this.whoosh2.run(noise, 3200 + 2600 * bar, 0.9)) * Math.sqrt(bar + 0.1);
      }
      this.vent = mv;
    }
    // Air that breaks away from the wheel and shoots back out of its mouth, again and again: the flutter.
    if (this.turbo && !this.twin) { const w = this.hp, jump = (w.m - this.was) * this.fs / (4 * PI); this.was = w.m; this.lowPass += this.k.spin * (jump - this.lowPass); const fast = w.w / w.top; this.back += 0.02 * ((w.x < w.peak * 0.75 && fast > 0.2 ? 1 : 0) - this.back); sound += this.back * (1.6 * this.lowPass + this.flap.run(noise, 1300 + 1500 * fast, 1.1) * 26 * fast * fast * (w.m < 0 ? 1 : 0.35)); }
    this.pb = clamp(this.pb + 1.4 * R * this.T / this.V * (into - flow) * dt, -0.75 * P0, 9 * P0); if (!Number.isFinite(this.pb)) this.pb = wasP || 0;
    this.T += clamp(dt * 12, 0, 1) * (T0 + clamp(heat / moved, 0, 500) * cool - this.T);
    return sound;
  }
  // Gas that goes past the turbine through a pipe of its own, straight into the air.
  scream(m, noise) { this.dump += this.k.dump * (m - this.dump); const y = (this.dump - this.dumpWas) * this.fs / (4 * PI) * 7; this.dumpWas = this.dump; return y + this.dump * noise * 40; }
}
