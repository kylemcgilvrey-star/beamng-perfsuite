// Puts the engine into a car and leads its exhaust under it. The car is in its own directions: x to its left, y up, z to its front.
import * as THREE from 'three';
import { plan } from '../core/route.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), RAD = Math.PI / 180, UP = V(0, 1, 0), clamp = THREE.MathUtils.clamp;

// A pipe's way with even steps, so that one can ask where it is after so many metres.
class Way {
  constructor(points) {
    const p = points.filter((q, i) => !i || q.distanceTo(points[i - 1]) > 0.02), c = new THREE.CatmullRomCurve3(p.length > 1 ? p : [p[0], p[0].clone().add(V(0, 0, -0.1))], false, 'centripetal'); c.arcLengthDivisions = 400; this.length = c.getLength();
    const n = this.n = Math.max(8, Math.ceil(this.length / 0.03)); this.p = c.getSpacedPoints(n); this.t = this.p.map((q, i) => this.p[Math.min(n, i + 1)].clone().sub(this.p[Math.max(0, i - 1)]).normalize());
  }
  at(s) { const f = clamp(s / this.length, 0, 1) * this.n, i = Math.min(this.n - 1, Math.floor(f)), k = f - i, t = this.t[i].clone().lerp(this.t[i + 1], k).normalize(), p = this.p[i].clone().lerp(this.p[i + 1], k); if (s < 0) p.addScaledVector(t, s); if (s > this.length) p.addScaledVector(t, s - this.length); return { p, t }; }
}
// Straight down has no side: then the last known one is as good as any.
const across = (t) => { const x = V(0, 0, 0).crossVectors(t, UP); return x.lengthSq() < 0.02 ? V(1, 0, 0) : x.normalize(); };

export class Fit {
  constructor(car, s) { this.car = car; this.c = s.car; this.exit = s.exhaust.exit; this.ways = null; }
  // rear: how far back the engine reaches from its middle, low and high: how far down and up from its crank.
  seat(rear, low, high) {
    const { bay, ground } = this.car, c = this.c, turn = bay.turn * RAD, b = bay.box, o = V(...bay.at);
    if (b) { const k = bay.turn % 360, p = V(o.x, b.min[1], o.z); if (k === 90) p.x = b.min[0]; else if (k === 270) p.x = b.max[0]; else p.z = k === 180 ? b.max[2] : b.min[2]; o.copy(p).sub(V(0, low, rear).applyAxisAngle(UP, turn)); o.y = Math.min(o.y, b.max[1] - high); } // many cars leave out the sump: then what counts is that it fits under the bonnet like the car's own
    o.y = Math.max(o.y, ground + 0.12 - low); o.add(V(c.x, c.y, c.z).multiplyScalar(1e-3));
    this.q = new THREE.Quaternion().setFromAxisAngle(UP, turn + c.turn * RAD).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-c.tilt * RAD, 0, c.lean * RAD))); this.o = o;
    this.m = new THREE.Matrix4().compose(o, this.q, V(1, 1, 1)); this.inv = this.m.clone().invert(); this.under = ground - o.y; return this;
  }
  // ends: where the headers end, in the engine's directions. gap: half the distance of two pipes side by side. one: both banks run into one pipe.
  lead(ends, gap, one) {
    const car = this.car, two = ends.length === 2, all = ends.map((e) => ({ p: e.p.clone().applyMatrix4(this.m), d: e.d.clone().applyQuaternion(this.q) })), lanes = plan(car, this.exit, two && !one ? 2 : 1, gap).map((l) => l.map((p) => V(...p)));
    const shift = (l, by) => l.map((p, i) => p.clone().addScaledVector(across(l[Math.min(l.length - 1, i + 1)].clone().sub(l[Math.max(0, i - 1)]).normalize()), by)), main = lanes[0], list = two ? (one ? [shift(main, gap), shift(main, -gap)] : lanes) : [main];
    // The bank on the left takes the left pipe. With the engine across the car that is the one nearer to it.
    const swap = two && all[0].p.x - all[1].p.x < -0.04; this.flip = swap; const low = this.car.ground + 0.13, back = Math.min(...[-0.3, 0.3].map((z) => V(0, 0, z).applyMatrix4(this.m).z)) - 0.05, crosswise = Math.abs(V(0, 0, 1).applyQuaternion(this.q).x) > 0.5;
    this.ways = all.map((e, i) => {
      const l = list[two && swap ? 1 - i : i], path = [e.p, e.p.clone().addScaledVector(e.d, 0.09)]; let from = path[1];
      // Out of the front of an engine that lies across: down, and below it to the back.
      if (crosswise && e.p.z > this.o.z + 0.08) { const y = Math.max(low, Math.min(e.p.y - 0.1, this.o.y - 0.3)); path.push(V(e.p.x, y, e.p.z - 0.12), V(l[0].x * 0.5 + e.p.x * 0.5, y, back)); from = path.at(-1); }
      const rest = l.filter((p) => p.z < from.z - Math.max(0.22, 0.75 * Math.hypot(p.x - from.x, p.y - from.y))); if (!rest.length) { const t = l.at(-1).clone(); t.z = Math.min(t.z, from.z - 0.35); rest.push(t.clone().add(V(0, 0, 0.12)), t); } path.push(...rest); return new Way(path);
    });
    this.bends = Math.min(14, Math.round(this.ways.reduce((a, w) => { let turn = 0; for (let i = 3; i <= w.n; i += 3) turn += w.t[i].angleTo(w.t[i - 3]); return a + turn; }, 0) / this.ways.length / (Math.PI / 2)));
    this.length = this.ways.reduce((a, w) => a + w.length, 0) / this.ways.length; const tips = this.car.route.tips; // one pipe that comes out on both sides
    this.twin = lanes.length === 1 && (this.exit === 'both' || (this.exit === 'car' && tips.length > 1)) ? (() => { const e = main.at(-1), t = this.exit === 'car' && tips.length > 1 ? V(...tips.reduce((a, b) => (Math.abs(b.p[0] - e.x) > Math.abs(a.p[0] - e.x) ? b : a)).p) : V(-e.x, e.y, e.z); return t.applyMatrix4(this.inv); })() : null; return this;
  }
  // The pipes' ways for core/design.js, in plain numbers and in the car's directions.
  get plain() { return this.ways?.map((w) => ({ length: w.length, at: (s) => { const f = w.at(s); return { p: f.p.toArray(), t: f.t.toArray() }; } })); }
  local(f) { const t = f.t.clone().applyQuaternion(this.q.clone().invert()), side = across(f.t).applyQuaternion(this.q.clone().invert()); return { p: f.p.clone().applyMatrix4(this.inv), t, x: side, y: V(0, 0, 0).crossVectors(side, t).normalize() }; }
  // x: beside the middle, as if all pipes ran straight back side by side. part: 0 at the header, 1 at the tip.
  at(x, part, gap) {
    const w = this.ways, f = w.map((q) => this.local(q.at(part * q.length))); if (w.length === 1) { f[0].p.addScaledVector(f[0].x, x); return f[0]; }
    if (Math.abs(x) >= gap - 1e-6) { const i = x > 0 ? 0 : 1; f[i].p.addScaledVector(f[i].x, x - (i ? -gap : gap)); return f[i]; } const k = (x / gap + 1) / 2, [a, b] = f; return { p: b.p.lerp(a.p, k), t: b.t.lerp(a.t, k).normalize(), x: b.x.lerp(a.x, k).normalize(), y: b.y.lerp(a.y, k).normalize() };
  }
}

// How much room there is: between the engine and the skin of the bonnet, and below everything. Metres, less than zero sticks out.
export function room(car, engine, matrix) {
  const step = 0.04, key = (x, z) => Math.round(x / step) + ',' + Math.round(z / step), lid = new Map(), v = V(0, 0, 0); let over = Infinity, under = Infinity, front = Infinity;
  for (const m of car.meshes) if (m.kind === 'lid') for (let i = 0; i < m.pos.length; i += 9) { const p = m.pos, n = Math.min(24, Math.ceil(Math.max(Math.hypot(p[i] - p[i + 3], p[i + 2] - p[i + 5]), Math.hypot(p[i] - p[i + 6], p[i + 2] - p[i + 8])) / step) + 1); for (let a = 0; a <= n; a++) for (let b = 0; a + b <= n; b++) { const c = n - a - b, at = (k) => (p[i + k] * a + p[i + 3 + k] * b + p[i + 6 + k] * c) / n, id = key(at(0), at(2)), y = at(1); if (!(lid.get(id) >= y)) lid.set(id, y); } }
  const M = new THREE.Matrix4(); engine.updateMatrixWorld(true); const base = new THREE.Matrix4().copy(engine.matrixWorld).invert();
  engine.traverse((o) => { const p = o.isMesh && !o.isInstancedMesh && o.visible && o.geometry.attributes.position; if (!p) return; M.multiplyMatrices(matrix, base).multiply(o.matrixWorld); const pipes = o.userData.part === 'exhaust'; for (let i = 0; i < p.count; i += 2) { v.fromBufferAttribute(p, i).applyMatrix4(M); under = Math.min(under, v.y - car.ground); if (pipes) continue; const y = lid.get(key(v.x, v.z)); if (y !== undefined) over = Math.min(over, y - 0.02 - v.y); front = Math.min(front, car.box.max[2] - v.z); } });
  return { over: over === Infinity ? null : over, under, front };
}
