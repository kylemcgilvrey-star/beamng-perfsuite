// The way of an exhaust under a car, taken from the pipes the car comes with: they already go around its axles, its tank and its gearbox.
// All in the app's directions: x to the left of the car, y up, z to the front. Metres.
const clampTo = (v, a, b) => Math.max(a, Math.min(b, v)), SLICE = 0.05;

// Points along every edge, so that long straight pipes are seen as well.
function points(list) {
  const out = []; for (const p of list) for (let i = 0; i + 8 < p.length; i += 9) for (let k = 0; k < 3; k++) { const a = i + k * 3, b = i + ((k + 1) % 3) * 3, d = Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]), n = Math.min(80, Math.max(1, Math.ceil(d / 0.025))); for (let j = 0; j < n; j++) { const t = j / n; out.push([p[a] + (p[b] - p[a]) * t, p[a + 1] + (p[b + 1] - p[a + 1]) * t, p[a + 2] + (p[b + 2] - p[a + 2]) * t]); } }
  return out;
}
// What lies side by side in one slice, apart by more than a hand.
function groups(slice, gap = 0.07) {
  slice.sort((a, b) => a[0] - b[0]); const out = []; let g = null; for (const p of slice) { if (!g || p[0] - g.hi > gap) out.push(g = { lo: p[0], hi: p[0], y0: 1e9, y1: -1e9 }); g.hi = p[0]; g.y0 = Math.min(g.y0, p[1]); g.y1 = Math.max(g.y1, p[1]); }
  return out.filter((q) => q.hi - q.lo > 0.015 || q.y1 - q.y0 > 0.015).map((q) => ({ ...q, x: (q.lo + q.hi) / 2, y: (q.y0 + q.y1) / 2, wide: q.hi - q.lo }));
}
export const smooth = (l, n = 2) => { for (let r = 0; r < n; r++) l = l.map((p, i) => (i === 0 || i === l.length - 1 ? p : p.map((v, k) => (l[i - 1][k] + 2 * v + l[i + 1][k]) / 4))); return l; };

// exhaust: the triangles of the car's own exhaust. Gives { tips: [{ p, r }], lanes: [points from the engine to the tip, for each side], own: true }.
export function route(exhaust, all, bay, ground) {
  const middle = (all.min[2] + all.max[2]) / 2, from = bay.at[2] < middle - 0.3 ? bay.at[2] : bay.at[2] - 0.35, low = Math.max(ground + 0.13, all.min[1] - 0.02), pts = points(exhaust).filter((p) => p[2] < from + 0.1);
  const plain = () => { const y = Math.max(low + 0.05, ground + 0.2), end = all.min[2] - 0.02; return [0.42, -0.42].map((x) => [[x * 0.3, y, from], [x * 0.45, y, from + (end - from) * 0.45], [x * 0.7, y + 0.06, from + (end - from) * 0.75], [x, y + 0.08, end + 0.15], [x, y + 0.08, end]]); };
  if (pts.length < 60) return { own: false, tips: plain().map((l) => ({ p: l.at(-1), r: 0.035 })), lanes: plain(), low };
  let back = 1e9; for (const p of pts) back = Math.min(back, p[2]); const slices = new Map(); for (const p of pts) { const k = Math.floor((p[2] - back) / SLICE); if (!slices.has(k)) slices.set(k, []); slices.get(k).push(p); }
  // The tips: what ends furthest back on each side. A pipe that ends in front of the rear wheels is one, too.
  const row = [...slices.keys()].sort((a, b) => a - b).map((k) => ({ z: back + (k + 0.5) * SLICE, g: groups(slices.get(k)) })), ends = []; for (const r of row.slice(0, 7)) for (const g of r.g) if (g.wide < 0.34 && !ends.some((e) => Math.abs(e.x - g.x) < 0.2)) ends.push({ ...g, z: r.z - SLICE / 2 });
  // The car's own silencers: where its exhaust is much thicker than a pipe over some length.
  const boxes = []; for (const r of row) { const fat = r.g.filter((g) => g.wide > 0.17 && g.y1 - g.y0 > 0.09); if (!fat.length) continue; const last = boxes.at(-1); if (last && r.z - last.z1 < SLICE * 1.6) last.z1 = r.z; else boxes.push({ z0: r.z, z1: r.z }); }
  if (!ends.length) { const g = row[0].g[0]; ends.push({ ...g, z: row[0].z }); } ends.sort((a, b) => b.x - a.x); const sides = ends.length > 1 ? [ends[0], ends.at(-1)] : [ends[0]];
  const lanes = sides.map((e) => {
    let x = e.x, y = e.y; const l = [[x, y, e.z]]; for (const r of row) { if (r.z <= e.z + 0.03 || r.z > from) continue; const g = r.g.reduce((a, b) => { const d = (q) => (x < q.lo ? q.lo - x : x > q.hi ? x - q.hi : 0) + 0.2 * Math.abs(q.x - x); return !a || d(b) < d(a) ? b : a; }, null); if (!g) continue;
      // A silencer across the car: the pipe goes through it and not to its middle.
      const to = g.wide > 0.26 ? clampTo(x, g.lo + 0.08, g.hi - 0.08) : g.x; x += clampTo(to - x, -0.12, 0.12); y += clampTo(g.y - y, -0.07, 0.07); l.push([x, y, r.z]); }
    return smooth(l.reverse(), 4);
  });
  return { own: true, tips: sides.map((e) => ({ p: [e.x, e.y, e.z], r: clampTo((e.y1 - e.y0) / 2, 0.02, 0.09) })), lanes, low, boxes: boxes.filter((b) => b.z1 - b.z0 >= 0.1) };
}
export const lengthOf = (l) => l.reduce((n, p, i) => (i ? n + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1], p[2] - l[i - 1][2]) : 0), 0);

// The ways out one can pick. car: the car's own. All others start on its way and leave it.
export const EXITS = { car: 'Where the car has it', both: 'Rear, both sides', left: 'Rear, left', right: 'Rear, right', middle: 'Rear, middle', side: 'In front of the rear wheels', dump: 'Under the floor' };
// exit: one of EXITS. pipes: 1 or 2, how many come from the engine. apart: half the distance between two pipes that run together.
export function plan(car, exit, pipes, apart) {
  const { route: r, box: b, ground } = car; let long = r.lanes.reduce((a, l) => (lengthOf(l) > lengthOf(a) ? l : a)), own = pipes === 2 && r.lanes.length > 1;
  // Pipes that leave at the side show no way to the back: below the floor then, between the wheels and over the axle.
  if (['both', 'left', 'right', 'middle'].includes(exit) && Math.min(...r.tips.map((t) => t.p[2])) > b.min[2] + 0.8) { own = false; const y = Math.max(b.min[1] + 0.05, ground + 0.17), z0 = long[0][2], z1 = b.min[2] + 0.6, s = Math.sign(long[0][0]) || 1; long = smooth(Array.from({ length: 24 }, (_, i) => { const z = z0 + (z1 - z0) * i / 23, over = Math.max(0, 1 - Math.abs(z - b.min[2] - 0.95) / 0.45); return [s * 0.2, y + 0.12 * over, z]; }), 2); }
  const end = b.min[2] - 0.03, tail = (l, x) => { const y = r.tips[0] ? Math.max(r.tips[0].p[1], ground + 0.2) : ground + 0.28, k = Math.max(1, l.findIndex((p) => p[2] < end + 0.75)), at = l.findIndex((p) => p[2] < end + 0.75) < 0 ? l.length - 1 : k, q = l[at], cut = l.slice(0, at + 1), z = q[2]; return smooth([...cut, [q[0] + (x - q[0]) * 0.5, (q[1] + y) / 2, z + (end - z) * 0.3], [x, y, z + (end - z) * 0.55], [x, y, z + (end - z) * 0.8], [x, y, end]], 1); };
  const half = (b.max[0] - b.min[0]) / 2, shift = (l, by) => l.map((p, i) => { const q = l[Math.max(0, i - 1)], n = l[Math.min(l.length - 1, i + 1)], dx = n[0] - q[0], dz = n[2] - q[2], d = Math.hypot(dx, dz) || 1; return [p[0] - dz / d * by, p[1], p[2] + dx / d * by]; }), two = (l) => (pipes === 1 ? [l] : [shift(l, apart), shift(l, -apart)]), until = (l, z) => { const k = l.findIndex((p) => p[2] < z); return l.slice(0, Math.max(2, k < 0 ? l.length : k)); };
  const lane = (s) => (own ? r.lanes[s > 0 ? 0 : 1] : shift(long, s * apart)); // two pipes keep to their own side of the car
  if (exit === 'both') { const x = Math.min(half * 0.62, 0.55); return pipes === 1 ? [tail(long, x)] : [1, -1].map((s) => tail(lane(s), s * x)); }
  if (exit === 'left' || exit === 'right') { const x = (exit === 'left' ? 1 : -1) * Math.min(half * 0.62, 0.55); return two(tail(long, x)); }
  if (exit === 'middle') return two(tail(long, 0));
  const mid = b.min[2] + (b.max[2] - b.min[2]) * (exit === 'side' ? 0.36 : 0.45), stop = Math.min(mid, long[0][2] - 0.35), cut = until(long, stop), q = cut.at(-1), low = Math.max(ground + 0.12, b.min[1] + 0.02);
  if (exit === 'dump') return two(cut).map((l, i) => { const e = l.at(-1), s = i ? -1 : 1; return [...l, [e[0] + s * 0.05, e[1], e[2] - 0.12], [e[0] + s * 0.1, e[1] - 0.05, e[2] - 0.24]]; });
  if (exit === 'side') return (pipes === 1 ? [q[0] >= 0 ? 1 : -1] : [1, -1]).map((s) => { const l = pipes === 1 ? cut : own ? until(lane(s), stop) : shift(cut, s * apart), e = l.at(-1); return smooth([...l, [e[0] + s * 0.12, Math.max(low, e[1] - 0.02), e[2] - 0.14], [s * half * 0.6, low, e[2] - 0.24], [s * (half - 0.06), low, e[2] - 0.32]], 1); });
  if (pipes === 1) return [long]; if (r.lanes.length > 1) { // two pipes that would run into each other keep their distance
    const [a, c] = r.lanes.map((l) => l.map((p) => p.slice())); for (const p of a) { const n = c.reduce((m, q) => (Math.abs(q[2] - p[2]) < Math.abs(m[2] - p[2]) ? q : m)); const miss = 2 * apart - (p[0] - n[0]); if (miss > 0) { p[0] += miss / 2; p.miss = miss / 2; } } for (const q of c) { const n = r.lanes[0].reduce((m, p) => (Math.abs(p[2] - q[2]) < Math.abs(m[2] - q[2]) ? p : m)), miss = 2 * apart - (n[0] - q[0]); if (miss > 0) q[0] -= miss / 2; } return [smooth(a, 2), smooth(c, 2)]; }
  return two(long);
}
