// The fuel system: what one sees of each way of getting fuel into an engine.
import * as THREE from 'three';

const V = (x, y, z) => new THREE.Vector3(x, y, z), PI = Math.PI, UP = V(0, 1, 0), Z = V(0, 0, 1);

// k: the tools of engine3d.js. port(bank, cylinder): where a runner meets the head. stacks: mouths of individual throttles, if there are any.
export function buildFuel(s, { g, M, add, box, cyl, tube, banks, port, len, runner, stacks, mouth, rowZ }) {
  const kind = s.intake.type === 'carb' && s.fuel.injection !== 'mech' ? 'carb' : s.fuel.injection, back = -len / 2;
  const part = (geo, mat, pos, dir) => { const m = add('fuel', geo, mat, g, pos); if (dir) m.quaternion.setFromUnitVectors(UP, dir.clone().normalize()); return m; };
  const line = (pts, r = 0.004, mat = M.steel) => add('fuel', tube(pts, r, 28, 8), mat);
  const alongZ = (r, l, mat, x, y, z) => add('fuel', cyl(r, r, l, 18), mat, g, V(x, y, z), [PI / 2, 0, 0]);
  const onHead = (bank, x, up, z) => V(x, bank.cy + up, z).applyAxisAngle(Z, -bank.t);
  const nozzle = (from, to, body, tipMat, r) => { // an injector between two points, with its plug
    const d = to.clone().sub(from), l = d.length(); part(cyl(r * 0.62, r * 0.45, l, 14), tipMat, from.clone().lerp(to, 0.5), d.clone().negate());
    part(cyl(r, r, l * 0.45, 18), body, from.clone().lerp(to, 0.42), d); part(box(r * 1.5, r * 1.3, r * 2.4, 0.002), M.plastic, from.clone().lerp(to, 0.3).add(V(r * 1.1, 0, 0)));
  };

  if (s.fuel.type === 'diesel') {
    const unit = s.fuel.dieselSystem === 'unit', pump = s.fuel.dieselSystem === 'pump';
    for (const bk of banks) {
      const tops = bk.mine.map((c) => ({ c, p: onHead(bk, bk.hw * 0.16, 0.085, rowZ(c)) })), side = -bk.side;
      for (const { p } of tops) { part(cyl(0.012, 0.014, 0.05, 20), M.machined, p, V(Math.sin(bk.t), Math.cos(bk.t), 0)); if (unit) part(box(0.03, 0.05, 0.034, 0.005), M.dark, p.clone().add(V(0, 0.03, 0))); }
      if (unit) continue;
      const a = onHead(bk, side * bk.hw * 0.62, pump ? -0.12 : 0.02, bk.zc);
      if (pump) { // one plunger for each cylinder, in a row
        add('fuel', box(0.075, 0.1, Math.min(len * 0.7, 0.05 * bk.mine.length + 0.05), 0.008), M.alu, g, a);
        bk.mine.forEach((c, i) => { const q = V(a.x, a.y + 0.065, a.z + (bk.mine.length / 2 - i - 0.5) * 0.045), t = tops[i].p; part(cyl(0.009, 0.009, 0.035, 6), M.brass, q); line([q.clone().add(V(0, 0.015, 0)), q.clone().add(V(side * 0.02, 0.07, 0)), t.clone().lerp(q, 0.4).add(V(0, 0.1, 0)), t.clone().add(V(0, 0.028, 0))], 0.0035); });
      } else {
        alongZ(0.017, bk.lb * 0.9, M.steel, a.x, a.y, a.z); for (const z of [-1, 1]) alongZ(0.021, 0.02, M.machined, a.x, a.y, a.z + z * bk.lb * 0.45);
        for (const { p } of tops) line([V(a.x, a.y + 0.012, p.z), V(a.x + side * 0.004, a.y + 0.07, p.z), p.clone().add(V(side * 0.03, 0.055, 0)), p.clone().add(V(0, 0.022, 0))], 0.0035);
        const q = V(a.x + side * 0.02, a.y - 0.16, back + 0.06); add('fuel', cyl(0.045, 0.045, 0.09, 32), M.alu, g, q, [PI / 2, 0, 0]); line([q.clone().add(V(0, 0.04, 0)), q.clone().add(V(side * 0.03, 0.1, 0)), V(a.x, a.y, a.z - bk.lb * 0.46)], 0.0045);
      }
    }
    return;
  }

  const ports = kind === 'port' || kind === 'dual', direct = kind === 'direct' || kind === 'dual';
  for (const bk of banks) {
    const seats = bk.mine.map((c) => ({ c, ...port(bk, c, true) }));
    if (ports) {
      const over = runner + 0.018, first = seats[0], y = first.p.y + first.d.y * 0.045 + runner + 0.046, x = first.p.x + first.d.x * 0.045;
      for (const { p, d } of seats) add('fuel', cyl(0.007, 0.008, 0.05, 14), M.plastic, g, p.clone().addScaledVector(d, 0.045).add(V(0, over, 0)));
      alongZ(0.009, len * 0.94, M.machined, x, y, bk.zc);
      line([V(x, y, -len * 0.46), V(x, y + 0.03, back - 0.05), V(x * 0.7, y - 0.12, back - 0.1)], 0.006, M.rubber);
    }
    if (direct) {
      // Straight into the chamber from below the intake port, off a thick rail that holds hundreds of bar.
      const under = seats.map(({ p, d }) => { const n = V(d.y, -d.x, 0).multiplyScalar(Math.sign(-d.x) || 1), low = n.y < 0 ? n : n.negate(); return { from: p.clone().addScaledVector(d, 0.04).addScaledVector(low, runner + 0.038), to: p.clone().addScaledVector(d, -0.012).addScaledVector(low, runner * 0.7 + 0.012) }; });
      for (const u of under) nozzle(u.from, u.to, M.machined, M.steel, 0.0095);
      const a = under[0].from; alongZ(0.0135, len * 0.88, M.steel, a.x, a.y, bk.zc); for (const z of [-1, 1]) alongZ(0.0165, 0.018, M.machined, a.x, a.y, bk.zc + z * len * 0.43);
      // The pump sits on the end of the cam.
      const q = onHead(bk, -bk.side * bk.hw * 0.24, 0.1, back + 0.055); part(cyl(0.026, 0.03, 0.055, 32), M.machined, q); part(cyl(0.018, 0.018, 0.03, 6), M.dark, q.clone().add(V(0, 0.038, 0)));
      line([q.clone().add(V(0, 0.02, -0.024)), q.clone().add(V(-bk.side * 0.05, 0.03, -0.075)), V(a.x, a.y + 0.05, back - 0.05), V(a.x, a.y, bk.zc - len * 0.44)], 0.0045);
    }
    if (kind === 'mech') {
      const hub = V(0, Math.max(...seats.map((q) => q.p.y)) + 0.02, back + 0.04);
      if (bk === banks[0]) { part(cyl(0.034, 0.034, 0.045, 32), M.machined, hub); part(cyl(0.02, 0.02, 0.02, 6), M.brass, hub.clone().add(V(0, 0.03, 0))); const f = V(0.12, -0.02, len / 2 + 0.1); add('fuel', cyl(0.042, 0.042, 0.075, 36), M.machined, g, f, [PI / 2, 0, 0]); add('fuel', cyl(0.03, 0.03, 0.02, 6), M.brass, g, f.clone().add(V(0, 0, 0.045)), [PI / 2, 0, 0]); line([f.clone().add(V(0.03, 0.03, 0)), V(0.24, 0.16, len / 2), V(0.2, hub.y, 0), hub.clone().add(V(0.03, 0.01, 0))], 0.0085, M.silicone); }
      seats.forEach(({ p, d }, i) => { const n = p.clone().addScaledVector(d, 0.05).add(V(0, runner, 0)); part(cyl(0.0065, 0.0065, 0.026, 6), M.brass, n.clone().add(V(0, 0.008, 0))); line([n.clone().add(V(0, 0.02, 0)), n.clone().add(V(0, 0.055 + i * 0.004, -0.02)), hub.clone().lerp(n, 0.35).add(V(0, 0.07, 0)), hub.clone().add(V(Math.sin(i * 1.6) * 0.026, 0.018, Math.cos(i * 1.6) * 0.026))], 0.0042, M.wire); });
    }
  }
  if (kind === 'shower' && stacks.length) {
    for (const bank of new Set(stacks.map((q) => q.bank))) {
      const mine = stacks.filter((q) => q.bank === bank), up = mine[0].dir, r = mine.reduce((a, q) => a.add(q.p), V(0, 0, 0)).multiplyScalar(1 / mine.length).addScaledVector(up, 0.125);
      alongZ(0.011, len * 0.94, M.machined, r.x, r.y, r.z);
      for (const q of mine) nozzle(q.p.clone().addScaledVector(up, 0.12), q.p.clone().addScaledVector(up, 0.055), M.plastic, M.machined, 0.0085);
      for (const z of [-1, 1]) line([V(r.x, r.y, r.z + z * len * 0.45), V(r.x, r.y, r.z + z * len * 0.45).addScaledVector(up, -0.13)], 0.005, M.machined);
      line([V(r.x, r.y, r.z - len * 0.47), V(r.x, r.y - 0.02, back - 0.06), V(r.x * 0.6, r.y - 0.24, back - 0.1)], 0.006, M.rubber);
    }
  }
  if (kind === 'tbi' && mouth) {
    const r = s.intake.throttle / 2000 * 1.25; add('fuel', cyl(r * 1.25, r * 1.25, 0.05, 40), M.alu, g, mouth.clone().add(V(0, 0, 0.012)), [PI / 2, 0, 0]);
    for (const x of [-1, 1]) { const at = mouth.clone().add(V(x * r * 0.55, r * 1.55, 0.012)); part(cyl(0.013, 0.013, 0.05, 20), M.machined, at); part(box(0.02, 0.016, 0.03, 0.003), M.plastic, at.clone().add(V(0, 0.032, 0))); }
    line([mouth.clone().add(V(r * 1.2, r * 0.6, 0.01)), mouth.clone().add(V(r * 2.2, r * 0.4, -0.05)), V(0.2, mouth.y - 0.1, 0), V(0.16, mouth.y - 0.22, back - 0.05)], 0.0065, M.rubber);
  }
}
