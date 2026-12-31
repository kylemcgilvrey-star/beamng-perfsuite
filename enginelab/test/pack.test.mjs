// Joined for the picture and built by a worker, an engine still has to be the same engine: every triangle, at the same place, at any angle of the crank.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PRESETS } from '../src/core/spec.js';
import { buildEngine } from '../src/ui/engine3d.js';
import { buildStand } from '../src/ui/stand3d.js';
import { build, unpack, named } from '../src/ui/ship3d.js';
import { paints } from './lib/clash.mjs';

// All paints by name, as the builders ask for them.
const asked = { M: {}, shell: {} }, real = paints(), ask = (k) => new Proxy({}, { get: (_, n) => (asked[k][n] ||= real[k][n]) }), mats = { M: ask('M'), shell: ask('shell') }, stand = real.M.standPaint;
// Triangles, and where the corners of each part are on average and at most.
function measure(group) {
  const out = {}, v = new THREE.Vector3(), I = new THREE.Matrix4(); group.updateMatrixWorld(true);
  const take = (part, g, M, a = 0, n = g.index ? g.index.count : g.attributes.position.count, base = 0) => { const o = out[part] ||= { n: 0, sum: new THREE.Vector3(), box: new THREE.Box3() }, p = g.attributes.position; o.n += n / 3; for (let i = a; i < a + n; i++) { v.fromBufferAttribute(p, (g.index ? g.index.getX(i) : i) + base).applyMatrix4(M); o.sum.add(v); o.box.expandByPoint(v); } };
  group.traverse((o) => {
    if (!o.isMesh || o.material.blending === THREE.AdditiveBlending) return; const part = o.userData.part;
    if (o.isBatchedMesh) { for (const [id] of o.userData.on) { o.getMatrixAt(id, I); const r = o.getGeometryRangeAt(o.getGeometryIdAt(id)); take(part, o.geometry, I.premultiply(o.matrixWorld), r.indexStart, r.indexCount); } } else if (o.isInstancedMesh) { for (let i = 0; i < o.count; i++) { o.getMatrixAt(i, I); take(part, o.geometry, I.premultiply(o.matrixWorld)); } } else take(part, o.geometry, o.matrixWorld);
  });
  return out;
}
for (const name of ['Coyote', 'Rally', 'Motocross']) test(`${name}: the same engine after joining and sending`, () => {
  const spec = PRESETS.find((p) => p.name.includes(name)), a = buildEngine(spec, mats, null, 0.4), own = buildStand(a, mats, stand, 0.86, 0.4), { value, send } = build({ spec, detail: 0.4, high: 0.86, paints: named(asked, stand) }), sent = structuredClone(value, { transfer: send }), { e: b, stand: under } = unpack(sent, asked, stand);
  for (const deg of [0, 130, 505]) {
    const t = { throttle: 0.6, rpm: 3000, shaft: 0, cyl: [] }; a.update(deg, t); b.update(deg, t); const x = measure(a.group), y = measure(b.group); assert.deepEqual(Object.keys(y).sort(), Object.keys(x).sort());
    for (const k in x) { assert.equal(y[k].n, x[k].n, `${k}: triangles`); const far = x[k].sum.distanceTo(y[k].sum) / x[k].n / 3; assert.ok(far < 1e-5, `${k} is ${far} m away at ${deg} degrees`); assert.ok(x[k].box.min.distanceTo(y[k].box.min) + x[k].box.max.distanceTo(y[k].box.max) < 1e-4, `${k} is not where it was at ${deg} degrees`); }
  }
  const count = (g) => { let n = 0; g.traverse((o) => { if (o.isMesh) n++; }); return n; }; assert.ok(count(b.group) < 150 && count(b.group) < count(a.group) * (name === 'Coyote' ? 0.4 : 1), `${count(b.group)} things to draw, ${count(a.group)} before`);
  assert.equal(count(under), count(own)); assert.deepEqual(b.tips.map((q) => q.p.toArray()), a.tips.map((q) => q.p.toArray())); assert.ok(b.cut.n.isVector3 && b.places.boost.isVector3);
});
