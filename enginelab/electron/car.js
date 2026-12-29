// Takes one car out of the game (or out of a mod) as it stands in the showroom: its shapes, its colours, where its engine sits and where its exhaust runs.
// Everything is read from the person's own game while the app runs. Nothing of it is kept in the app or put into a mod.
import path from 'node:path';
import fs from 'node:fs';
import { Zip, Folder, modsIn } from './game.js';
import { parse, NOT } from '../src/core/beamng.js';
import { Collada, place } from '../src/core/collada.js';
import { assemble, table, matrixOf } from '../src/core/jbeam.js';
import { route } from '../src/core/route.js';

const lower = (s) => s.toLowerCase(), text = (z, e) => z.read(e).toString('utf8');

// The files a car is made of. Its own come before those that cars share.
class Files {
  constructor(bin64, user, id) {
    this.own = []; this.shared = []; this.open = []; const add = (z, list, test, from) => { this.open.push(z); for (const e of z.list) if (test(lower(e.name))) list.push({ z, e, name: e.name, low: lower(e.name), key: `${from}|${e.name}|${e.full ?? 0}` }); };
    const dir = path.join(path.dirname(bin64), 'content', 'vehicles'), want = `vehicles/${lower(id)}/`, file = path.join(dir, id + '.zip');
    if (fs.existsSync(file)) add(new Zip(file), this.own, (n) => n.startsWith(want), id);
    // A mod that brings the car, with everything that lies in it.
    if (!this.own.length) for (const m of user ? modsIn(user) : []) { let z; try { z = m.unpacked ? new Folder(m.file) : new Zip(m.file); } catch { continue; } if (z.list.some((e) => lower(e.name) === want + 'info.json')) { add(z, this.own, (n) => n.startsWith('vehicles/'), m.name); break; } z.close(); }
    if (!this.own.length) { this.close(); throw new Error('This car was not found in the game.'); }
    const all = path.join(dir, 'common.zip'); if (fs.existsSync(all)) add(new Zip(all), this.shared, (n) => n.startsWith('vehicles/'), 'common');
  }
  close() { for (const z of this.open) try { z.close(); } catch { /* closed already */ } }
}

// Finds parts by name. Reading a file is slow, so only those are read that name the part.
class Parts {
  constructor(files) { this.files = files; this.texts = new Map(); this.seen = new Map(); this.done = new Map(); }
  text(f) { let t = this.texts.get(f); if (t === undefined) { try { t = text(f.z, f.e); } catch { t = ''; } this.texts.set(f, t); } return t; }
  body(f) { let b = this.done.get(f); if (b === undefined) { try { b = parse(this.text(f)); } catch { b = null; } this.done.set(f, b); } return b; }
  find(name) {
    if (this.seen.has(name)) return this.seen.get(name)?.body ?? null; const q = `"${name}"`; let hit = null;
    for (const list of [this.files.own, this.files.shared]) { for (const f of list) if (f.low.endsWith('.jbeam') && this.text(f).includes(q)) { const b = this.body(f)?.[name]; if (b && typeof b === 'object') { hit = { body: b, file: f }; break; } } if (hit) break; }
    this.seen.set(name, hit); return hit?.body ?? null;
  }
  from(name) { return this.seen.get(name)?.file || null; }
  main(id) { let any = null; for (const f of this.files.own) if (f.low.endsWith('.jbeam') && /"slotType"\s*:\s*"main"/.test(this.text(f))) for (const [name, body] of Object.entries(this.body(f) || {})) if (body?.slotType === 'main') { const m = { name, body }; if (name === id) return m; any ??= m; } return any; }
}

const WORDS = { exhaust: /exhaust|muffler|downpipe|tailpipe|catalytic|(^|_)cat(_|$)|midpipe|resonator|header|manifold/, gearbox: /transmission|transaxle|gearbox|trans_/, lid: /hood|bonnet|enginecover|engine_cover|enginelid|engine_lid/, wheel: /wheel|tire|tyre|hubcap/, inside: /interior|seat|dash|steer|doorpanel|gauge|console|rollcage|headliner|carpet|pedal|shifter|radio|mirror_int/, cool: /radiator|intercooler/, tail: /trunk|tailgate|decklid|deck_lid|bootlid|louver|louvre|enginebay|engine_bay|rearhatch|rear_lid/ };
const flat = (tree, out = {}) => { for (const [k, v] of Object.entries(tree || {})) { const id = v.id || k; if (v.chosenPartName !== undefined) out[id] ??= v.chosenPartName; flat(v.children, out); } return out; };

// Of all cars the game offers of this kind, the one it shows first, if an engine that can be swapped is in it.
function build(files, parts, id, slots) {
  const pcs = files.own.filter((f) => f.low.endsWith('.pc') && lower(path.posix.dirname(f.name)).endsWith('/' + lower(id))), main = parts.main(id); if (!main) throw new Error('The parts of this car can\'t be read.');
  let first = ''; try { first = lower(parse(text(files.own.find((f) => f.low === `vehicles/${lower(id)}/info.json`).z, files.own.find((f) => f.low === `vehicles/${lower(id)}/info.json`).e)).default_pc || ''); } catch { /* any will do */ }
  pcs.sort((a, b) => (path.posix.basename(b.low) === first + '.pc') - (path.posix.basename(a.low) === first + '.pc') || (a.low < b.low ? -1 : 1)); let best = null;
  for (const f of [...pcs.slice(0, 12), null]) {
    let pc = {}; if (f) try { pc = JSON.parse(text(f.z, f.e).replace(/^\uFEFF/, '')); } catch { try { pc = parse(text(f.z, f.e)); } catch { continue; } }
    const start = pc.mainPartName && parts.find(pc.mainPartName) ? { name: pc.mainPartName, body: parts.find(pc.mainPartName) } : main, car = { ...assemble(start, (n) => parts.find(n), pc.parts || (pc.partsTree ? flat(pc.partsTree.children || pc.partsTree) : {}), pc.vars || {}), paints: pc.paints || pc.colors, look: f ? path.posix.basename(f.name).slice(0, -3) : '' };
    car.engine = car.list.find((p) => slots.includes(p.slot) && p.body.mainEngine) || car.list.find((p) => p.body.mainEngine && /engine/i.test(p.slot)); best ??= car; if (car.engine) return car;
  }
  return best;
}

// Which file holds a shape. Its own files first, then shared ones, those in the folder of the part before the others.
class Shapes {
  constructor(files, keep, step) { this.files = files; this.read = new Map(); this.keep = keep; this.step = step; }
  dae(f) { let d = this.read.get(f); if (d === undefined) { try { d = new Collada(f.z.read(f.e)); } catch { d = null; } this.keep.set(f.key, d ? [...d.nodes].filter(([, n]) => n.shapes.length).map(([n]) => n) : []); } return d; }
  // names: Map of shape to the file of the part that wants it.
  find(names) {
    const got = new Map(), left = new Map(names), all = (l) => l.filter((f) => f.low.endsWith('.dae')), own = all(this.files.own), shared = all(this.files.shared), words = (f) => f.low.split(/[/_.]+/).filter((w) => w.length > 2 && !['vehicles', 'common', 'jbeam', 'dae'].includes(w));
    const near = (f, p) => { if (!p) return 0; const a = path.posix.dirname(p.low).split('/'), b = path.posix.dirname(f.low).split('/'), w = new Set(words(p)); let k = 0; while (k < a.length && a[k] === b[k]) k++; return k + words(f).filter((x) => w.has(x)).length; };
    const look = (f) => { const d = this.dae(f); let hit = false; if (d) for (const n of [...left.keys()]) if (d.has(n)) { got.set(n, d); left.delete(n); hit = true; } this.read.set(f, hit ? d : null); };
    // Those whose place is known, each from the file that lies closest to its part.
    const where = new Map(); for (const [list, more] of [[own, 100], [shared, 0]]) for (const f of list) for (const n of this.keep.get(f.key) || []) if (left.has(n)) { const k = more + near(f, left.get(n)); if (!(where.get(n)?.[0] >= k)) where.set(n, [k, f]); }
    for (const f of new Set([...where.values()].map(([, f]) => f))) look(f);
    // The rest: all that was never looked into, the likely ones first.
    const wanted = [...new Set(left.values())], most = (f) => wanted.reduce((m, p) => Math.max(m, near(f, p)), 0), rest = [...own.map((f) => [100, f]), ...shared.map((f) => [most(f), f])].filter(([, f]) => !this.keep.has(f.key)).sort((a, b) => b[0] - a[0]);
    for (const [i, [, f]] of rest.entries()) { if (!left.size) break; this.step(`Looking for its shapes, file ${i + 1} of ${rest.length}. The next car will be quicker.`); look(f); }
    this.missing = [...left.keys()]; return got;
  }
}

// The game's looks: the colour picture of each material, whether it is painted, and whether one sees through it.
function looks(files, names) {
  const out = {}, want = new Set(names.map(lower)), list = [...files.own, ...files.shared].filter((f) => f.low.endsWith('materials.json')), all = new Map();
  for (const f of list) { if (!want.size) break; let t; try { t = text(f.z, f.e); } catch { continue; } const low = lower(t); if (![...want].some((n) => low.includes(`"${n}"`))) continue; let j; try { j = parse(t); } catch { continue; }
    for (const [k, m] of Object.entries(j)) { const n = lower(String(m?.mapTo || m?.name || k)); if (!want.has(n)) continue; want.delete(n); const layers = Array.isArray(m.Stages) ? m.Stages : [], a = layers.find((s) => s.baseColorMap || s.colorMap || s.diffuseMap) || layers[0] || {}, num = (v, d) => (typeof v === 'number' ? v : d); all.set(n, { map: a.baseColorMap || a.colorMap || a.diffuseMap || null, palette: layers.map((s) => s.colorPaletteMap).find(Boolean) || null, painted: layers.some((s) => s.colorPaletteMap || s.instanceDiffuse || s.instanceBaseColor), color: a.baseColorFactor || a.diffuseColor || null, metal: num(a.metallicFactor, null), rough: num(a.roughnessFactor, null), clear: !!m.translucent, cut: !!m.alphaTest, glow: layers.some((s) => s.glow || s.emissiveMap) }); } }
  const byName = new Map([...files.shared, ...files.own].map((f) => [f.low, f])), pics = {}; let spent = 0;
  const pic = (p) => { if (typeof p !== 'string' || !p) return null; const n = lower(p).replace(/^\//, '').replace(/^(?!vehicles\/)/, ''); const stem = n.replace(/\.(png|dds|jpg|jpeg|tga)$/, ''), f = byName.get(n) || ['.dds', '.png', '.jpg'].map((e) => byName.get(stem + e)).find(Boolean); if (!f) return null; if (pics[f.low]) return f.low; if (spent > 260e6) return null; let b; try { b = f.z.read(f.e); } catch { return null; } const s = shrink(b, 1024); if (!s) return null; spent += s.length; pics[f.low] = s; return f.low; };
  for (const [n, m] of all) out[n] = { ...m, map: pic(m.map), palette: pic(m.palette) }; return { looks: out, pics };
}
// Leaves the largest steps out of a picture in the game's format, and all else as it is.
export function shrink(b, most) {
  if (b.length < 128 || b.toString('latin1', 0, 4) !== 'DDS ') return b.length < 12e6 ? new Uint8Array(b) : null;
  let h = b.readUInt32LE(12), w = b.readUInt32LE(16), n = Math.max(1, b.readUInt32LE(28)); const four = b.toString('latin1', 84, 88), dx10 = four === 'DX10', at = dx10 ? 148 : 128, kind = dx10 ? b.readUInt32LE(128) : 0; const block = four === 'DXT1' || four === 'ATI1' || four === 'BC4U' || [70, 71, 72, 79, 80, 81].includes(kind) ? 8 : /DXT|ATI2|BC5U/.test(four) || (kind >= 73 && kind <= 99) ? 16 : 0; if (!block) return b.length < 24e6 ? new Uint8Array(b) : null;
  let off = at; while (n > 1 && Math.max(w, h) > most) { off += Math.ceil(w / 4) * Math.ceil(h / 4) * block; w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); n--; } if (Math.max(w, h) > 4096) return null;
  const out = new Uint8Array(at + b.length - off); out.set(b.subarray(0, at)); out.set(b.subarray(off), at); const v = new DataView(out.buffer); v.setUint32(12, h, true); v.setUint32(16, w, true); v.setUint32(28, n, true); return out;
}

// In the app the front of the car looks towards +z and up is y. The game has the front at -y and up at z.
const APP = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1];
export function loadCar(bin64, user, id, { slots = [], keep = new Map(), step = () => {} } = {}) {
  if (NOT.includes(id)) throw new Error('This is not a car.'); const files = new Files(bin64, user, id);
  try {
    step('Reading its parts'); const parts = new Parts(files), car = build(files, parts, id, slots), want = new Map(), rows = [];
    for (const p of car.list) {
      const line = []; for (let q = p; q; q = q.under) line.push(q); const own = lower(p.slot + ' ' + p.name), inEngine = car.engine && line.includes(car.engine), up = (re) => line.slice(0, -1).some((q) => re.test(lower(q.slot)));
      let kind = 'body'; if (up(WORDS.gearbox) && !/mount/.test(own)) kind = 'gearbox'; else if (WORDS.exhaust.test(own) && !/headerpanel|header_panel|heater/.test(own) || (inEngine && up(/exhaust|header/))) kind = 'exhaust'; else if (inEngine) kind = WORDS.cool.test(own) ? 'body' : 'engine'; else if (WORDS.lid.test(own)) kind = 'lid'; else if (WORDS.tail.test(own)) kind = 'tail'; else if (up(/wheel|tire/) || WORDS.wheel.test(own) && !/steer/.test(own)) kind = 'wheel'; else if (WORDS.inside.test(own)) kind = 'inside';
      const moves = car.engine && inEngine ? null : line.slice(0, -1).findLast((q) => { const w = lower(q.slot + ' ' + q.name); return !WORDS.wheel.test(w) && (WORDS.lid.test(w) || /trunk|tailgate|decklid|deck_lid|bootlid|rearhatch|hatchback|liftgate/.test(w) || /door/.test(w) && !/doorhandle|fuel|filler|gas_?door|frunk/.test(w)); }), swing = moves && lower(moves.slot);
      if (swing && WORDS.lid.test(swing + lower(moves.name)) && kind === 'body') kind = 'lid';
      for (const r of Array.isArray(p.body.flexbodies) ? table(p.body.flexbodies) : []) { if (typeof r.mesh !== 'string' || !r.mesh || r.mesh === 'SPOTLIGHT') continue; let k = kind; const m = lower(r.mesh); if (k === 'engine' && WORDS.exhaust.test(m) && !/intake/.test(m)) k = 'exhaust'; else if (k === 'body' && /(^|_)(int|interior|seat|dash)(_|$)/.test(m)) k = 'inside'; if (!want.has(r.mesh)) want.set(r.mesh, parts.from(p.name)); rows.push({ mesh: r.mesh, kind: k, swing, m: matrixOf(r, p.moves, car.vars) }); }
    }
    step('Reading its shapes'); const shapes = new Shapes(files, keep, step), found = shapes.find(want), bins = new Map(), list_ = [], near = { engine: [], gearbox: [], exhaust: [], lid: [], tail: [], body: [] };
    for (const r of rows) for (const part of found.get(r.mesh)?.mesh(r.mesh) || []) {
      const t = place(place(part, r.m), APP); if (t.pos.some((v) => !Number.isFinite(v))) continue; near[r.kind]?.push(t.pos);
      if (r.kind === 'engine' || r.kind === 'exhaust') continue; // the ones from the app go there
      list_.push([r, t]);
    }
    // What lies above the engine opens, wherever that is; a bonnet with luggage below it stays shut.
    const about = box([...near.body, ...near.lid, ...near.tail]); if (!about) throw new Error('The shapes of this car can\'t be read.'); const bay = seat(near, about), over = new Map(), at = bay.box || { min: bay.at.map((v) => v - 0.3), max: bay.at.map((v) => v + 0.3) };
    for (const [r, t] of list_) if (r.kind === 'lid' || r.kind === 'tail') { const q = over.get(r) || [1e9, -1e9, 0, 0]; for (let i = 0; i < t.pos.length; i += 3) { q[0] = Math.min(q[0], t.pos[i + 2]); q[1] = Math.max(q[1], t.pos[i + 2]); q[2] += t.pos[i + 1]; q[3]++; } over.set(r, q); }
    for (const [r, q] of over) r.kind = Math.min(q[1], at.max[2]) - Math.max(q[0], at.min[2]) > 0.15 && q[2] / q[3] > bay.at[1] ? 'lid' : 'body';
    const hinges = swings(list_, about, bay); for (const [r, t] of list_) { const move = hinges.some((h) => h.id === r.swing) ? r.swing : '', key = r.kind + '|' + move + '|' + t.material; if (!bins.has(key)) bins.set(key, { kind: r.kind, move, material: t.material, list: [] }); bins.get(key).list.push(t); }
    step('Reading its colours'); const { looks: l, pics } = looks(files, [...new Set([...bins.values()].map((b) => b.material))]);
    const join = (list, key, w) => { const o = new Float32Array(list.reduce((n, t) => n + t.pos.length / 3 * w, 0)); let at = 0; for (const t of list) { if (t[key]) o.set(t[key], at); at += t.pos.length / 3 * w; } return o; };
    const meshes = [...bins.values()].map((b) => ({ kind: b.kind, move: b.move, material: b.material, pos: join(b.list, 'pos', 3), nor: join(b.list, 'nor', 3), uv: join(b.list, 'uv', 2) })), all = box(meshes.filter((m) => m.kind !== 'wheel').map((m) => m.pos)), wheels = box(meshes.filter((m) => m.kind === 'wheel').map((m) => m.pos));
    const ground = wheels && wheels.min[1] < all.min[1] - 0.02 ? Math.max(wheels.min[1], all.min[1] - 0.6) : all.min[1] - 0.15; // wheels without their tyres don't reach the floor
    return { id, look: car.look, hinges, meshes, looks: l, pics, box: all, ground, bay, route: route(near.exhaust, all, bay, ground), missing: shapes.missing, paint: car.paints?.[0]?.baseColor || null };
  } finally { files.close(); }
}
// What opens on this car, and what it turns on. at: a point on the hinge. axis: x across the car, y upright. angle: degrees when it is open.
export function swings(list, all, bay) {
  const by = new Map(), out = [], mid = (all.min[2] + all.max[2]) / 2, wide = all.max[0] - all.min[0]; for (const [r, t] of list) if (r.swing) { if (!by.has(r.swing)) by.set(r.swing, []); by.get(r.swing).push([r, t.pos]); }
  for (const [id, l] of by) {
    const b = box(l.map((x) => x[1])), c = b.min.map((v, k) => (v + b.max[k]) / 2), long = b.max[2] - b.min[2]; if (long < 0.25) continue;
    if (/door/.test(id) && !WORDS.lid.test(id)) { if (b.max[0] - b.min[0] > wide * 0.6 || long > 2) continue; const s = c[0] > 0 ? 1 : -1; out.push({ id, what: 'door', name: `${s > 0 ? 'Left' : 'Right'} door`, at: [s > 0 ? b.max[0] - 0.04 : b.min[0] + 0.04, c[1], b.max[2] - 0.03], axis: 'y', angle: -62 * s }); continue; }
    if (b.max[0] - b.min[0] < 0.5) continue; const back = c[2] < mid, z = back ? b.max[2] : b.min[2], engine = l.some(([r]) => r.kind === 'lid'), near = []; for (const [, p] of l) for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 2] - z) < 0.12) near.push(p[i + 1]); near.sort((x, y) => x - y);
    out.push({ id, what: engine ? 'hood' : 'trunk', name: engine ? (back ? 'Engine cover' : 'Hood') : back ? 'Trunk' : 'Front lid', at: [0, near[Math.floor(near.length * 0.8)] ?? b.max[1], z], axis: 'x', angle: (back ? 1 : -1) * (engine ? 58 : 68) });
  }
  // Two of a kind on one side: the one further back is the rear one.
  for (const h of out) { const same = out.filter((q) => q.name.replace(' rear', '') === h.name && q !== h); if (h.what === 'door' && same.some((q) => q.at[2] > h.at[2] + 0.2)) h.name = h.name.replace(' door', ' rear door'); else if (same.length && h.what !== 'door') h.name += ' ' + (out.filter((q) => q.what === h.what).indexOf(h) + 1); }
  return out;
}
export function box(list) { const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9]; for (const p of list) for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { if (p[i + k] < min[k]) min[k] = p[i + k]; if (p[i + k] > max[k]) max[k] = p[i + k]; } return min[0] > max[0] ? null : { min, max }; }
// Some cars have the gearbox and the shaft in one shape with the engine. The engine is where it is tall.
function tallPart(list, b, turn) {
  const k = turn % 180 ? 0 : 2, n = 60, step = (b.max[k] - b.min[k]) / n, top = new Float32Array(n).fill(-1e9), line = b.min[1] + (b.max[1] - b.min[1]) * 0.62; if (b.max[k] - b.min[k] < 0.7) return b;
  for (const p of list) for (let i = 0; i + 8 < p.length; i += 9) { const lo = Math.min(p[i + k], p[i + 3 + k], p[i + 6 + k]), hi = Math.max(p[i + k], p[i + 3 + k], p[i + 6 + k]), y = Math.max(p[i + 1], p[i + 4], p[i + 7]); for (let j = Math.max(0, Math.floor((lo - b.min[k]) / step)); j < n && b.min[k] + j * step <= hi; j++) top[j] = Math.max(top[j], y); }
  let x = 0, y = n - 1; while (x < y && top[x] < line) x++; while (y > x && top[y] < line) y--; if ((y - x + 1) * step < 0.3) return b; const out = { min: [...b.min], max: [...b.max] }; out.min[k] = b.min[k] + x * step; out.max[k] = b.min[k] + (y + 1) * step; return out;
}
// Where the car's own engine sits and which way it looks: its gearbox is behind it. turn: degrees to the left, seen from above.
export function seat(near, all) {
  const e = box(near.engine), g = box(near.gearbox), mid = (b) => b.min.map((v, k) => (v + b.max[k]) / 2); if (!e) { const z = all.max[2] - (all.max[2] - all.min[2]) * 0.19; return { at: [0, all.min[1] + (all.max[1] - all.min[1]) * 0.42, z], box: null, turn: 0, guess: true }; }
  let turn = 0; const c = mid(e); if (g) { const d = mid(g).map((v, k) => v - c[k]); turn = Math.abs(d[0]) > Math.abs(d[2]) * 1.15 ? (d[0] > 0 ? 270 : 90) : d[2] > 0 ? 180 : 0; } return { at: c, box: tallPart(near.engine, e, turn), turn };
}
