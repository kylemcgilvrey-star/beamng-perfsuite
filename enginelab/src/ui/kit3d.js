// The tools the engine is built with: closed solids with real edges, pipes with real bends, bolts, and free room for whatever has to find its way.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), PI = Math.PI, RAD = PI / 180, mm = 1e-3;
export const UP = V(0, 1, 0), AX = V(1, 0, 0), AZ = V(0, 0, 1), clamp = THREE.MathUtils.clamp;

// Every surface gets the same grain size, whatever the shape: 9 cm of metal for each repeat.
function boxUV(geo) {
  const p = geo.attributes.position, n = geo.attributes.normal, k = 1 / 0.09; if (!n) return; const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { const x = Math.abs(n.getX(i)), y = Math.abs(n.getY(i)), z = Math.abs(n.getZ(i)); uv[i * 2] = (x > y && x > z ? p.getZ(i) : p.getX(i)) * k; uv[i * 2 + 1] = (y >= x && y > z ? p.getZ(i) : p.getY(i)) * k; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// A way through space, asked for by how far one has gone (0 to 1).
export class Path {
  constructor(points) {
    const p = this.p = points.filter((q, i) => !i || q.distanceTo(points[i - 1]) > 1e-5); if (p.length < 2) p.push(p[0].clone().add(V(0, 1e-4, 0)));
    this.s = [0]; for (let i = 1; i < p.length; i++) this.s.push(this.s[i - 1] + p[i].distanceTo(p[i - 1])); this.length = this.s.at(-1);
  }
  at(t) { const d = clamp(t, 0, 1) * this.length, s = this.s; let a = 0, b = s.length - 1; while (b - a > 1) { const m = (a + b) >> 1; if (s[m] <= d) a = m; else b = m; } return this.p[a].clone().lerp(this.p[b], (d - s[a]) / (s[b] - s[a] || 1)); }
  dir(t) { const e = Math.min(0.02, 0.004 / Math.max(0.01, this.length)); return this.at(Math.min(1, t + e)).sub(this.at(Math.max(0, t - e))).normalize(); }
  getPoint(t) { return this.at(t); } getTangent(t) { return this.dir(t); } getLength() { return this.length; }
}
// As a pipe is made on a bender: straight pieces, and bends of one radius between them.
export function bent(points, radius) {
  const pts = points.filter((q, i) => !i || q.distanceTo(points[i - 1]) > 1e-4), out = [pts[0].clone()], cut = []; cut[0] = 0; cut[pts.length - 1] = 0;
  const half = pts.map((p, i) => { if (!i || i === pts.length - 1) return 0; const a = pts[i - 1].clone().sub(p).normalize(), b = pts[i + 1].clone().sub(p).normalize(); return (PI - Math.acos(clamp(a.dot(b), -1, 1))) / 2; });
  for (let i = 1; i < pts.length - 1; i++) cut[i] = radius * Math.tan(Math.min(half[i], 1.45));
  for (let k = 0; k < 6; k++) for (let i = 0; i < pts.length - 1; i++) { const d = pts[i].distanceTo(pts[i + 1]) * 0.999, w = cut[i] + cut[i + 1]; if (w > d) { cut[i] *= d / w; cut[i + 1] *= d / w; } }
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], c = cut[i]; if (half[i] < 0.01 || c < 1e-4) { out.push(p.clone()); continue; } const u = pts[i - 1].clone().sub(p).normalize(), w = pts[i + 1].clone().sub(p).normalize(), r = c / Math.tan(half[i]), ctr = p.clone().addScaledVector(u.clone().add(w).normalize(), r / Math.cos(half[i])), a = p.clone().addScaledVector(u, c).sub(ctr), b = p.clone().addScaledVector(w, c).sub(ctr), ang = a.angleTo(b), n = Math.max(2, Math.ceil(ang / 0.13));
    for (let j = 0; j <= n; j++) { const t = j / n; out.push(ctr.clone().add(a.clone().multiplyScalar(Math.sin((1 - t) * ang) / Math.sin(ang)).add(b.clone().multiplyScalar(Math.sin(t * ang) / Math.sin(ang))))); }
  }
  out.push(pts.at(-1).clone()); return new Path(out);
}
// As a hose or a wire lies: no straight pieces.
export function loose(points, n = 60) { const c = new THREE.CatmullRomCurve3(points, false, 'centripetal'); return new Path(Array.from({ length: n + 1 }, (_, i) => c.getPoint(i / n))); }

// The outline around a set of round things.
export function hull(circles, n = 40) {
  const pts = []; for (const { x, y, R } of circles) for (let i = 0; i < n; i++) pts.push([x + Math.cos(i / n * PI * 2) * R, y + Math.sin(i / n * PI * 2) * R]); pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), half = (q) => { const h = []; for (const p of q) { while (h.length > 1 && cr(h[h.length - 2], h[h.length - 1], p) <= 1e-12) h.pop(); h.push(p); } h.pop(); return h; };
  return half(pts).concat(half(pts.slice().reverse()));
}

export function kit(g, detail = 1) {
  const parts = {}, screws = new Map(), n_ = (n, low = 6) => Math.max(low, Math.round(n * Math.min(1, 0.3 + 0.7 * detail)));
  const K = { parts, g, detail, fine: detail > 0.7, who: null };
  const add = K.add = (part, geo, mat, parent = g, pos, rot) => { const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; m.userData.part = part; m.userData.solid = K.who || part; if (mat?.normalMap && !mat.vertexColors) boxUV(geo); if (pos) m.position.copy(pos); if (rot) m.rotation.set(...rot); parent.add(m); (parts[part] ||= []).push(m); return m; };
  K.turn = (m, dir, from = UP) => { m.quaternion.setFromUnitVectors(from, dir.clone().normalize()); return m; };
  // The things made inside belong to one part that is bolted together.
  K.as = (who, f) => { const was = K.who; K.who = who; const r = f(); K.who = was; return r; };
  K.box = (w, h, d, rad = 0.006) => new RoundedBoxGeometry(w, h, d, detail > 0.7 ? 3 : 1, Math.min(rad, w / 2.2, h / 2.2, d / 2.2));
  K.cyl = (a, b, h, n = 40) => new THREE.CylinderGeometry(a, b, h, n_(n), 1);
  // A round part with broken edges, along y.
  K.disc = (r, h, c = 0.0015, n = 48) => K.lathe([[0, -h / 2], [r - c, -h / 2], [r, -h / 2 + c], [r, h / 2 - c], [r - c, h / 2], [0, h / 2]], n);
  K.lathe = (pts, n = 48) => { // hard edges stay hard: every piece of the profile gets its own normals where it turns sharply
    let area = 0; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; area += p[0] * q[1] - q[0] * p[1]; }); if (area < 0) pts = pts.slice().reverse(); // outside is outside, however the profile is written down
    const seg = n_(n, 10), pos = [], nor = [], idx = [], nn = pts.map((p, i) => { if (i === pts.length - 1) return null; const q = pts[i + 1], dx = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dx, dy) || 1; return [dy / l, -dx / l]; });
    for (let i = 0; i < pts.length - 1; i++) {
      if (Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) < 1e-7) continue; const soft = (a, b) => a && b && a[0] * b[0] + a[1] * b[1] > 0.8, mix = (a, b) => { const x = a[0] + b[0], y = a[1] + b[1], l = Math.hypot(x, y); return [x / l, y / l]; };
      const a = soft(nn[i - 1], nn[i]) ? mix(nn[i - 1], nn[i]) : nn[i], b = soft(nn[i], nn[i + 1]) ? mix(nn[i], nn[i + 1]) : nn[i], base = pos.length / 3;
      for (let j = 0; j <= seg; j++) { const w = j / seg * PI * 2, s = Math.sin(w), c = Math.cos(w); for (const [p, q] of [[pts[i], a], [pts[i + 1], b]]) { pos.push(p[0] * s, p[1], p[0] * c); nor.push(q[0] * s, q[1], q[0] * c); } }
      for (let j = 0; j < seg; j++) { const o = base + j * 2; idx.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); }
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); const uv = new Float32Array(pos.length / 3 * 2); for (let i = 0; i < uv.length / 2; i++) { uv[i * 2] = Math.atan2(pos[i * 3], pos[i * 3 + 2]) / PI; uv[i * 2 + 1] = pos[i * 3 + 1] / 0.09; } geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx); return geo;
  };
  // A ring seen in section: inside and outside radius, from y0 to y1.
  K.ring = (r0, r1, y0, y1, n = 48, c = 0.0008) => K.lathe([[r0, y0], [r1 - c, y0], [r1, y0 + c], [r1, y1 - c], [r1 - c, y1], [r0, y1], [r0, y0]], n);
  const shape = (pts) => (pts instanceof THREE.Shape ? pts : new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))));
  // A drawing in x and y, pulled along z around its middle.
  K.extrude = (pts, depth, bevel = 0.004, curve = 20) => { const b = Math.min(bevel, depth * 0.45), e = new THREE.ExtrudeGeometry(shape(pts), { depth: depth - 2 * b, bevelEnabled: b > 0, bevelSize: b, bevelOffset: -b, bevelThickness: b, bevelSegments: detail > 0.7 ? 3 : 1, curveSegments: n_(curve) }); e.translate(0, 0, -depth / 2 + b); return e; };
  // The same, smooth around the outline: for castings with round sides.
  K.cast = (pts, depth, bevel = 0.004, curve = 20) => smooth(K.extrude(pts, depth, bevel, curve), 0.72);
  // A closed pipe along a way. radius: a number, or a function of how far one is. wide: how much wider than high.
  K.tube = (way, radius, seg = 48, n = 20, open = false) => {
    if (Array.isArray(way)) way = loose(way); const N = n_(seg, 8), S = n_(n, 8), rad = typeof radius === 'function' ? radius : () => radius, pos = [], nor = [], uv = [], idx = [], pts = [], tan = [];
    // Points where the way turns, fewer where it is straight.
    let ts = Array.from({ length: N + 1 }, (_, i) => i / N); if (way instanceof Path && way.p.length < N * 1.6 && typeof radius !== 'function') ts = way.s.map((s) => s / way.length);
    for (const t of ts) { pts.push(way.getPoint(t)); tan.push(way.getTangent(t).normalize()); }
    let e = Math.abs(tan[0].y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0); e.addScaledVector(tan[0], -e.dot(tan[0])).normalize(); const q = new THREE.Quaternion();
    for (let i = 0; i < pts.length; i++) { if (i) { q.setFromUnitVectors(tan[i - 1], tan[i]); e = e.clone().applyQuaternion(q); e.addScaledVector(tan[i], -e.dot(tan[i])).normalize(); } const f = V().crossVectors(tan[i], e), R = rad(ts[i]); for (let j = 0; j <= S; j++) { const a = j / S * PI * 2, c = Math.cos(a), s = Math.sin(a), x = e.x * c + f.x * s, y = e.y * c + f.y * s, z = e.z * c + f.z * s; pos.push(pts[i].x + x * R, pts[i].y + y * R, pts[i].z + z * R); nor.push(x, y, z); uv.push(ts[i], j / S); } }
    for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < S; j++) { const a = i * (S + 1) + j, b = a + S + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
    for (const [i, d] of [[0, -1], [pts.length - 1, 1]]) { const o = pos.length / 3; for (let j = 0; j <= S; j++) { const k = (i * (S + 1) + j) * 3; pos.push(pos[k], pos[k + 1], pos[k + 2]); nor.push(tan[i].x * d, tan[i].y * d, tan[i].z * d); uv.push(ts[i], 0); } for (let j = 1; j < S - 1; j++) d > 0 ? idx.push(o, o + j, o + j + 1) : idx.push(o, o + j + 1, o + j); }
    void open; const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); return geo;
  };
  // A flange around a pipe: a plate with one ear for each bolt. In x and z, bolts on their circle.
  K.flange = (r, holes, reach, thick) => { const c = Array.from({ length: holes }, (_, i) => { const a = i / holes * PI * 2; return { x: Math.cos(a) * reach, y: Math.sin(a) * reach, R: 0.0095 }; }), sh = new THREE.Shape((holes < 4 ? hull([{ x: 0, y: 0, R: r * 1.22 }, ...c], 28) : hull(c, 20)).map(([x, y]) => new THREE.Vector2(x, y))), h = new THREE.Path(); h.absarc(0, 0, r * 0.94, 0, PI * 2, true); sh.holes.push(h); const e = K.extrude(sh, thick, 0.001); e.rotateX(-PI / 2); return e; };
  // Bolts: a washer under a hexagon. Collected, then drawn in one go.
  K.bolts = (part, list, size = 0.006, mat, parent = g) => { const key = [part, mat.uuid ?? mat.name, parent.uuid].join(); let e = screws.get(key); if (!e) screws.set(key, e = { part, mat, parent, list: [] }); for (const [p, n] of list) e.list.push({ p, n, size }); };
  K.done = () => {
    const hex = merge([boltHead(n_(18, 8)), new THREE.CylinderGeometry(1, 1.04, 1.1, 6).translate(0, 0.86, 0)]);
    for (const { part, mat, parent, list } of screws.values()) { const m = new THREE.InstancedMesh(hex, mat, list.length), o = new THREE.Object3D(); list.forEach(({ p, n, size }, i) => { o.position.copy(p); o.quaternion.setFromUnitVectors(UP, n); o.scale.setScalar(size); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }); m.castShadow = detail > 0.7; m.receiveShadow = true; m.userData.part = part; m.userData.bolts = true; parent.add(m); } screws.clear();
  };
  // Still parts of one kind and one material become one mesh: fewer things to draw. keep: groups that move.
  K.merge = (skip = () => false) => {
    const bins = new Map(); g.updateMatrixWorld(true);
    g.traverse((o) => { if (!o.isMesh || o.isInstancedMesh || o.children.length || skip(o) || o.material.isMeshBasicMaterial && o.material.transparent) return; const side = ['header', 'exhaust', 'boost'].includes(o.userData.part) ? Math.sign(o.geometry.boundingSphere?.center.x ?? (o.geometry.computeBoundingSphere(), o.geometry.boundingSphere.center.x + o.position.x)) : 0, key = [o.parent.uuid, o.userData.part, o.material.uuid ?? o.material.name, side].join(); let b = bins.get(key); if (!b) bins.set(key, b = []); b.push(o); });
    for (const list of bins.values()) { if (list.length < 2) continue; const [a] = list, m = new THREE.Mesh(merge(list.map((o) => { o.updateMatrix(); const e = o.geometry; e.applyMatrix4(o.matrix); return e; })), a.material); m.castShadow = m.receiveShadow = true; m.userData.part = a.userData.part; a.parent.add(m); for (const o of list) { o.parent.remove(o); o.geometry.dispose(); } const l = parts[a.userData.part].filter((o) => !list.includes(o)); l.push(m); parts[a.userData.part] = l; }
  };
  return K;
}

const boltHead = (n) => new THREE.CylinderGeometry(1.45, 1.55, 0.32, n).translate(0, 0.16, 0);

// Several shapes in one.
export function merge(list) {
  let nv = 0, ni = 0; const color = list.some((e) => e.attributes.color); for (const e of list) { nv += e.attributes.position.count; ni += e.index ? e.index.count : e.attributes.position.count; }
  const pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), col = color && new Float32Array(nv * 3).fill(1), idx = new Uint32Array(ni); let v = 0, i = 0;
  for (const e of list) { const a = e.attributes, c = a.position.count; pos.set(a.position.array.subarray(0, c * 3), v * 3); nor.set(a.normal.array.subarray(0, c * 3), v * 3); if (a.uv) uv.set(a.uv.array.subarray(0, c * 2), v * 2); if (a.color) col.set(a.color.array.subarray(0, c * 3), v * 3); if (e.index) for (let k = 0; k < e.index.count; k++) idx[i++] = e.index.getX(k) + v; else for (let k = 0; k < c; k++) idx[i++] = k + v; v += c; }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); if (color) geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); geo.setIndex(new THREE.BufferAttribute(idx, 1)); return geo;
}

// Normals shared between faces that hardly turn against each other: round castings look round, edges stay edges.
export function smooth(geo, limit = 0.7) {
  const e = geo.index ? geo.toNonIndexed() : geo, p = e.attributes.position, n = p.count, F = [], at = new Map(), a = V(), b = V(), c = V();
  for (let i = 0; i < n; i += 3) { a.fromBufferAttribute(p, i); b.fromBufferAttribute(p, i + 1).sub(a); c.fromBufferAttribute(p, i + 2).sub(a); F.push(V().crossVectors(b, c)); }
  const unit = F.map((f) => f.clone().normalize()), key = (i) => Math.round(p.getX(i) * 2e4) + '_' + Math.round(p.getY(i) * 2e4) + '_' + Math.round(p.getZ(i) * 2e4); for (let i = 0; i < n; i++) { const k = key(i), l = at.get(k); if (l) l.push(i); else at.set(k, [i]); }
  const nor = new Float32Array(n * 3), s = V(); for (const l of at.values()) for (const i of l) { const f = (i / 3) | 0; s.set(0, 0, 0); for (const j of l) { const h = (j / 3) | 0; if (unit[f].dot(unit[h]) > limit) s.add(F[h]); } if (s.lengthSq() < 1e-20) s.copy(unit[f]); s.normalize(); nor[i * 3] = s.x; nor[i * 3 + 1] = s.y; nor[i * 3 + 2] = s.z; }
  e.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); return e;
}

// Where there is room. A grid that knows how far the next part is, and finds ways around all of them.
export class Room {
  constructor(lo, hi, cell = 0.016) { this.lo = lo; this.c = cell; this.n = [0, 1, 2].map((i) => Math.max(4, Math.ceil((hi.getComponent(i) - lo.getComponent(i)) / cell))); const [a, b, c] = this.n; this.full = new Uint8Array(a * b * c); this.d = null; }
  id(i, j, k) { return i + this.n[0] * (j + this.n[1] * k); }
  // Fills in everything that is in the group, by its surface.
  add(root, skip = () => false) {
    const M = new THREE.Matrix4(), c = this.c, st = 0.7, s2 = st * st, [A, B, C] = this.n, AB = A * B, { x: X, y: Y, z: Z } = this.lo, full = this.full; root.updateMatrixWorld(true); const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(); let P = new Float64Array(3e4);
    // Everything here is counted in cells.
    root.traverse((o) => {
      if (!o.isMesh || skip(o) || o.userData.bolts || (o.material.transparent && o.material.blending === THREE.AdditiveBlending)) return; const p = o.geometry.attributes.position.array, ix = o.geometry.index?.array, nv = o.geometry.attributes.position.count, n = ix ? ix.length : nv; M.multiplyMatrices(inv, o.matrixWorld); if (P.length < nv * 3) P = new Float64Array(nv * 3);
      const [e0, e1, e2, , e4, e5, e6, , e8, e9, e10, , e12, e13, e14] = M.elements; let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, z0 = 1e9, z1 = -1e9;
      for (let i = 0; i < nv * 3; i += 3) {
        const x = p[i], y = p[i + 1], z = p[i + 2], a = P[i] = (e0 * x + e4 * y + e8 * z + e12 - X) / c, b = P[i + 1] = (e1 * x + e5 * y + e9 * z + e13 - Y) / c, d = P[i + 2] = (e2 * x + e6 * y + e10 * z + e14 - Z) / c;
        if (a < x0) x0 = a; if (a > x1) x1 = a; if (b < y0) y0 = b; if (b > y1) y1 = b; if (d < z0) z0 = d; if (d > z1) z1 = d; if (a >= 0 && b >= 0 && d >= 0 && a < A && b < B && d < C) full[(a | 0) + A * (b | 0) + AB * (d | 0)] = 1;
      }
      if (x1 < 0 || y1 < 0 || z1 < 0 || x0 >= A || y0 >= B || z0 >= C) return;
      for (let i = 0; i < n; i += 3) { // corners are in already: only faces larger than a cell need more
        let a = (ix ? ix[i] : i) * 3, b = (ix ? ix[i + 1] : i + 1) * 3, d = (ix ? ix[i + 2] : i + 2) * 3, ax = P[a], ay = P[a + 1], az = P[a + 2], bx = P[b], by = P[b + 1], bz = P[b + 2], dx = P[d], dy = P[d + 1], dz = P[d + 2];
        let ab = (ax - bx) * (ax - bx) + (ay - by) * (ay - by) + (az - bz) * (az - bz), bd = (bx - dx) * (bx - dx) + (by - dy) * (by - dy) + (bz - dz) * (bz - dz), da = (dx - ax) * (dx - ax) + (dy - ay) * (dy - ay) + (dz - az) * (dz - az); if (ab <= s2 && bd <= s2 && da <= s2) continue;
        let q; while (ab < bd || ab < da) { q = ax; ax = bx; bx = dx; dx = q; q = ay; ay = by; by = dy; dy = q; q = az; az = bz; bz = dz; dz = q; q = ab; ab = bd; bd = da; da = q; }
        if (bd < da) { q = ax; ax = bx; bx = q; q = ay; ay = by; by = q; q = az; az = bz; bz = q; da = bd; } // along the longest edge, and across it as far as the face reaches
        const m = Math.ceil(Math.sqrt(ab) / st), w = Math.sqrt(da) / st, ux = bx - ax, uy = by - ay, uz = bz - az, vx = dx - ax, vy = dy - ay, vz = dz - az;
        for (let u = 0; u <= m; u++) { const f = u / m, n2 = Math.ceil(w * (1 - f)), sx = ax + ux * f, sy = ay + uy * f, sz = az + uz * f, k = n2 ? (1 - f) / n2 : 0; for (let v = 0; v <= n2; v++) { const h = v * k, x = sx + vx * h, y = sy + vy * h, z = sz + vz * h; if (x >= 0 && y >= 0 && z >= 0 && x < A && y < B && z < C) full[(x | 0) + A * (y | 0) + AB * (z | 0)] = 1; } }
      }
    });
    this.d = null; return this;
  }
  // A pipe that is not built yet.
  tube(way, r) { const N = Math.ceil(way.length / (this.c * 0.6)), q = V(), m = Math.ceil(r / this.c); for (let i = 0; i <= N; i++) { const p = way.at(i / N); for (let x = -m; x <= m; x++) for (let y = -m; y <= m; y++) for (let z = -m; z <= m; z++) if (Math.hypot(x, y, z) * this.c <= r) this.fill(q.set(p.x + x * this.c, p.y + y * this.c, p.z + z * this.c)); } this.d = null; }
  block(lo, hi) { const a = this.cellOf(lo), b = this.cellOf(hi); for (let k = Math.max(0, a[2]); k <= Math.min(this.n[2] - 1, b[2]); k++) for (let j = Math.max(0, a[1]); j <= Math.min(this.n[1] - 1, b[1]); j++) for (let i = Math.max(0, a[0]); i <= Math.min(this.n[0] - 1, b[0]); i++) this.full[this.id(i, j, k)] = 1; this.d = null; }
  cellOf(p) { return [Math.floor((p.x - this.lo.x) / this.c), Math.floor((p.y - this.lo.y) / this.c), Math.floor((p.z - this.lo.z) / this.c)]; }
  fill(p) { const [i, j, k] = this.cellOf(p); if (i >= 0 && j >= 0 && k >= 0 && i < this.n[0] && j < this.n[1] && k < this.n[2]) this.full[this.id(i, j, k)] = 1; }
  // Distance to the next full cell, by three passes of parabolas.
  measure() {
    const [A, B, C] = this.n, N = this.full.length, full = this.full, far = 1e6, f = new Float32Array(N), m = Math.max(A, B, C), v = new Int32Array(m), z = new Float64Array(m + 1), t = new Float64Array(m);
    // Along the first direction it is enough to count from the last full cell, there and back.
    for (let o = 0; o < N; o += A) { let d = far; for (let i = 0; i < A; i++) { d = full[o + i] ? 0 : d + 1; f[o + i] = d >= far ? far : d * d; } d = far; for (let i = A - 1; i >= 0; i--) { d = full[o + i] ? 0 : d + 1; if (d < far && d * d < f[o + i]) f[o + i] = d * d; } }
    // Then parabolas. A cell with nothing in reach has none.
    const run = (start, step, n) => {
      let k = -1; for (let q = 0, o = start; q < n; q++, o += step) { const h = f[o]; if (h >= far) continue; t[q] = h; const g = h + q * q; if (k < 0) { k = 0; v[0] = q; z[0] = -1e9; continue; } let s; for (;;) { const p = v[k]; s = (g - t[p] - p * p) / (2 * (q - p)); if (s > z[k] || --k < 0) break; } if (k < 0) { k = 0; v[0] = q; z[0] = -1e9; } else { k++; v[k] = q; z[k] = s; } }
      if (k < 0) return; z[k + 1] = 1e9; k = 0; let p = v[0], h = t[p]; for (let q = 0, o = start; q < n; q++, o += step) { while (z[k + 1] < q) { p = v[++k]; h = t[p]; } f[o] = (q - p) * (q - p) + h; }
    };
    const AB = A * B; for (let k = 0; k < C; k++) for (let i = 0; i < A; i++) run(i + k * AB, A, B); for (let i = 0; i < AB; i++) run(i, AB, C);
    for (let i = 0; i < N; i++) f[i] = Math.sqrt(f[i]) * this.c; this.d = f; return this;
  }
  // Metres from here to the next part.
  free(p) { if (!this.d) this.measure(); const x = clamp((p.x - this.lo.x) / this.c - 0.5, 0, this.n[0] - 1.001), y = clamp((p.y - this.lo.y) / this.c - 0.5, 0, this.n[1] - 1.001), z = clamp((p.z - this.lo.z) / this.c - 0.5, 0, this.n[2] - 1.001), i = x | 0, j = y | 0, k = z | 0, u = x - i, v = y - j, w = z - k, d = this.d, o = this.id(i, j, k), Y = this.n[0], Z = Y * this.n[1]; return ((d[o] * (1 - u) + d[o + 1] * u) * (1 - v) + (d[o + Y] * (1 - u) + d[o + Y + 1] * u) * v) * (1 - w) + ((d[o + Z] * (1 - u) + d[o + Z + 1] * u) * (1 - v) + (d[o + Z + Y] * (1 - u) + d[o + Z + Y + 1] * u) * v) * w - this.c * 0.5; }
  clear(way, r, from = 0, to = 1) { let low = 1e9; const n = Math.ceil(way.length / 0.01); for (let i = 0; i <= n; i++) { const t = i / n; if (t >= from && t <= to) low = Math.min(low, this.free(way.at(t)) - r); } return low; }
  // The shortest way for a pipe of this radius from a to b, leaving along da and arriving along db. gap: air around it.
  way(a, da, b, db, r, { gap = 0.008, lead = 0, bend = r * 1.8 } = {}) {
    if (!this.d) this.measure(); const need = r + gap, L = lead || r * 1.2, A = a.clone().addScaledVector(da, L), B = b.clone().addScaledVector(db, -L), [nx, ny, nz] = this.n, N = this.d.length, best = new Float32Array(N).fill(1e9), from = new Int32Array(N).fill(-1), shut = new Uint8Array(N), heap = [], hs = [];
    const push = (id, f) => { let i = heap.length; heap.push(id); hs.push(f); while (i) { const p = (i - 1) >> 1; if (hs[p] <= f) break; heap[i] = heap[p]; hs[i] = hs[p]; i = p; } heap[i] = id; hs[i] = f; }, pop = () => { const top = heap[0], id = heap.pop(), f = hs.pop(); if (heap.length) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= heap.length) break; if (c + 1 < heap.length && hs[c + 1] < hs[c]) c++; if (hs[c] >= f) break; heap[i] = heap[c]; hs[i] = hs[c]; i = c; } heap[i] = id; hs[i] = f; } return top; };
    const cl = (p) => this.cellOf(p).map((v, i) => clamp(v, 0, this.n[i] - 1)), [ai, aj, ak] = cl(A), [bi, bj, bk] = cl(B), start = this.id(ai, aj, ak), goal = this.id(bi, bj, bk), H = (i, j, k) => 1.15 * Math.sqrt((i - bi) ** 2 + (j - bj) ** 2 + (k - bk) ** 2), D = this.d, C = this.c, step = [0, 1, Math.SQRT2, Math.sqrt(3)]; best[start] = 0; push(start, H(ai, aj, ak)); let found = false;
    while (heap.length) { const o = pop(); if (o === goal) { found = true; break; } if (shut[o]) continue; shut[o] = 1; const k = (o / (nx * ny)) | 0, j = ((o - k * nx * ny) / nx) | 0, i = o - nx * (j + ny * k); for (let z = -1; z <= 1; z++) for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) { if (!x && !y && !z) continue; const u = i + x, v = j + y, w = k + z; if (u < 0 || v < 0 || w < 0 || u >= nx || v >= ny || w >= nz) continue; const q = u + nx * (v + ny * w); if (shut[q]) continue; const lack = need - D[q] + C * 0.5, c = best[o] + step[x * x + y * y + z * z] * (1 + (lack > 0 ? 6 + 30 * lack / C : lack > -0.05 ? 0.25 + 5 * lack : 0)); if (c < best[q]) { best[q] = c; from[q] = o; push(q, c + H(u, v, w)); } } }
    const raw = [B.clone()]; if (found) for (let o = from[goal]; o > -1 && o !== start; o = from[o]) { const k = (o / (nx * ny)) | 0, j = ((o - k * nx * ny) / nx) | 0; raw.push(V(this.lo.x + (o - nx * (j + ny * k) + 0.5) * this.c, this.lo.y + (j + 0.5) * this.c, this.lo.z + (k + 0.5) * this.c)); } raw.push(A.clone()); raw.reverse();
    // Straight wherever one can go straight.
    const sees = (p, q) => { const l = p.distanceTo(q), n = Math.ceil(l / (this.c * 0.6)); for (let i = 1; i < n; i++) if (this.free(V().lerpVectors(p, q, i / n)) < need - 0.002) return false; return true; }, short = [raw[0]]; for (let i = 0; i < raw.length - 1;) { let j = raw.length - 1; while (j > i + 1 && !sees(raw[i], raw[j])) j--; short.push(raw[j]); i = j; }
    return bent([a.clone(), ...short, b.clone()], Math.max(bend, r * 1.35));
  }
}
