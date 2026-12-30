// The open engine and everything one can do with it. The window and Claude both work through here, so each sees what the other does.
import { PARAMS, SECTIONS, PRESETS, get, set, clone, check, clean, layout, displacement } from '../core/spec.js';
import { turnInto } from '../core/two.js';
import { TOOLS, checkArgs } from './tools.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// What the pipe of a two-stroke works out by itself, until somebody sets one of them.
const SIZES = ['exhaust.primaryDia', ...['headerLength', 'headerEnd', 'diffuserLength', 'bellyDia', 'bellyLength', 'baffleLength', 'stingerDia', 'stingerLength'].map((k) => 'chamber.' + k)];
export const labelOf = (path) => PARAMS[path]?.label || path;
export const show = (path, v) => { const p = PARAMS[path]; if (!p) return String(v); if (p.options) return p.options[v]; if (p.flag) return v ? 'on' : 'off'; if (p.text) return v || 'usual'; return `${v}${p.unit ? (p.unit.startsWith('°') || p.unit === '%' ? '' : ' ') + p.unit : ''}`; };

export class Lab {
  // parts: what does the work { pool, sound, scene, desk }. Any of them may be missing, as in the tests.
  constructor(parts = {}) { Object.assign(this, { pool: null, sound: null, scene: null, desk: null }, parts); this.spec = clone(PRESETS[0]); this.back = []; this.forth = []; this.on = {}; this.feed = []; this.unread = []; this.marks = {}; this.dynoNow = null; this.dynoWas = null; this.live = null; this.bank = null; this.library = []; this.claudeSeen = 0; }
  listen(what, fn) { (this.on[what] ||= []).push(fn); return this; }
  tell(what, ...a) { for (const f of this.on[what] || []) f(...a); }

  // ---------------------------------------------------------------- changes
  // changes: { path: value }. drag: a slider on its way, so that one pull is one step back.
  change(changes, { by = 'you', why = '', drag } = {}) {
    const kind = changes['block.strokes']; if (kind && kind !== this.spec.block.strokes) changes = { ...turnInto(this.spec, kind), ...changes };
    if (Object.keys(changes).some((p) => SIZES.includes(p) && !same(changes[p], get(this.spec, p))) && changes['chamber.auto'] === undefined && this.spec.exhaust.header === 'chamber') changes = { ...changes, 'chamber.auto': false };
    const next = clone(this.spec); for (const [p, v] of Object.entries(changes)) set(next, p, check(p, v));
    const done = clean(next); if (Object.hasOwn(changes, 'sound')) throw new Error('Set single values of sound');
    const list = Object.keys(PARAMS).filter((p) => !same(get(done, p), get(this.spec, p))).map((p) => ({ path: p, from: get(this.spec, p), to: get(done, p) })); if (!list.length) return { changed: [], note: 'Nothing changed: these were the values already.' };
    const last = this.back[this.back.length - 1]; if (!(drag && last && last.drag === drag)) { this.back.push({ spec: this.spec, by, why, list, drag }); if (this.back.length > 200) this.back.shift(); } else { last.list = Object.keys(PARAMS).filter((p) => !same(get(done, p), get(last.spec, p))).map((p) => ({ path: p, from: get(last.spec, p), to: get(done, p) })); } this.forth = [];
    this.put(done, list, by, { why, drag });
    return { changed: list.map((c) => ({ path: c.path, from: c.from, to: c.to, ...(Object.hasOwn(changes, c.path) && !same(changes[c.path], c.to) ? { note: `${changes[c.path]} was asked for; the nearest that works is ${c.to}` } : Object.hasOwn(changes, c.path) ? {} : { note: 'follows from the rest' }) })) };
  }
  put(spec, list, by, more = {}) { this.spec = spec; const now = Date.now(); for (const c of list) this.marks[c.path] = { by, at: now, from: c.from }; if (by === 'you') this.seenByClaude(list); this.tell('spec', list, by, more); }
  // What follows from the car and not from a person: it belongs to the change before it, so undo takes back both.
  follow(changes) { const next = clone(this.spec); for (const [p, v] of Object.entries(changes)) set(next, p, check(p, v)); const done = clean(next), list = Object.keys(changes).filter((p) => !same(get(done, p), get(this.spec, p))).map((p) => ({ path: p, from: get(this.spec, p), to: get(done, p) })); if (!list.length) return false; const marks = { ...this.marks }; this.put(done, list, 'car', { follow: true }); this.marks = marks; return true; }
  seenByClaude(list) { const u = this.edits ||= {}; for (const c of list) u[c.path] = { from: u[c.path]?.from ?? c.from, to: c.to }; }
  load(raw, { by = 'you', file = null } = {}) { const s = clean(raw), kept = !s.car.id && !!this.spec.car.id; if (!s.car.id && this.spec.car.id) Object.assign(s.car, { id: this.spec.car.id, style: this.spec.car.style, body: this.spec.car.body, follow: this.spec.car.follow }); /* the car stays, and gets this engine */ const list = Object.keys(PARAMS).filter((p) => !same(get(s, p), get(this.spec, p))).map((p) => ({ path: p, from: get(this.spec, p), to: get(s, p) })); this.back.push({ spec: this.spec, by, why: 'Opened ' + s.name, list: [] }); this.forth = []; this.spec = s; this.file = file; this.marks = {}; this.dynoNow = this.dynoWas = null; this.tell('spec', list, by, { opened: true, kept }); }
  step(from, to, what, by) { const x = from.pop(); if (!x) return { note: `There is nothing to ${what}.` }; const list = Object.keys(PARAMS).filter((p) => !same(get(x.spec, p), get(this.spec, p))).map((p) => ({ path: p, from: get(this.spec, p), to: get(x.spec, p) })); to.push({ ...x, spec: this.spec, drag: undefined }); this.put(x.spec, list, by, { undo: what, opened: x.spec.name !== this.spec.name }); return { [what === 'undo' ? 'undone' : 'redone']: list.map((c) => c.path), engine: x.spec.name }; }
  undo(by = 'you') { return this.step(this.back, this.forth, 'undo', by); }
  redo(by = 'you') { return this.step(this.forth, this.back, 'redo', by); }
  say(text, by, more = {}) { const m = { text: String(text).slice(0, 4000), by, at: Date.now(), ...more }; this.feed.push(m); if (this.feed.length > 300) this.feed.shift(); if (by === 'you') this.unread.push({ text: m.text, at: new Date(m.at).toISOString() }); this.tell('feed', m); return m; }

  // ---------------------------------------------------------------- measuring
  async dyno(points = 16) {
    const spec = this.spec, d = await this.pool.run('dyno', { spec, points }, 'dyno'); if (spec !== this.spec) { const s = { ...spec, sound: 0, car: 0 }, n = { ...this.spec, sound: 0, car: 0 }; if (!same(s, n)) return d; }
    if (this.dynoNow && !same(this.dynoNow.torque, d.torque)) this.dynoWas = this.dynoNow; this.dynoNow = d; this.tell('dyno', d, this.dynoWas); return d;
  }
  facts() { const s = this.spec, L = layout(s); return { name: s.name, about: s.about, displacement_litres: Math.round(displacement(s) * 1e5) / 100, firing_order: L.order.join('-'), degrees_between_firings: L.gaps, even_firing: L.even, ...(L.note ? { note: L.note } : {}) }; }
  now() { const t = this.live; if (!t) return { running: false, note: 'The sound is not started yet.' }; const r = (v, k = 1) => Math.round(v * k) / k; return { running: t.rpm > 200, rpm: r(t.rpm), throttle: r(t.throttle, 100), mode: t.mode, torque_nm: r(t.torque), boost_psi: r(t.boost, 10), lambda: r(t.lambda, 100), exhaust_kelvin: r(t.egt), tailpipe_kelvin: r(t.tail || 0), header_wall_kelvin: r(t.metal || 0), back_pressure_kpa: r(t.back || 0, 10), coolant_celsius: r(t.coolant ?? 0), knock: r(t.knock, 100), spark_degrees: r(t.spark, 10), decibel_at_1m: r(t.spl) }; }
  short(d) { if (!d) return null; const r = (a, k = 1) => a.map((v) => Math.round(v * k) / k); return { peak_torque: { nm: Math.round(d.peakTorque.nm), rpm: d.peakTorque.rpm }, peak_power: { hp: Math.round(d.peakPower.hp), kw: Math.round(d.peakPower.kw), rpm: d.peakPower.rpm }, rpm: d.rpm, torque_nm: r(d.torque), power_kw: r(d.power), volumetric_efficiency: r(d.ve, 100), knock: r(d.knock, 100), timing_taken_out_degrees: r(d.retard, 10), exhaust_kelvin: r(d.egt), back_pressure_kpa: d.back ? r(d.back, 10) : undefined, spark_degrees: r(d.spark, 10), boost_psi: r(d.boost, 10) }; }

  // ---------------------------------------------------------------- Claude's hands
  async command(name, args = {}) {
    checkArgs(name, args); this.claudeSeen = Date.now(); this.tell('claude', name, args);
    const spec = this.spec, by = 'claude';
    if (name === 'get_engine') { const s = clone(spec); if (args.only) { if (!SECTIONS[args.only]) throw new Error('Sections are ' + Object.keys(SECTIONS).join(', ')); return { ...this.facts(), [args.only]: s[args.only] }; } return { ...this.facts(), values: Object.fromEntries(Object.keys(SECTIONS).map((k) => [k, s[k]])), dyno: this.short(this.dynoNow), live: this.now(), recording: this.bank ? { name: this.bank.name, loops: this.bank.loops.length, speeds: this.bank.range } : null }; }
    if (name === 'list_values') return Object.fromEntries(Object.entries(PARAMS).filter(([p]) => !args.section || p.startsWith(args.section + '.')).map(([p, d]) => [p, { is: d.label, now: get(spec, p), ...(d.options ? { options: d.options } : d.flag ? { type: 'on or off' } : d.text ? { type: 'text' } : { unit: d.unit || undefined, from: d.min, to: d.max }), help: d.help }]));
    if (name === 'set_values') { const r = this.change(args.changes, { by, why: args.why }); if (r.changed.length) this.say(args.why || 'Changed ' + r.changed.map((c) => labelOf(c.path)).join(', '), by, { changes: r.changed }); return { ...r, engine: this.facts() }; }
    if (name === 'dyno') { const was = this.dynoNow, d = await this.dyno(Math.max(8, Math.min(40, Math.round(args.points || 16)))); return { ...this.short(d), ...(was ? { before: { hp: Math.round(was.peakPower.hp), at: was.peakPower.rpm, nm: Math.round(was.peakTorque.nm), at_rpm: was.peakTorque.rpm } } : {}) }; }
    if (name === 'listen') return this.pool.run('listen', { spec, rpm: Math.max(300, Math.min(spec.ecu.redline, args.rpm)), gas: Math.max(0, Math.min(1, args.throttle ?? 1)) });
    if (name === 'undo') return this.undo(by); if (name === 'redo') return this.redo(by);
    if (name === 'say') { this.say(args.text, by); return { shown: true }; }
    if (name === 'read_messages') { const m = this.unread, e = this.edits || {}; this.unread = []; this.edits = {}; return { messages: m, changed_by_the_person: e }; }
    if (name === 'open_engine') { const all = [...PRESETS.map((p) => ({ name: p.name, about: p.about, ready_made: true, p })), ...this.library.map((p) => ({ name: p.name, about: p.about, saved: true, p }))]; if (!args.name) return all.map(({ p, ...x }) => x); const hit = all.findLast((x) => x.name.toLowerCase() === args.name.toLowerCase()); if (!hit) throw new Error('No engine with that name. Call this without a name for the list.'); this.load(hit.p, { by }); this.say(`Opened ${hit.name}.`, by); return this.facts(); }
    const f = this.window?.[name]; if (!f) throw new Error(`${name} needs the app's window`); return f(args, by);
  }
}
export { TOOLS };
