// An engine takes a second to build on a computer and three on a phone, and all that time the window would stand still. So a worker builds it, and only the finished
// shapes come over. Paints stay here: they go by name.
import * as THREE from 'three';
import { buildEngine, turner } from './engine3d.js';
import { buildStand } from './stand3d.js';
import { pack, wire } from './pack3d.js';

// What the builders want to know about a paint.
export const named = (mats, paint) => { const of = (l) => Object.fromEntries(Object.entries(l).map(([k, m]) => [k, [!!m.normalMap, !!m.vertexColors, !!m.isMeshBasicMaterial]])); return { M: of(mats.M), shell: of(mats.shell), stand: [!!paint.normalMap, !!paint.vertexColors, false] }; };

// ---------------------------------------------------------------- in the worker
export function build({ spec, detail, paints, high }) {
  const name = new Map(), fake = (key, [bumps, tinted, basic]) => { const m = basic ? new THREE.MeshBasicMaterial() : new THREE.MeshStandardMaterial(); if (bumps) m.normalMap = new THREE.Texture(); m.vertexColors = tinted; name.set(m, key); return m; }, of = (l, kind) => Object.fromEntries(Object.entries(l).map(([k, x]) => [k, fake(kind + k, x)]));
  const mats = { M: of(paints.M, 'M '), shell: of(paints.shell, 'shell ') }, paint = fake('stand', paints.stand), full = buildEngine(spec, mats, null, detail), stand = buildStand(full, mats, paint, high, detail), e = pack(full);
  const send = new Set(), geos = [], known = new Map(), array = (a) => { send.add(a.buffer); return a; };
  const geo = (q) => { if (known.has(q)) return known.get(q); q.computeBoundingSphere(); q.computeBoundingBox(); const s = q.boundingSphere, b = q.boundingBox, id = geos.push({ a: Object.fromEntries(Object.entries(q.attributes).map(([k, a]) => [k, [array(a.array), a.itemSize]])), i: q.index && array(q.index.array), s: [...s.center.toArray(), s.radius], b: [...b.min.toArray(), ...b.max.toArray()] }) - 1; known.set(q, id); return id; };
  const look = (m) => name.get(m) || (m.blending === THREE.AdditiveBlending ? 'flame' : null), list = [], at = new Map();
  const put = (o, up) => {
    if (at.has(o)) return; if (up === -2) { at.set(o, list.push({ up, p: o.position.toArray(), q: o.quaternion.toArray(), s: o.scale.toArray(), v: true, u: {} }) - 1); return; } // only a place
    const { part, solid, bolts, shapes, paint: p } = o.userData, x = { up, p: o.position.toArray(), q: o.quaternion.toArray(), s: o.scale.toArray(), c: o.castShadow, r: o.receiveShadow, v: o.visible, u: { part, solid, bolts } }; at.set(o, list.push(x) - 1);
    if (o.isMesh) { x.g = geo(o.geometry); x.m = look(o.material); if (!x.m) throw new Error('A paint without a name'); if (o.isInstancedMesh) { x.n = o.count; x.I = array(o.instanceMatrix.array); } } else if (shapes) { x.m = look(p); x.shapes = shapes.map((h) => [geo(h.geo), h.on]); }
    for (const c of o.children) put(c, at.get(o));
  };
  put(e.group, -1); put(stand, -1); const { loose, ...turns } = e.turns; for (const o of loose) put(o, -2);
  // Everything else is numbers, places and things from the list.
  const plain = (x) => (x instanceof THREE.Object3D ? { $o: at.has(x) ? at.get(x) : (put(x, -2), at.get(x)) } : x?.isVector3 ? { $v: [x.x, x.y, x.z] } : Array.isArray(x) ? x.map(plain) : ArrayBuffer.isView(x) ? x : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v !== 'function').map(([k, v]) => [k, plain(v)])) : x);
  const { group, parts, update, turns: t_, nodes, ...facts } = e; void group; void parts; void update; void t_;
  const value = { facts: plain(facts), turns: plain(turns), nodes: plain(nodes), stand: at.get(stand), list, geos }; return { value, send: [...send] };
}

// ---------------------------------------------------------------- in the window
export function unpack({ facts, turns, nodes, stand, list, geos }, mats, paint) {
  const shape = geos.map((q) => { const g = new THREE.BufferGeometry(); for (const [k, [a, n]] of Object.entries(q.a)) g.setAttribute(k, new THREE.BufferAttribute(a, n)); if (q.i) g.setIndex(new THREE.BufferAttribute(q.i, 1)); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(...q.s), q.s[3]); g.boundingBox = new THREE.Box3(new THREE.Vector3(...q.b), new THREE.Vector3(...q.b.slice(3))); return g; });
  const look = (k) => (k === 'stand' ? paint : k === 'flame' ? new THREE.MeshBasicMaterial({ color: 0xff7a22, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }) : k.startsWith('M ') ? mats.M[k.slice(2)] : mats.shell[k.slice(6)]);
  const all = list.map((x) => { let o; if (x.I) { o = new THREE.InstancedMesh(shape[x.g], look(x.m), 0); o.instanceMatrix = new THREE.InstancedBufferAttribute(x.I, 16); o.count = x.n; } else if (x.g !== undefined) o = new THREE.Mesh(shape[x.g], look(x.m)); else o = new THREE.Group(); o.position.fromArray(x.p); o.quaternion.fromArray(x.q); o.scale.fromArray(x.s); o.castShadow = x.c; o.receiveShadow = x.r; o.visible = x.v; for (const [k, v] of Object.entries(x.u)) if (v !== undefined) o.userData[k] = v; if (x.shapes) { o.userData.shapes = x.shapes.map(([g, on]) => ({ geo: shape[g], on })); o.userData.paint = look(x.m); } return o; });
  list.forEach((x, i) => { if (x.up >= 0) all[x.up].add(all[i]); });
  const back = (x) => (x?.$v ? new THREE.Vector3(...x.$v) : x && x.$o !== undefined ? all[x.$o] : Array.isArray(x) ? x.map(back) : x && typeof x === 'object' && !ArrayBuffer.isView(x) ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, back(v)])) : x);
  const q = back(turns); return { e: wire({ ...back(facts), group: all[0], parts: {}, nodes: back(nodes), turns: q, update: turner(q) }), stand: all[stand] };
}
