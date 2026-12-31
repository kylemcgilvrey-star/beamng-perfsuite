// Fewer things to draw. An engine is built of a thousand parts, and each one drawn by itself costs the processor as much as a big one. After building, everything
// that stands still and is of one material becomes one mesh, and so does everything that moves and is of one material: there each piece keeps a place of its own.
import * as THREE from 'three';
import { merge } from './kit3d.js';

const still = (a, b) => { for (let i = 0; i < 16; i++) if (Math.abs(a[i] - b[i]) > 1e-7) return false; return true; };
const flame = (m) => m.transparent && m.blending === THREE.AdditiveBlending;
// The shape of a mesh, as seen from another place. Bolts that are drawn in one go become shapes of their own.
function shapeOf(o, M) {
  const one = (m) => { const e = (o.isInstancedMesh ? o.geometry.clone() : o.geometry); return e.applyMatrix4(m); }; if (!o.isInstancedMesh) return [one(M)];
  const I = new THREE.Matrix4(); return Array.from({ length: o.count }, (_, i) => { o.getMatrixAt(i, I); return one(I.premultiply(M)); });
}

// e: what buildEngine gives. skip: parts to leave as they are. What moves together is only written down here (e.places_, userData.shapes): wire() makes the meshes,
// in the window, also when the engine was built by a worker.
export function pack(e, skip = () => false) {
  const g = e.group, all = []; g.traverse((o) => { if (o !== g) all.push(o); });
  // What moves shows itself: turn the engine and look what isn't where it was.
  const shot = () => all.map((o) => { o.updateMatrix(); return o.matrix.elements.slice(); }), hot = Array.from({ length: 16 }, () => [5e6, 2500, 0.5, 0]), moves = new Set(); e.update(0, null); const base = shot();
  for (const [deg, t] of [[97, { throttle: 0.7, rpm: 3000, shaft: 3e4, cyl: hot }], [205, { throttle: 0.3, rpm: 9000, shaft: 9e4, cyl: hot }], [431, { throttle: 1, rpm: 14000, shaft: 5e4, cyl: hot }], [618, { throttle: 0.1, rpm: 6000, shaft: 7e4, cyl: hot }]]) { e.update(deg, t); shot().forEach((m, i) => { if (!still(m, base[i])) moves.add(all[i]); }); }
  e.update(0, null); for (const o of all) o.updateMatrix();
  // From here on, places are given as seen from the engine itself, or from the nearest thing above that moves.
  const seen = (o) => { const M = o.matrix.clone(); let p = o.parent, by = null; if (moves.has(o)) { by = o; M.identity(); } else for (; p && p !== g; p = p.parent) { if (moves.has(p)) { by = p; break; } M.premultiply(p.matrix); } return { by, M }; };
  const bins = new Map(), put = (key, x) => { const l = bins.get(key); if (l) l.push(x); else bins.set(key, [x]); }, box = new THREE.Box3();
  for (const o of all) {
    if (!o.isMesh || skip(o) || flame(o.material) || o.children.length) continue; const { by, M } = seen(o); if (M.determinant() <= 0) continue; const part = o.userData.part;
    let side = 0; if (!by && ['header', 'exhaust', 'boost'].includes(part)) { const q = o.isInstancedMesh ? o : o.geometry; q.computeBoundingBox(); const c = box.copy(q.boundingBox).applyMatrix4(M).getCenter(new THREE.Vector3()); side = Math.sign(Math.round(c.x * 1e3)) + (c.dot(e.cut.n) < 0.02 ? ' in front' : ''); } // what is in front of the cut is hidden when the engine is cut open
    put([by ? 'moving' : 'still', !by && o.isInstancedMesh ? o.geometry.uuid : '', part, o.material.uuid, side, o.castShadow, o.receiveShadow, !!o.geometry.attributes.color].join(), { o, by, M });
  }
  const above = new Map(all.map((o) => [o, o.parent])), made = [], like = (m, o) => { m.castShadow = o.castShadow; m.receiveShadow = o.receiveShadow; m.userData.part = o.userData.part; m.userData.solid = o.userData.solid; if (o.userData.bolts) m.userData.bolts = true; made.push(m); return m; }, out = (list) => { for (const { o } of list) { o.parent.remove(o); if (o.isInstancedMesh) o.dispose(); } };
  for (const [key, list] of bins) {
    const [{ o: a }] = list; if (list.length < 2) continue;
    if (key.startsWith('still')) {
      if (a.isInstancedMesh) { const n = list.reduce((k, x) => k + x.o.count, 0), m = like(new THREE.InstancedMesh(a.geometry, a.material, n), a), I = new THREE.Matrix4(); let i = 0; for (const { o, M } of list) for (let k = 0; k < o.count; k++) { o.getMatrixAt(k, I); m.setMatrixAt(i++, I.premultiply(M)); } g.add(m); out(list); continue; }
      const from = list.map(({ o, M }) => shapeOf(o, M)[0]); g.add(like(new THREE.Mesh(merge(from), a.material), a)); out(list); for (const s of from) s.dispose(); continue;
    }
    // Everything on one moving thing is one shape.
    const on = new Map(); for (const x of list) { const l = on.get(x.by); if (l) l.push(x); else on.set(x.by, [x]); }
    const few = on.size < 3; if (few) { for (const [by, l] of on) { if (l.length < 2 || l.some((x) => x.o === by)) continue; const from = l.flatMap((x) => shapeOf(x.o, x.M)); by.add(like(new THREE.Mesh(merge(from), a.material), a)); out(l); for (const s of from) s.dispose(); } continue; }
    const shapes = [...on].map(([by, l]) => { const from = l.flatMap((x) => shapeOf(x.o, x.M)), geo = merge(from); for (const s of from) s.dispose(); return { by, geo }; });
    const m = like(new THREE.Object3D(), a); m.userData.shapes = shapes; m.userData.paint = a.material; g.add(m); out(list);
  }
  // Groups with nothing in them any more go too, unless something is on them.
  const batches = made.filter((m) => m.userData.shapes), needed = new Set(batches); for (const m of batches) for (const { by } of m.userData.shapes) for (let o = by; o !== g; o = above.get(o)) needed.add(o); g.traverse((o) => { if (o.isMesh) for (let p = o; p && p !== g; p = p.parent) needed.add(p); });
  for (const o of all) if (!needed.has(o) && o.parent && !moves.has(o)) o.parent.remove(o);
  // Where each piece is. A thing that is no longer drawn itself still moves, as a place. up: the place it moves with, M: how it stands in that.
  const nodes = []; const add = (o) => { const had = nodes.findIndex((n) => n.o === o); if (had >= 0) return had; let up = above.get(o); const M = new THREE.Matrix4(); while (up !== g && !moves.has(up)) { M.premultiply(up.matrix); up = above.get(up); } const at = up === g ? -1 : add(up); return nodes.push({ o, up: at, M: M.elements.slice() }) - 1; };
  for (const m of batches) m.userData.shapes = m.userData.shapes.map(({ by, geo }) => ({ geo, on: add(by) })); e.nodes = nodes; e.turns.loose = [...moves]; // moves: all of them travel, on the picture or not
  return e;
}

export function wire(e) {
  const g = e.group, nodes = e.nodes.map((n) => ({ ...n, M: new THREE.Matrix4().fromArray(n.M), at: new THREE.Matrix4() })), batches = [];
  for (const h of g.children.filter((o) => o.userData.shapes)) {
    const { shapes, paint, ...more } = h.userData, m = new THREE.BatchedMesh(shapes.length, shapes.reduce((k, x) => k + x.geo.attributes.position.count, 0), shapes.reduce((k, x) => k + x.geo.index.count, 0), paint); m.perObjectFrustumCulled = m.sortObjects = m.frustumCulled = false; m.castShadow = h.castShadow; m.receiveShadow = h.receiveShadow;
    const on = shapes.map(({ geo, on: k }) => { const id = m.addInstance(m.addGeometry(geo)); geo.dispose(); return [id, nodes[k]]; }); m.userData = { ...more, on }; g.remove(h); g.add(m); batches.push(m);
  }
  for (const k of Object.keys(e.parts)) delete e.parts[k]; g.traverse((o) => { if (o.isMesh && o.userData.part) (e.parts[o.userData.part] ||= []).push(o); });
  const turn = e.update; e.update = (deg, t) => {
    turn(deg, t); const shown = batches.filter((m) => m.visible); if (!shown.length) return;
    for (const n of nodes) { n.o.updateMatrix(); n.at.multiplyMatrices(n.M, n.o.matrix); if (n.up >= 0) n.at.premultiply(nodes[n.up].at); } for (const m of shown) { for (const [id, n] of m.userData.on) m.setMatrixAt(id, n.at); m.boundingBox = m.boundingSphere = null; }
  };
  e.update(0, null); return e;
}
