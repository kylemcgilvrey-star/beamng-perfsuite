// Just enough of how the game puts a car together from its parts to know which shapes it is made of and where they are.
const isMap = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);

// Values such as "$=$track*0.5+0.2". The game runs them as Lua; here they are only read. Anything else than sums gives null.
export function reckon(text, vars) {
  const t = []; const re = /\s*(\$[\w]+|\d*\.?\d+(?:[eE][-+]?\d+)?|[A-Za-z_][\w.]*|<=|>=|==|~=|[-+*/^%<>(),])/gy; let m, i = 0; const src = text.replace(/^\$=/, ''); while (re.lastIndex < src.trimEnd().length) { m = re.exec(src); if (!m) return null; t.push(m[1]); }
  const F = { min: Math.min, max: Math.max, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sqrt: Math.sqrt, sin: Math.sin, cos: Math.cos, tan: Math.tan, rad: (x) => x * Math.PI / 180, deg: (x) => x * 180 / Math.PI, round: Math.round, square: (x) => x * x, sign: Math.sign, clamp: (x, a, b) => Math.max(a, Math.min(b, x)), case: (s, ...a) => a[(typeof s === 'boolean' ? (s ? 1 : 2) : Math.floor(s)) - 1] ?? a.at(-1) }, no = () => { throw new Error('?'); };
  const LEVELS = [['or'], ['and'], ['<', '>', '<=', '>=', '==', '~='], ['+', '-'], ['*', '/', '%']], truth = (v) => v !== false && v !== null && v !== undefined;
  const level = (k) => { if (k === LEVELS.length) return unary(); let a = level(k + 1); while (LEVELS[k].includes(t[i])) { const o = t[i++], b = level(k + 1); a = { or: () => (truth(a) ? a : b), and: () => (truth(a) ? b : a), '<': () => a < b, '>': () => a > b, '<=': () => a <= b, '>=': () => a >= b, '==': () => a === b, '~=': () => a !== b, '+': () => a + b, '-': () => a - b, '*': () => a * b, '/': () => a / b, '%': () => a - b * Math.floor(a / b) }[o](); } return a; };
  const unary = () => { if (t[i] === '-') { i++; return -unary(); } if (t[i] === 'not') { i++; return !truth(unary()); } const a = atom(); if (t[i] === '^') { i++; return a ** unary(); } return a; };
  const atom = () => { const w = t[i++]; if (w === undefined) no(); if (w === '(') { const v = level(0); if (t[i++] !== ')') no(); return v; } if (w[0] === '$') return Object.hasOwn(vars, w) ? vars[w] : no(); if (/^[\d.]/.test(w)) return Number(w); if (w === 'true') return true; if (w === 'false') return false; if (w === 'nil') return null; const f = w.replace(/^math\./, ''); if (f === 'pi') return Math.PI; if (!Object.hasOwn(F, f) || t[i++] !== '(') no(); const a = []; while (t[i] !== ')') { a.push(level(0)); if (t[i] === ',') i++; else if (t[i] !== ')') no(); } i++; return F[f](...a); };
  try { const v = level(0); return i === t.length ? v : null; } catch { return null; }
}
export const value = (x, vars) => (typeof x === 'string' && x[0] === '$' ? (x[1] === '=' ? reckon(x, vars) : Object.hasOwn(vars, x) ? vars[x] : null) : x);

const slotsOf = (p) => (Array.isArray(p.slots2) ? table(p.slots2) : Array.isArray(p.slots) ? table(p.slots) : []);
// Tables with a head: every row becomes an object, and maps between the rows go along with all that follow.
export function table(rows) {
  const head = rows[0], out = []; let along = {}; if (!Array.isArray(head)) return out;
  for (const r of rows.slice(1)) if (isMap(r)) along = { ...along, ...r }; else if (Array.isArray(r)) { const o = { ...along }; r.forEach((v, i) => { if (i < head.length) o[String(head[i]).replace(/:$/, '')] = v; else if (isMap(v)) Object.assign(o, v); }); out.push(o); }
  return out;
}
const MOVES = /^node(Offset|Move|Rotate)\d*$/;

// find(name): the part with that name, or null. main: the part the car starts with. chosen: what the car's file of parts says, by slot.
// Gives the parts from the top down: { name, body, slot, moves, under }, moves being where the slots above put it.
export function assemble(main, find, chosen = {}, own = {}) {
  const list = [], vars = {}, walk = (name, body, slot, moves, under, depth) => {
    const e = { name, body, slot, moves, under }; list.push(e); if (depth > 24) return;
    for (const v of Array.isArray(body.variables) ? table(body.variables) : []) if (typeof v.name === 'string') vars[v.name] = own[v.name] ?? value(v.default, vars) ?? 0;
    for (const s of slotsOf(body)) {
      const id = s.name || s.type; if (!id) continue; const want = chosen[id], pick = want === undefined ? s.default : want === 'none' ? '' : want; if (!pick) continue; let p = find(pick), n = pick; if (!p && want !== undefined && s.default) { n = s.default; p = find(n); } if (!p) continue;
      const add = Object.fromEntries(Object.entries(s).filter(([k, v]) => MOVES.test(k) && isMap(v))); walk(n, p, id, { ...moves, ...add }, e, depth + 1);
    }
  };
  walk(main.name, main.body, 'main', {}, null, 0); return { list, vars };
}

// ---------------------------------------------------------------- where a shape goes

const RAD = Math.PI / 180;
export const turn = (x, y, z) => { const [a, b, c] = [x, y, z].map((v) => v * RAD), sx = Math.sin(a), cx = Math.cos(a), sy = Math.sin(b), cy = Math.cos(b), sz = Math.sin(c), cz = Math.cos(c); return [cz * cy - sz * sx * sy, -sz * cx, cz * sy + sz * sx * cy, sz * cy + cz * sx * sy, cz * cx, sz * sy - cz * sx * cy, -cx * sy, sx, cx * cy]; }; // z, then x, then y
const by = (r, [x, y, z]) => [r[0] * x + r[1] * y + r[2] * z, r[3] * x + r[4] * y + r[5] * z, r[6] * x + r[7] * y + r[8] * z];
const times = (a, b) => { const o = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6]); return o; };
const xyz = (o, vars, other = 0) => ['x', 'y', 'z'].map((k) => { const v = o ? value(o[k], vars) : null; return typeof v === 'number' && Number.isFinite(v) ? v : other; });
// The slots above a part can turn it, push it to its own side of the car, and move it.
export function moved(p, moves, vars) {
  let r = [1, 0, 0, 0, 1, 0, 0, 0, 1], at = [0, 0, 0]; const side = Math.sign(p[0]), list = {}; for (const [k, v] of Object.entries(moves)) { const m = k.match(/^node(Offset|Move|Rotate)(\d*)$/); if (m && isMap(v)) (list[Number(m[2]) || 0] ||= {})[m[1]] = v; } const go = (v) => { at = at.map((a, i) => a + by(r, v)[i]); };
  for (const k of Object.keys(list).map(Number).sort((a, b) => a - b)) { const o = list[k]; if (o.Rotate) { const q = turn(...xyz(o.Rotate, vars)), c = ['px', 'py', 'pz'].map((n) => Number(value(o.Rotate[n], vars)) || 0), t = by(q, c); go(c.map((v, i) => v - t[i])); r = times(r, q); } if (o.Offset && !moves.ignoreNodeOffset) { const v = xyz(o.Offset, vars); go([side * v[0], v[1], v[2]]); } if (o.Move) go(xyz(o.Move, vars)); }
  return { at: by(r, p).map((v, i) => v + at[i]), r };
}
// The way of one row of flexbodies, as a matrix with its rows first.
export function matrixOf(row, moves, vars) {
  const all = { ...moves, ...Object.fromEntries(Object.entries(row).filter(([k, v]) => MOVES.test(k) && isMap(v))) }, s = xyz(row.scale, vars, 1), { at, r } = moved(xyz(row.pos, vars), all, vars), q = row.rot ? times(r, turn(...xyz(row.rot, vars))) : r;
  return [q[0] * s[0], q[1] * s[1], q[2] * s[2], at[0], q[3] * s[0], q[4] * s[1], q[5] * s[2], at[1], q[6] * s[0], q[7] * s[1], q[8] * s[2], at[2], 0, 0, 0, 1];
}
