// Turns an engine into parts for BeamNG.drive. Where it sits, its mounts and what hangs on it come from the car's own engine; what it does and
// how it sounds comes from the app. The hub makes its engines the same way (installer/Engines.cs).
import { hasTurbo } from './boost.js';
import { displacement } from './spec.js';
import { isTwo } from './two.js';
import { LIFT } from './render.js';
import SCRIPT from '../game/script.js';
import START from '../game/start.js';
import { forGame, efficiency, header } from './cold.js';
import { credit } from './starter.js';

// ---------------------------------------------------------------- JBeam: JSON with comments where commas may be missing

export function parse(s) {
  let i = 0; const fail = (t) => { throw new Error(`${t} at ${i}`); }, isWord = /[A-Za-z0-9+\-._]/;
  const skip = () => { for (; i < s.length; i++) { const c = s[i]; if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; } else if (c === '/' && s[i + 1] === '*') { const e = s.indexOf('*/', i + 2); i = e < 0 ? s.length : e + 1; } else if (c !== ',' && c !== '\uFEFF' && !/\s/.test(c)) return; } };
  const value = () => {
    const c = s[i]; if (c === undefined) fail('The file ends too early');
    if (c === '{') { const m = Object.create(null); for (i++; ;) { skip(); if (s[i] === '}') { i++; return m; } const k = value(); if (typeof k !== 'string') fail('A name was expected'); skip(); if (s[i] !== ':') fail('A : was expected'); i++; skip(); m[k] = value(); } }
    if (c === '[') { const l = []; for (i++; ;) { skip(); if (s[i] === ']') { i++; return l; } l.push(value()); } }
    if (c === '"') { const from = ++i; while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1; if (i >= s.length) fail('A text without an end'); return s.slice(from, i++); } // escapes stay as they are
    const at = i; while (i < s.length && isWord.test(s[i])) i++; const w = s.slice(at, i); if (w === 'true') return true; if (w === 'false') return false; if (w === 'null') return null; const n = Number(w.endsWith('.') ? w + '0' : w); if (!w || !Number.isFinite(n)) fail('Not understood'); return n;
  };
  skip(); const v = value(); if (!isMap(v)) throw new Error('Not a JBeam file'); return v;
}
const isMap = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
export function text(o, depth = 0) {
  if (o === null || typeof o === 'boolean') return String(o); if (typeof o === 'number') return String(Math.round(o * 1e7) / 1e7); if (typeof o === 'string') return `"${o}"`;
  const nl = depth < 3 ? '\n' + ' '.repeat(depth + 1) : ''; return Array.isArray(o) ? '[' + o.map((v) => nl + text(v, depth + 1)).join(',') + ']' : '{' + Object.entries(o).map(([k, v]) => `${nl}"${k}":${text(v, depth + 1)}`).join(',') + '}';
}
const copy = (o) => (Array.isArray(o) ? o.map(copy) : isMap(o) ? Object.assign(Object.create(null), Object.fromEntries(Object.entries(o).map(([k, v]) => [k, copy(v)]))) : o);
const drop = (m, which) => { for (const k of Object.keys(m || {})) if (which(k)) delete m[k]; };

// ---------------------------------------------------------------- the cars of the game

// Things with an engine that nobody drives.
export const NOT = ['simple_traffic', 'car_crusher', 'large_roller', 'engine_props'];
const NOCAR = /^(prop|trailer|traffic)$/i;
const types = (p) => (typeof p.slotType === 'string' ? [p.slotType] : Array.isArray(p.slotType) ? p.slotType.filter((t) => typeof t === 'string') : []);
// Parts by folder. "common" holds what several of the game's cars share. A mod that brings a car can have such a folder too: shared names it.
export class Garage {
  constructor() { this.parts = []; this.slots = new Map(); this.names = {}; this.years = {}; this.kinds = {}; this.offers = new Map(); this.shared = new Map(); this.mods = new Map(); this.limits = new Set(); }
  // A script of the car's own. Does it hold the engine's torque?
  script(folder, text) { if (/\.maxTorqueLimit\s*=[^=]/.test(text)) this.limits.add(folder); }
  // text: the file as written. The engine slots it names tell which of the shared engines a car takes.
  note(folder, text) { let o = this.offers.get(folder); if (!o) this.offers.set(folder, o = new Set()); for (const m of text.matchAll(/"(\w*engine\w*)"/gi)) o.add(m[1]); }
  about(folder, info, words = {}) { const say = (t) => (typeof t !== 'string' ? '' : words[t] ?? (/^\w+\.\S+\.Name$/.test(t) ? '' : t)), name = say(info.Name); this.names[folder] = (name ? [say(info.Brand), name] : [folder]).filter(Boolean).join(' '); this.kinds[folder] = info.Type; const y = info.Years; if (y?.min) this.years[folder] = y.max && y.max !== y.min ? `${y.min} to ${y.max}` : `${y.min}`; }
  add(folder, file) { for (const [name, body] of Object.entries(file)) { if (!isMap(body)) continue; const p = { folder, name, body }; this.parts.push(p); for (const t of types(body)) { const k = folder + '|' + t; if (!this.slots.has(k)) this.slots.set(k, []); this.slots.get(k).push(p); } } }
  places(folder) { return [...new Set([folder, this.shared.get(folder), 'common'])].filter(Boolean); }
  for(folder, list) { const at = this.places(folder); return [...new Set(list.flatMap((t) => at.flatMap((f) => this.slots.get(f + '|' + t) || [])))]; }
  cars() { const no = new Set(['common', ...this.shared.values(), ...NOT]); return [...new Set([...Object.keys(this.names), ...this.parts.map((p) => p.folder)])].filter((f) => !no.has(f) && !NOCAR.test(this.kinds[f] || '')); }
}
const rowsOf = (part) => { const two = Array.isArray(part.slots2); return { two, rows: ((two ? part.slots2 : part.slots) || []).slice(1).filter(Array.isArray) }; };
const allowed = (r, two) => (two ? (Array.isArray(r[1]) ? r[1].filter((x) => typeof x === 'string') : []) : [r[0]]);
const isEngine = (r) => Array.isArray(r) && typeof r[0] === 'string' && r[0].startsWith('combustionEngine') && r[1] === 'mainEngine';
// An engine that can be swapped: a part of its own, not the whole car. What it burns, or null.
function burns(p) { const m = p.body.mainEngine; if (!isMap(m) || !m.torque || !(p.body.powertrain || []).some(isEngine)) return null; const e = m.requiredEnergyType ?? 'gasoline'; return e === 'gasoline' || e === 'diesel' ? e : null; }
// Every place for an engine in every car. The engines there show how one sits in it: petrol ones if there are any, else the diesels, whose tank it then keeps.
export function fits(g) {
  const all = [], engines = new Map(); for (const p of g.parts) { const fuel = burns(p); if (fuel) { if (!engines.has(p.folder)) engines.set(p.folder, []); engines.get(p.folder).push({ p, fuel }); } }
  for (const folder of g.cars()) {
    const bays = new Map(); for (const at of g.places(folder)) for (const x of engines.get(at) || []) for (const t of types(x.p.body)) if (/engine/i.test(t) && (at === folder || g.offers.get(folder)?.has(t))) { if (!bays.has(t)) bays.set(t, []); bays.get(t).push(x); }
    for (const [slot, list] of bays) { const petrol = list.filter((x) => x.fuel === 'gasoline'), use = (petrol.length ? petrol : list).map((x) => x.p), breathes = use.filter((p) => intakes(g, folder, p).list.length); all.push({ folder, slot, engines: breathes.length ? breathes : use }); }
  }
  return all.sort((a, b) => (a.folder + a.slot < b.folder + b.slot ? -1 : 1));
}
// off: the mod it comes from is switched off in the game.
export function carList(g) {
  const m = new Map(), n = new Map(); for (const f of fits(g)) { if (!m.has(f.folder)) m.set(f.folder, { id: f.folder, name: g.names[f.folder] || f.folder, fits: [], ...(g.mods.has(f.folder) ? { mod: true, off: !!g.mods.get(f.folder).off } : {}) }); m.get(f.folder).fits.push(f.slot); }
  for (const c of m.values()) n.set(c.name, (n.get(c.name) || 0) + 1); for (const c of m.values()) if (n.get(c.name) > 1) c.name += ` (${g.years[c.id] || c.id})`;
  return [...m.values()].sort((a, b) => !!a.off - !!b.off || a.name.localeCompare(b.name));
}
// Cars of mods without an engine that could be swapped.
export const leftOut = (g) => { const ok = new Set(fits(g).map((f) => f.folder)); return g.cars().filter((c) => g.mods.has(c) && /^(car|truck)$/i.test(g.kinds[c]) && !ok.has(c)).map((c) => g.names[c] || c).sort(); };
function kindOf(g, folder, r, two) { const t = allowed(r, two); if (g.for(folder, t).some((p) => p.body.mainEngine?.revLimiterRPM !== undefined)) return 'ecu'; if (t.some((x) => x.includes('intake'))) return 'intake'; if (t.some((x) => x.includes('internals'))) return 'block'; return t.some((x) => x.includes('_ecu')) ? 'ecu' : null; }
// The slot where the air goes in: the intake, or on trucks the turbo.
function intakes(g, folder, engine) {
  const { two, rows } = rowsOf(engine.body), boosted = (p) => isMap(p.body.turbocharger) || isMap(p.body.supercharger);
  for (const is of [(r) => kindOf(g, folder, r, two) === 'intake', (r) => !kindOf(g, folder, r, two) && g.for(folder, allowed(r, two)).some(boosted)]) for (const r of rows) if (is(r)) { const list = g.for(folder, allowed(r, two)); if (list.length) return { at: rows.indexOf(r), list, standard: list.find((p) => p.name === r[two ? 3 : 1]) || null }; }
  return { at: -1, list: [], standard: null };
}
const cylindersOf = (p) => { const c = p.body[p.body.mainEngine.soundConfig || 'soundConfig']; return Number(c?.fundamentalFrequencyCylinderCount) || 0; };

function weight(nodes) { let now = 0, total = 0; const seen = new Set(), of = (o, other) => (isMap(o) && typeof o.nodeWeight === 'number' ? o.nodeWeight : other); for (const r of (nodes || []).slice(1)) if (!Array.isArray(r)) now = of(r, now); else if (r.length > 3 && typeof r[0] === 'string' && !seen.has(r[0])) { seen.add(r[0]); total += r.slice(4).reduce((w, o) => of(o, w), now); } return total; }
// Not much lighter than the engine it stands in for: the beams between the nodes are made for their weight.
function weigh(nodes, kilos) { const total = weight(nodes); if (total <= 0) return; const by = Math.max(0.92, Math.min(1.7, kilos / total)); for (const m of (nodes || []).slice(1).flatMap((r) => (Array.isArray(r) ? r.filter(isMap) : [r]))) if (typeof m?.nodeWeight === 'number') m.nodeWeight = Math.round(m.nodeWeight * by * 1000) / 1000; }

// ---------------------------------------------------------------- the engine in the game's numbers

const lerp = (x, y, v) => { if (v <= x[0]) return y[0]; for (let i = 1; i < x.length; i++) if (v <= x[i]) return y[i - 1] + (y[i] - y[i - 1]) * (v - x[i - 1]) / (x[i] - x[i - 1]); return y[y.length - 1]; };
export function mass(s) { const N = s.block.cylinders, L = displacement(s) * 1000; if (isTwo(s)) return Math.round((8 + 10 * N + 36 * L) * (s.block.material === 'iron' ? 1.28 : 1)); return Math.round((80 + 11 * N + 5.5 * L) * (s.block.material === 'iron' ? 1.28 : 1) + (s.boost.type === 'none' ? 0 : 15)); }
// What friction takes. The game takes it off itself, so it is added to the measured torque.
export const losses = (s) => { const L = displacement(s) * 1000, f = s.block.friction; if (isTwo(s)) return { still: 2.4 * L * f, drag: 0.009 * L * f, brake: 6 * L * f }; return { still: 4 * L * f, drag: 0.006 * L * f, brake: 9.6 * L * f }; };
// curve: the dyno run of the whole engine. natural: without its turbo, whose boost the game works out itself.
export function torque(s, curve) {
  const l = losses(s), red = s.ecu.redline, rows = [[0, 0]], top = curve.torque[curve.torque.length - 1], first = curve.rpm[0], step = red > 9000 && !isTwo(s) ? 500 : 250;
  for (let r = step; r <= red * 1.25; r += step) { const t = r < first ? curve.torque[0] * (0.45 + 0.55 * r / first) : r <= curve.rpm.at(-1) ? lerp(curve.rpm, curve.torque, r) : top * Math.max(0, 1 - 2.2 * (r / curve.rpm.at(-1) - 1)); rows.push([r, Math.round(Math.max(0, t + l.still + l.drag * r * Math.PI / 30) * 10) / 10]); }
  return rows;
}
// The game adds up the temperatures of exhaust, coolant and oil, and above this the turbo seizes bit by bit. With an exhaust that is as hot as a real one
// every long pull went over the game's own 900 or so, and the power was gone until the car was put back.
const HOT = 1700;
const WHEEL = 250000, REACH = 0.72, BACK = 0.000035;
export function turbo(s, curve, natural) {
  const psi = Math.max(1, Math.max(...curve.boost)), top = Math.max(psi * 1.6, s.boost.psi * 1.15, 8), red = s.ecu.redline, i = curve.boost.findIndex((b) => b >= psi * 0.93), full = Math.max(red * 0.22, curve.rpm[Math.max(0, i)]), l = losses(s);
  // Below its speed the turbo adds nothing and takes nothing: the measured torque without it has that in it already.
  const pressure = [[0, 0], [30000, 0], [60000, 0.12 * top], [90000, 0.38 * top], [130000, 0.75 * top], [160000, top], [200000, 1.2 * top], [250000, 1.35 * top]].map(([a, b]) => [a, Math.round(b * 100) / 100]), def = [[0, 0, 0]];
  for (let r = 500; r <= red * 1.25; r += 500) {
    // The share of its top speed where the turbo should settle, the pressure that gives, and how much of it has to become torque for the measured curve.
    const g = REACH * Math.min(1.4, r / full) ** 1.8, share = Math.min(1, g * g * red / r), p = Math.min(psi + 0.5, lerp(pressure.map((x) => x[0]), pressure.map((x) => x[1]), g * WHEEL)), lost = l.still + l.drag * r * Math.PI / 30, more = (lerp(curve.rpm, curve.torque, r) + lost) / Math.max(1, lerp(natural.rpm, natural.torque, r) + lost) - 1;
    def.push([r, Math.round(Math.max(0.05, Math.min(1.5, p > 0.5 ? more / (0.06 * p) : 0.55)) * 1000) / 1000, Math.round(share * 1000) / 1000]);
  }
  // A car keeps the slider it was saved with. With the boost in its name, an engine with another boost starts with its own.
  const w = WHEEL * Math.PI / 30, name = `$labBoost${Math.round(psi * 2)}`; return { name, most: Math.max(Math.round(psi * 1.5), Math.round(s.boost.psi)), psi: Math.round(psi * 2) / 2, top, body: { wastegateStart: name, wastegateLimit: `$=${name}+1`, maxExhaustPower: Math.round(w * w * BACK / 0.9), backPressureCoef: BACK, frictionCoef: 12, inertia: Math.round(3 * (s.boost.size / 58) ** 2.2 * (s.boost.count > 1 ? 1.2 : 1) * 100) / 100, pressureRatePSI: 60, damageThresholdTemperature: HOT, pressurePSI: pressure, engineDef: def } };
}

// The game's shaft speed (rpm) at the boost the engine was set to.
const speedAt = ({ psi, body: { pressurePSI: p } }) => lerp(p.slice(1).map((x) => x[1]), p.slice(1).map((x) => x[0]), psi);

export const slug = (t) => t.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 28) || 'engine';
function hash(list) { let a = 0x811c9dc5, b = 0x1b873593; for (const x of list) for (let i = 0; i < x.length; i++) { const v = typeof x === 'string' ? x.charCodeAt(i) : x[i]; a = Math.imul(a ^ v, 0x01000193); b = Math.imul(b ^ v, 0x5bd1e995) ^ (b >>> 13); } return ((a >>> 0).toString(36) + (b >>> 0).toString(36)).slice(0, 10); }
// The name of this version of the scripts, and of the key that marks its engines. Scripts from
// before looked for engineLab, and so does the hub before it leaves an engine its own sound: that stays, but holds nothing an old script would play.
export const KEY = 'engineLab_' + hash([SCRIPT, START]);
// Tables as one line of text: a list of lists would be read as one of the game's own, with a head.
const oneLine = (o) => Object.entries(o).map(([k, v]) => `${k}=${Array.isArray(v) ? v.map((r) => r.join(':')).join(',') : v}`).join(';');
const variables = (...rows) => [['name', 'type', 'unit', 'category', 'default', 'min', 'max', 'title', 'description'], ...rows], range = (name, unit, def, min, max, step, title, about) => [name, 'range', unit, 'Engine', def, min, max, title, about, { stepDis: step }];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// What the start script goes by, for an engine that the game sees through a primary gear.
const turned = (o, x) => (x === 1 ? o : { ...o, cylinders: Math.round(o.cylinders / x * 1000) / 1000, speed: o.speed.map(([T, r]) => [T, Math.round(r * x * 10) / 10]), hot: o.hot.map(([r, T]) => [Math.round(r * x), T]) });

function intakePart(s, list, standard, type, charge, made) {
  const T = (p) => isMap(p.body.turbocharger), B = (p) => isMap(p.body.supercharger); let air = list.filter((p) => !T(p) && !B(p)); if (standard && air.includes(standard)) air = [standard, ...air.filter((p) => p !== standard)];
  const want = hasTurbo(s) ? list.filter((p) => T(p) && !B(p)) : s.boost.type === 'none' ? air : list.filter(B), from = want[Math.floor((want.length - 1) / 2)] || air[0] || standard || list[0], look = s.boost.type === 'none' ? air[s.intake.openness > 0.6 ? air.length - 1 : 0] || from : from;
  const part = copy(look.body), charger = part.turbocharger, m = part.mainEngine || {};
  part.information = { authors: 'Engine Lab', name: s.boost.type === 'none' ? 'Intake' : 'Intake and boost', value: 900 }; part.slotType = type;
  drop(part, (k) => ['turbocharger', 'supercharger', 'variables', 'mainEngine'].includes(k) || k.startsWith('soundConfig'));
  drop(m, (k) => /torqueMod|maxRPM|idleRPM|inertia|riction|TorqueRating|revLimiter|FireCoef|^torque$/.test(k) || ['turbocharger', 'supercharger', 'burnEfficiency', 'soundConfig', 'soundConfigExhaust'].includes(k) || (k === 'deformGroups_turbo' && !charge) || k === 'deformGroups_supercharger'); drop(part.vehicleController, (k) => k.includes('RPM'));
  if (charge) {
    const c = charger || { bovSoundFileName: 'event:>Vehicle>Forced_Induction>Turbo_07>turbo_bov_race', hissLoopEvent: 'event:>Vehicle>Forced_Induction>Turbo_07>turbo_hiss_race', whineLoopEvent: 'event:>Vehicle>Forced_Induction>Turbo_07>turbo_spin_race', turboSizeCoef: 0.6, bovSoundVolumeCoef: 0.6, hissVolumePerPSI: 0.035, whineVolumePer10kRPM: 0.01, whinePitchPer10kRPM: 0.05 };
    drop(c, (k) => /^wastegate/.test(k) || k in charge.body || k === 'maxAntilagPower'); Object.assign(c, charge.body, { whineVolumePer10kRPM: Math.round((0.012 + 0.022 * s.boost.whine) * 1e4) / 1e4, hissVolumePerPSI: Math.round((0.03 + 0.04 * s.boost.whine) * 1e4) / 1e4, whinePitchPer10kRPM: Math.round(0.05 * (62 / (s.boost.size * (s.boost.stages === 'compound' ? 1.2 : 1))) ** 0.4 * 1e4) / 1e4, bovSoundVolumeCoef: 1, turboSizeCoef: Math.max(0.9, Number(c.turboSizeCoef) || 0) }); if (s.boost.valve === 'recirc') c.bovSoundVolumeCoef = 0.5; c.bovEnabled = s.boost.valve !== 'none'; if (!c.bovEnabled) Object.assign(c, { flutterSoundFileName: 'event:>Vehicle>Forced_Induction>Turbo_03>turbo_flt_race', flutterSoundVolumeCoef: 1 });
    // What the valve or the flutter of this engine sounds like, as the app made it. The game sets its volume by the boost there was.
    if (made.spun?.lift) { c[c.bovEnabled ? 'bovSoundFileName' : 'flutterSoundFileName'] = made.spun.lift.file; c.turboSizeCoef = Math.round(clamp(made.spun.lift.loud, 0.5, 1.5) * 100) / 100; }
    part.turbocharger = c; m.turbocharger = 'turbocharger'; part.variables = variables(range(charge.name, 'psi', charge.psi, Math.max(1, Math.round(charge.psi * 0.4)), charge.most, 0.5, 'Boost Pressure', 'More boost is more power, and more load on the block'), ...(made.spun ? [range('$labTurbo', 'dB', 0, -24, 9, 0.5, 'Turbo Volume', 'At 0 it is as loud next to the engine as in Engine Lab')] : []));
    if (made.spun) Object.assign(m, { engineLabTurbo: oneLine({ file: made.spun.file, per: made.spun.full / speedAt(charge), fall: s.fuel.type === 'diesel' ? 1.5 : 3.2 }), engineLabTurboGain: '$labTurbo' });
    if (s.ecu.antilag) { part.controller = [...(part.controller || [['fileName']]), ['powertrainControl/antiLag', { name: 'antiLag' }]]; part.antiLag = { turboTargetRPM: 125000, minActiveEngineRPM: 2500, minActiveWheelSpeed: 1, maxActiveThrottleInput: 0.2, minActiveBrakeInput: 0.2 }; c.maxAntilagPower = 9000; }
  }
  part.mainEngine = m; return part;
}

// Some mods bring electronics of their own, which hold the engine's torque at what the tyre can take and work the clutch by the engine's speed, all of it
// worked out for the engine the car came with (the Ducati's turns 18,000 and has next to no flywheel). Another engine lost everything they allowed in its
// own friction. So there it drives the gearbox through a primary gear that brings its red line to that of the old engine, as a builder would do it, and
// the script in the game adds what this engine needs for itself to what they allow. The gauge shows the speed of the crankshaft.
const plain = (v, other) => (Number.isFinite(Number(v)) ? Number(v) : other);
function electronics(g, folder, old, s) {
  if (!g.limits?.has(folder)) return null; const red = plain(old.revLimiterRPM, plain(old.maxRPM, 0) * 0.97), x = red / s.ecu.redline, inertia = plain(old.inertia, 0.1);
  const peak = Math.max(1, ...(Array.isArray(old.torque) ? old.torque.map((r) => plain(r?.[1], 0)) : [])); if (!(red > 1000)) return null;
  return { gear: x > 0.87 && x < 1.15 ? 1 : Math.round(clamp(x, 0.4, 6) * 1000) / 1000, idle: plain(old.idleRPM, 0), friction: plain(old.friction, 10), drag: plain(old.dynamicFriction, 0.01), brake: plain(old.engineBrakeTorque, 20), inertia, peak };
}
function throughGear(part, own, h, limit, s) {
  const x = h.gear, m = part.mainEngine, by = (o, k, f, digits = 2) => { if (typeof o?.[k] === 'number') o[k] = Math.round(o[k] * f * 10 ** digits) / 10 ** digits; }, v = part.vehicleController;
  m.torque = m.torque.map(([rpm, nm], i) => (i ? [Math.round(rpm * x), Math.round(nm / x * 100) / 100] : [rpm, nm]));
  // The electronics open the throttle when the engine falls below the old idle speed, so it may not idle far below.
  m.idleRPM = Math.round(Math.max(m.idleRPM * x, Math.min(h.idle * 0.93, s.ecu.redline * x * 0.25))); by(m, 'maxRPM', x, 0); by(m, 'idleRPMRoughness', x, 0); m.revLimiterRPM = `$=${limit}*${x}`;
  for (const k of ['friction', 'engineBrakeTorque', 'maxTorqueRating', 'maxOverTorqueDamage']) by(m, k, 1 / x); by(m, 'dynamicFriction', 1 / x / x, 6); by(m, 'inertia', 1 / x / x, 5); by(m, 'engineLabStarterRPM', x, 1);
  if (m.torqueCompressionBrake) m.torqueCompressionBrake = m.torqueCompressionBrake.map((r, i) => (i ? [Math.round(r[0] * x), Math.round(r[1] / x)] : r)); if (m.engineLabBrake) m.engineLabBrake += `;gear=${x}`;
  for (const k of ['clutchLaunchStartRPM', 'clutchLaunchTargetRPM']) by(v, k, x, 0); v.highShiftDownRPM = v.highShiftDownRPM.map((r) => Math.round(r * x)); v.highShiftUpRPM = `$=(${limit}-200)*${x}`;
  const t = own.turbocharger; if (Array.isArray(t?.engineDef)) t.engineDef = t.engineDef.map((r) => (typeof r[0] === 'number' ? [Math.round(r[0] * x), ...r.slice(1)] : r)); by(own.antiLag, 'minActiveEngineRPM', x, 0);
}

function enginePart(g, fit, s, made) {
  const inline = s.block.layout === 'I', from = fit.engines.slice().sort((a, b) => Math.abs(cylindersOf(a) - s.block.cylinders) - Math.abs(cylindersOf(b) - s.block.cylinders) || (/_v\d/.test(a.name) === inline) - (/_v\d/.test(b.name) === inline) || (Number(b.body.mainEngine.maxRPM) || 0) - (Number(a.body.mainEngine.maxRPM) || 0))[0];
  const { at, list, standard } = intakes(g, fit.folder, from), part = copy(from.body); part.slotType = fit.slot; if (!list.length) { drop(part, (k) => k === 'turbocharger' || k === 'supercharger'); drop(part.mainEngine, (k) => k === 'turbocharger' || k === 'supercharger'); if (!Array.isArray(part.slots2) && !Array.isArray(part.slots)) part.slots = [['type', 'default', 'description']]; }
  for (const r of part.powertrain) if (isEngine(r)) r[0] = 'combustionEngine'; // a mod's own kind of engine would not know what to do with ours
  const { two, rows } = rowsOf(part), table = two ? part.slots2 : part.slots, name = `lab_${made.id}_${fit.slot}`, own = name + '_intake', row = two ? [own, [own], [], own, 'Intake', { coreSlot: true }] : [own, own, 'Intake', { coreSlot: true }];
  rows.forEach((r, i) => { const kind = kindOf(g, fit.folder, r, two), here = table.indexOf(r); if (i === at) table.splice(here, 1, row); else if (kind === 'ecu' || kind === 'block' || (kind && at >= 0)) table.splice(here, 1); });
  if (at < 0) table.push(row); // an engine in one piece: the intake with the turbo gets a slot of its own
  part.information = { authors: 'BeamNG, Engine Lab', name: `${s.name} (Engine Lab)`, value: made.value };
  const held = electronics(g, fit.folder, part.mainEngine, s), x = held?.gear || 1, set = x === 1 ? '' : `_x${Math.round(x * 1000)}`; if (set) made.sets.set(set, x);
  const red = s.ecu.redline, limit = `$labLimit${red}`, idle = s.ecu.idle, l = losses(s), m = part.mainEngine, peak = Math.max(...made.curve.torque), pops = s.ecu.pops ** 0.6, burn = efficiency(s, made.curve, (rpm) => l.still + l.drag * rpm * Math.PI / 30);
  drop(m, (k) => k.includes('torqueMod') || k.startsWith('revLimiter') || k.startsWith('soundConfig') || ['hasRevLimiter', 'maxPhysicalRPM', 'redlineTorqueDropOffRange', 'starterTorque', 'maxIdleThrottle', 'idleRPMRoughnessRate', 'torqueCompressionBrake', 'pfsSound', 'pfsPops', 'burnEfficiency'].includes(k));
  const chop = isTwo(s) ? 40 : clamp((s.head.intakeDuration + s.head.exhaustDuration) / 4 - s.head.lobeSeparation, -10, 60);
  Object.assign(m, { torque: [['rpm', 'torque'], ...torque(s, made.charge ? made.natural : made.curve)], idleRPM: idle, idleRPMRoughness: Math.round(clamp(20 + (chop - 14) * 3 - s.head.vvt, 10, 130)), maxRPM: Math.round(red * 1.04), inertia: s.block.inertia, friction: Math.round(l.still * 10) / 10, dynamicFriction: Math.round(l.drag * 1e4) / 1e4, engineBrakeTorque: Math.round(l.brake),
    maxTorqueRating: Math.round(peak * 1.7), maxOverTorqueDamage: Math.round(peak * 1.1), instantAfterFireCoef: Math.round(pops * 320) / 100, sustainedAfterFireCoef: Math.round(pops * 360) / 100, instantAfterFireVolumeCoef: 1.6, sustainedAfterFireVolumeCoef: 1.6, cylinderWallTemperatureDamageThreshold: 260, headGasketDamageThreshold: 4500000, pistonRingDamageThreshold: 4500000, connectingRodDamageThreshold: 4500000, revLimiterRPM: limit, revLimiterType: s.ecu.limiter === 'soft' ? 'soft' : 'timeBased', ...(s.ecu.limiter === 'soft' ? {} : { revLimiterCutTime: s.ecu.cutTime / 1000 }), engineLab: s.name, [KEY]: s.name, burnEfficiency: burn, ...(held ? { engineLabHeld: oneLine({ gear: x, friction: held.friction, drag: held.drag, brake: held.brake, inertia: held.inertia, peak: held.peak }) } : {}), engineLabStart: oneLine({ ...turned({ ...forGame(s), ...header(s, made.curve) }, x), waste: Math.round(made.curve.peakPower.kw * (1 / burn.at(-1)[1] - 1) / 2) }), rpmSmootherInRate: 25, rpmSmootherOutRate: 25, loadSmootherInRate: 20, loadSmootherOutRate: 20, soundConfig: 'soundConfig', soundConfigExhaust: 'soundConfigExhaust' });
  if (made.starter) { drop(m, (k) => k === 'starterSampleExhaust' || k === 'starterVolumeExhaust'); Object.assign(m, { starterSample: made.starter.file, starterVolume: 0.85, starterThrottleKillTime: Math.round(made.starter.after * 100) / 100, engineLabStarterRPM: made.starter.rpm }); }
  // The engine brake: the game has one of its own, with a lever in its trucks. How hard it brakes is what the app measured; its sound is the script's work.
  if (made.brake) Object.assign(m, { torqueCompressionBrake: [['rpm', 'torque'], [0, 0], [Math.round(made.brake.rows[0][0] * 0.85), 0], ...made.brake.rows.map(([r, nm]) => [r, Math.max(0, Math.round(-nm - l.still - l.drag * r * Math.PI / 30 - l.brake))])], engineLabBrake: oneLine({ file: made.brake.file, from: made.brake.rows[0][0] }) });
  part.variables = [...(Array.isArray(part.variables) ? part.variables : variables()), range(limit, 'rpm', red, Math.round(red * 0.6 / 50) * 50, Math.round(red * 1.1 / 50) * 50, 50, 'Rev Limit', 'Set in Engine Lab. Above it the engine loses power and wears'), range('$labVolume', 'dB', 0, -24, 0, 0.5, 'Engine Volume', 'At 0 it is as loud as the game can play it')];
  const tone = (which) => ({ sampleName: `${made.key}_${which}${set}`, sampleFolder: made.folder, mainGain: '$labVolume', onLoadGain: 1, offLoadGain: 1, maxLoadMix: 1, minLoadMix: 0, lowShelfGain: LIFT.db, lowShelfFreq: LIFT.low, highShelfGain: which === 'exhaust' ? LIFT.tips : LIFT.db, highShelfFreq: LIFT.high, eqLowGain: 0, eqLowFreq: 250, eqLowWidth: 0.1, eqHighGain: 0, eqHighFreq: 1500, eqHighWidth: 0.1, fundamentalFrequencyCylinderCount: s.block.cylinders * (isTwo(s) ? 2 : 1), eqFundamentalGain: 0 });
  drop(part, (k) => k.startsWith('soundConfig')); part.soundConfig = { ...tone('engine'), intakeMuffling: 0 }; part.soundConfigExhaust = tone('exhaust');
  const v = part.vehicleController || {}; drop(v, (k) => k.includes('RPM') || k === 'revMatchThrottle'); const to = (x) => Math.round(x * red / 50) * 50; Object.assign(v, { clutchLaunchStartRPM: idle + 500, clutchLaunchTargetRPM: Math.max(idle + 700, to(0.33)), highShiftDownRPM: [0, 0, 0, 0.47, 0.53, 0.56, 0.6, 0.6].map(to), highShiftUpRPM: `$=${limit}-200` }); part.vehicleController = v;
  weigh(part.nodes, mass(s)); const air = intakePart(s, list.length ? list : [{ body: {} }], standard, own, made.charge, made); if (x !== 1) throughGear(part, air, held, limit, s); return { [name]: part, [own]: air };
}

// Everything in the mod: path to text or bytes. mod: what the app rendered { spec, curve, natural, loops }. cars: folders, or empty for all.
export function modFiles(g, mod, cars = []) {
  const s = mod.spec, id = slug(s.name), key = `${id}_${hash([JSON.stringify({ ...s, about: '' }), ...mod.loops.map((l) => l.exhaust)])}`, folder = `art/sound/enginelab/${key}/`, auto = 'lua/vehicle/extensions/auto/', out = { [`${auto}${KEY}.lua`]: SCRIPT.replace('engineLabKey', KEY), [`${auto}${KEY.replace('_', 'Start_')}.lua`]: START.replace('engineLabKey', KEY) }, done = [], skipped = [];
  const made = { sets: new Map([['', 1]]), id, key, folder, starter: mod.starter ? { file: `${folder}${key}_starter.wav`, rpm: mod.starter.rpm, after: mod.starter.after } : null, curve: mod.curve, natural: mod.natural, charge: hasTurbo(s) && mod.natural ? turbo(s, mod.curve, mod.natural) : null, spun: mod.turbo ? { file: `${folder}${key}_turbo.sfxBlend2D.json`, full: mod.turbo.full, lift: mod.turbo.lift ? { file: `${folder}${key}_lift.wav`, loud: mod.turbo.lift.loud } : null } : null, brake: mod.brake?.length ? { file: `${folder}${key}_brake.sfxBlend2D.json`, rows: mod.brake.map((b) => [b.rpm, b.nm]) } : null, value: Math.round((3000 + mod.curve.peakPower.kw * 28) / 100) * 100 };
  const all = fits(g).filter((f) => !cars.length || cars.includes(f.folder)); for (const c of cars) if (!all.some((f) => f.folder === c)) skipped.push({ id: c, why: 'no engine bay it fits' });
  for (const f of all) { const file = enginePart(g, f, s, made); out[`vehicles/${f.folder}/enginelab/lab_${id}_${f.slot}.jbeam`] = text(file) + '\n'; if (!done.some((d) => d.id === f.folder)) done.push({ id: f.folder, name: g.names[f.folder] || f.folder }); }
  if (!done.length) throw new Error('This engine fits none of these cars.');
  if (made.starter) { out[made.starter.file] = mod.starter.wav; out[`${folder}credits.txt`] = credit(s); }
  // Two sounds, as every car of the game has them: under the bonnet and at the tips, each with a recording for every speed off the throttle and on it.
  // A turbo is a third, by its own speed.
  if (made.spun?.lift && made.charge) out[made.spun.lift.file] = mod.turbo.lift.wav;
  if (made.brake) { const l = mod.brake.map((b) => { const f = `${folder}${key}_brake_${String(b.rpm).padStart(5, '0')}.wav`; out[f] = b.exhaust; return [f, b.rpm]; }); out[made.brake.file] = JSON.stringify({ header: { version: 1 }, eventName: 'event:>Engine>default', samples: [l, l] }, null, 1); }
  for (const which of ['engine', 'exhaust', ...(made.spun && made.charge ? ['turbo'] : [])]) {
    const samples = [0, 1].map((load) => (which === 'turbo' ? mod.turbo.loops : mod.loops).filter((l) => l.load === load).sort((a, b) => a.rpm - b.rpm).map((l) => { const f = `${folder}${key}_${which}_${load ? 'on' : 'off'}_${String(l.rpm).padStart(5, '0')}.wav`; out[f] = l[which]; return [f, l.rpm]; }));
    // Behind a primary gear the game turns the engine faster or slower than it really is, so the same recordings are filed under other speeds.
    for (const [set, x] of which === 'turbo' ? [['', 1]] : made.sets) out[`${folder}${key}_${which}${set}.sfxBlend2D.json`] = JSON.stringify({ header: { version: 1 }, eventName: 'event:>Engine>default', samples: samples.map((l) => l.map(([f, rpm]) => [f, Math.round(rpm * x)])) }, null, 1);
  }
  const tag = ('LAB' + id.replace(/_/g, '')).toUpperCase().slice(0, 24); out[`mod_info/${tag}/info.json`] = JSON.stringify({ title: `${s.name} (Engine Lab)`, name: `${s.name} (Engine Lab)`, tagid: tag, version_string: '1.0', username: 'Engine Lab', tag_line: `${Math.round(mod.curve.peakPower.hp)} hp. Pick it under Engine in the parts selector` });
  out[`enginelab/${id}.engine`] = JSON.stringify(s, null, 1); return { file: `enginelab_${id}.zip`, files: out, cars: done, skipped, key };
}
