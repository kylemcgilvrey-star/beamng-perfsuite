// Reads the shapes of a car out of a COLLADA file. These files are over a hundred megabytes of text, so nothing is read but what is asked for.
// bytes: a Buffer. Works in Node only, where one can search in it without turning it into text first.

const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`)); return m ? m[1] : null; };
const plain = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
export const mul = (a, b) => { const o = new Array(16).fill(0); for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[r * 4 + c] += a[r * 4 + k] * b[k * 4 + c]; return o; }; // rows first
export const ONE = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
const turned = ([x, y, z, deg]) => { const l = Math.hypot(x, y, z) || 1, a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), t = 1 - c; x /= l; y /= l; z /= l; return [t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0, t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0, t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0, 0, 0, 0, 1]; };
// Numbers with spaces between them, straight from the bytes: a string for each would take ten times as long.
function floats(b, from, to, out) {
  let n = 0, i = from; while (i < to) {
    let c = b[i]; if (c <= 32) { i++; continue; }
    let neg = false, v = 0, k = 0, e = 0; if (c === 45) { neg = true; c = b[++i]; } else if (c === 43) c = b[++i];
    while (c >= 48 && c <= 57) { v = v * 10 + c - 48; c = b[++i]; } if (c === 46) { c = b[++i]; while (c >= 48 && c <= 57) { v = v * 10 + c - 48; k++; c = b[++i]; } }
    if (c === 101 || c === 69) { c = b[++i]; let en = false; if (c === 45) { en = true; c = b[++i]; } else if (c === 43) c = b[++i]; while (c >= 48 && c <= 57) { e = e * 10 + c - 48; c = b[++i]; } if (en) e = -e; }
    while (i < to && b[i] > 32) i++; if (n < out.length) out[n++] = (neg ? -v : v) * 10 ** (e - k);
  }
  return n;
}

export class Collada {
  constructor(bytes) {
    this.b = bytes; this.shapes = new Map(); this.nodes = new Map(); this.materials = new Map();
    const at = (t, from = 0) => bytes.indexOf(t, from, 'latin1'), piece = (a, z) => { const i = at('<' + a); if (i < 0) return ''; const e = at(`</${z || a}>`, i); return bytes.toString('utf8', i, e < 0 ? bytes.length : e); };
    const asset = piece('asset'); this.unit = Number(asset.match(/<unit[^>]*meter="([^"]+)"/)?.[1]) || 1; this.up = asset.match(/<up_axis>\s*(\w)/)?.[1] || 'Y';
    for (const m of piece('library_materials').matchAll(/<material\s[^>]*>/g)) { const id = attr(m[0], 'id'); this.materials.set(id, plain(attr(m[0], 'name') || id)); }
    for (let i = at('<geometry '); i >= 0; i = at('<geometry ', i + 10)) { const e = bytes.indexOf(62, i), id = attr(bytes.toString('utf8', i, e + 1), 'id'); if (id) this.shapes.set(id, e + 1); }
    const s = piece('library_visual_scenes'), stack = [{ m: this.axes() }]; let bind = null;
    for (const t of s.matchAll(/<(\/?)(node|matrix|translate|rotate|scale|instance_geometry|instance_controller|instance_material)\b([^>]*?)(\/?)>([^<]*)/g)) {
      const [, end, tag, rest, closed, body] = t, top = stack[stack.length - 1];
      if (tag === 'node') { if (end) { if (stack.length > 1) stack.pop(); } else if (!closed) { const n = { name: plain(attr(rest, 'name') || attr(rest, 'id') || ''), m: top.m, shapes: [] }; stack.push(n); if (!this.nodes.has(n.name)) this.nodes.set(n.name, n); } } else if (end) continue;
      else if (tag === 'instance_geometry') { bind = { id: attr(rest, 'url')?.slice(1), as: {} }; top.shapes?.push(bind); } else if (tag === 'instance_material') { if (bind) bind.as[attr(rest, 'symbol')] = this.materials.get(attr(rest, 'target')?.slice(1)) || attr(rest, 'target')?.slice(1); }
      else if (stack.length > 1 && !closed) { const v = body.trim().split(/\s+/).map(Number); top.m = mul(top.m, tag === 'matrix' ? v : tag === 'translate' ? [1, 0, 0, v[0], 0, 1, 0, v[1], 0, 0, 1, v[2], 0, 0, 0, 1] : tag === 'scale' ? [v[0], 0, 0, 0, 0, v[1], 0, 0, 0, 0, v[2], 0, 0, 0, 0, 1] : tag === 'rotate' ? turned(v) : ONE); }
    }
  }
  // To metres with z up, as the game has it.
  axes() { const u = this.unit; return this.up === 'Y' ? [u, 0, 0, 0, 0, 0, -u, 0, 0, u, 0, 0, 0, 0, 0, 1] : [u, 0, 0, 0, 0, u, 0, 0, 0, 0, u, 0, 0, 0, 0, 1]; }
  has(name) { return !!this.nodes.get(name)?.shapes.length; }
  // The triangles of a mesh by material: [{ material, pos, nor, uv }], three corners after three corners, moved to where the file has them.
  mesh(name) { const n = this.nodes.get(name); return n ? n.shapes.flatMap((s) => this.shape(s).map((p) => place(p, n.m))) : []; }
  shape({ id, as }) {
    let from = this.shapes.get(id); if (from === undefined) return []; const stop = this.b.indexOf('</geometry>', from, 'latin1'), b = this.b.subarray(from, stop < 0 ? this.b.length : stop); from = 0; /* only this shape: a search for what isn't in it would go through the whole file */ const at = (t, i) => b.indexOf(t, i, 'latin1'), sources = {}, out = []; let verts = null;
    for (let i = at('<source ', from); i >= 0; i = at('<source ', i + 8)) {
      const h = b.toString('latin1', i, b.indexOf(62, i) + 1), z = at('</source>', i), fa = at('<float_array', i); if (fa < 0 || fa > z) continue; const fe = b.indexOf(62, fa), count = Number(attr(b.toString('latin1', fa, fe + 1), 'count')) || 0, a = new Float32Array(count); if (count) floats(b, fe + 1, b.indexOf(60, fe), a);
      sources[attr(h, 'id')] = { a, step: Number(b.toString('latin1', fe, z).match(/stride="(\d+)"/)?.[1]) || 3 };
    }
    { const i = at('<vertices', from); if (i >= 0) { const t = b.toString('latin1', i, at('</vertices>', i)), m = [...t.matchAll(/<input[^>]*>/g)].map((x) => [attr(x[0], 'semantic'), attr(x[0], 'source')?.slice(1)]); verts = Object.fromEntries(m); } }
    for (const kind of ['triangles', 'polylist', 'polygons']) for (let i = at('<' + kind, from); i >= 0; i = at('<' + kind, i + 5)) {
      const he = b.indexOf(62, i), z = at(`</${kind}>`, i); if (b[he - 1] === 47 || z < 0) continue; const head = b.toString('latin1', i, he + 1), p0 = at('<p>', he), material = as[attr(head, 'material')] || attr(head, 'material') || ''; if (p0 < 0 || p0 > z) continue;
      const inputs = [...b.toString('latin1', he, p0).matchAll(/<input[^>]*>/g)].map((x) => ({ what: attr(x[0], 'semantic'), src: attr(x[0], 'source')?.slice(1), off: Number(attr(x[0], 'offset')) || 0, set: Number(attr(x[0], 'set')) || 0 })), step = Math.max(...inputs.map((x) => x.off)) + 1;
      const lists = [], counts = []; for (let p = p0; p >= 0 && p < z; p = kind === 'polygons' ? at('<p>', p + 3) : -1) { const pe = b.indexOf(60, p + 3), l = new Float64Array(((pe - p) >> 1) + 1), n = floats(b, p + 3, pe, l); lists.push(l.subarray(0, n)); if (kind === 'polygons') counts.push(n / step); }
      if (kind === 'polylist') { const v = at('<vcount>', he); if (v >= 0) { const ve = b.indexOf(60, v + 8), l = new Float64Array(((ve - v) >> 1) + 1); counts.push(...l.subarray(0, floats(b, v + 8, ve, l))); } }
      const all = lists.length === 1 ? lists[0] : Float64Array.from(lists.flatMap((l) => [...l])), corners = all.length / step; let tri; if (kind === 'triangles') { tri = new Uint32Array(Math.floor(corners / 3) * 3); for (let k = 0; k < tri.length; k++) tri[k] = k; } else { const t = []; let c = 0; for (const n of counts) { for (let k = 2; k < n; k++) t.push(c, c + k - 1, c + k); c += n; } tri = Uint32Array.from(t); }
      const v = inputs.find((x) => x.what === 'VERTEX'), pick = (w) => { const q = inputs.filter((x) => x.what === w).sort((a, c) => a.set - c.set)[0]; return q ? [sources[q.src], q.off] : verts?.[w] ? [sources[verts[w]], v.off] : null; }, P = [sources[verts?.POSITION], v?.off ?? 0], N = pick('NORMAL'), T = pick('TEXCOORD'); if (!P[0]) continue;
      const take = (q, w) => { const o = new Float32Array(tri.length * w); if (!q?.[0]) return null; const { a, step: st } = q[0]; for (let k = 0; k < tri.length; k++) { const j = all[tri[k] * step + q[1]] * st; for (let c = 0; c < w; c++) o[k * w + c] = a[j + c] || 0; } return o; };
      out.push({ material, pos: take(P, 3), nor: take(N, 3), uv: take(T, 2) });
    }
    return out;
  }
}

export function place(p, m) {
  const pos = new Float32Array(p.pos.length), nor = new Float32Array(p.pos.length), flip = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[1] * (m[4] * m[10] - m[6] * m[8]) + m[2] * (m[4] * m[9] - m[5] * m[8]) < 0;
  // Normals go by the cofactors, so that a stretched part keeps its shine.
  const c = [m[5] * m[10] - m[6] * m[9], m[6] * m[8] - m[4] * m[10], m[4] * m[9] - m[5] * m[8], m[2] * m[9] - m[1] * m[10], m[0] * m[10] - m[2] * m[8], m[1] * m[8] - m[0] * m[9], m[1] * m[6] - m[2] * m[5], m[2] * m[4] - m[0] * m[6], m[0] * m[5] - m[1] * m[4]], s = flip ? -1 : 1;
  for (let i = 0; i < pos.length; i += 3) { const x = p.pos[i], y = p.pos[i + 1], z = p.pos[i + 2]; for (let r = 0; r < 3; r++) pos[i + r] = m[r * 4] * x + m[r * 4 + 1] * y + m[r * 4 + 2] * z + m[r * 4 + 3]; }
  if (p.nor) for (let i = 0; i < nor.length; i += 3) { const x = p.nor[i], y = p.nor[i + 1], z = p.nor[i + 2], a = (c[0] * x + c[1] * y + c[2] * z) * s, d = (c[3] * x + c[4] * y + c[5] * z) * s, e = (c[6] * x + c[7] * y + c[8] * z) * s, l = Math.hypot(a, d, e) || 1; nor[i] = a / l; nor[i + 1] = d / l; nor[i + 2] = e / l; }
  else for (let i = 0; i < pos.length; i += 9) { const ax = pos[i + 3] - pos[i], ay = pos[i + 4] - pos[i + 1], az = pos[i + 5] - pos[i + 2], bx = pos[i + 6] - pos[i], by = pos[i + 7] - pos[i + 1], bz = pos[i + 8] - pos[i + 2], x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx, l = Math.hypot(x, y, z) || 1; for (let k = 0; k < 9; k += 3) { nor[i + k] = x / l; nor[i + k + 1] = y / l; nor[i + k + 2] = z / l; } }
  let uv = p.uv; if (flip) { uv = uv && uv.slice(); const swap = (a, w) => { for (let i = 0; i < a.length; i += 3 * w) for (let k = 0; k < w; k++) { const t = a[i + w + k]; a[i + w + k] = a[i + 2 * w + k]; a[i + 2 * w + k] = t; } }; swap(pos, 3); swap(nor, 3); if (uv) swap(uv, 2); }
  return { material: p.material, pos, nor, uv };
}
