// The lower half: crankcase, cylinders, sump, crankshaft, rods, pistons, flywheel, and what is bolted to the block.
import * as THREE from 'three';
import { V, PI, RAD, UP, AX, bent, hull, smooth } from './kit3d.js';

// A strip along a line, seen in section. out: which side it grows to.
export const band = (pts, t, out = 1) => { const o = pts.map((p, i) => { const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)]; let nx = 0, ny = 0, k = 1; const seg = (q, w) => { const dx = w[0] - q[0], dy = w[1] - q[1], l = Math.hypot(dx, dy) || 1; return [dy / l * out, -dx / l * out]; }; if (a === p) [nx, ny] = seg(p, b); else if (b === p) [nx, ny] = seg(a, p); else { const u = seg(a, p), v = seg(p, b), l = Math.hypot(u[0] + v[0], u[1] + v[1]); nx = (u[0] + v[0]) / l; ny = (u[1] + v[1]) / l; k = 1 / Math.max(0.5, nx * u[0] + ny * u[1]); } return [p[0] + nx * t * k, p[1] + ny * t * k]; }); return pts.concat(o.reverse()); };
const circleHole = (x, y, r) => { const h = new THREE.Path(); h.absarc(x, y, r, 0, PI * 2, true); return h; };
const poly = (pts) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));

export function buildBottom(E) {
  const { s, K, M, shell, L, g, moving, N } = E, { add, box, cyl, disc, lathe, extrude, cast, tube, bolts, ring } = K, B = s.block, D = E.d, { bore, r, rod, pitch, rows, off, len, deck, half, wide } = D, w = wide / 2, inline = B.layout === 'I', flat = B.layout === 'F', bm = B.material === 'iron' ? shell.iron : shell.alu;
  const { pinR, mainR, sweep, ci, cw, low, ys } = D, wall = cw - ci;

  // ---- crankcase: walls around an empty space, with a bulkhead between the cylinders for each main bearing
  const corner = (t, q) => [low * Math.sin(t) + q * w * Math.cos(t), low * Math.cos(t) - q * w * Math.sin(t)]; // the foot of a bank, q: which side of it
  let walls;
  if (flat) { const a = corner(PI / 2, 1), b = corner(PI / 2, -1); walls = [[[cw * 0.66, ys], [low * 0.86, -w - 0.004], [a[0], a[1] - 0.001]], [[-cw * 0.66, ys], [-low * 0.86, -w - 0.004], [-a[0], a[1] - 0.001]], [[-b[0], b[1]], [-ci * 0.62, ci * 0.86], [-ci * 0.3, ci], [ci * 0.3, ci], [ci * 0.62, ci * 0.86], [b[0], b[1]]]]; }
  else { const c = corner(half * (inline ? 0 : 1), 1), yk = Math.min(0.018, c[1] - 0.012); walls = [1, -1].map((q) => [[q * ci, ys], [q * ci, yk], [q * c[0], c[1] + 0.004]]); }
  D.walls = walls; D.rail = flat ? cw * 0.66 : ci;
  const outer = (i) => (flat ? [1, -1, -1][i] : [1, -1][i]);
  K.as('block', () => {
    walls.forEach((p, i) => { add('block', cast(poly(band(p, wall, outer(i))), len, 0.003), bm); // the wall, its ribs, and a rail along it
      for (let k = 0; k <= rows; k++) if (!(flat && i === 2 && k === rows)) add('block', cast(poly(band(p, wall + 0.009, outer(i))), k && k < rows ? 0.011 : 0.016, 0.003), bm, g, V(0, 0, (rows / 2 - k) * pitch * 0.985)); });
    if (!flat) for (const q of [-1, 1]) add('block', box(0.02, 0.014, len, 0.003), bm, g, V(q * (cw + 0.004), ys + 0.007, 0)); else for (const q of [-1, 1]) add('block', box(0.024, 0.014, len, 0.003), bm, g, V(q * (D.rail + 0.008), ys + 0.007, 0));
    // Bulkheads with their bearings, and the caps that hold the crank from below.
    const outline = flat ? [[-cw * 0.66, ys + 0.004], [cw * 0.66, ys + 0.004], [low, -w], [low, w], [ci * 0.62, ci * 0.88], [ci * 0.3, ci], [-ci * 0.3, ci], [-ci * 0.62, ci * 0.88], [-low, w], [-low, -w]] : (() => { const o = walls[0].map(([x, y]) => [x, y]), top = inline ? [[w, low + 0.012]] : [[corner(half, -1)[0], corner(half, -1)[1] + 0.004]], right = o.concat(top); return right.concat(right.map(([x, y]) => [-x, y]).reverse()); })();
    const bh = Math.max(0.007, 2 * (pitch / 2 - D.throw_ - 0.0025)), zEnd = rows * pitch / 2 - bh / 2;
    const less = (([x, y]) => { const n = Math.hypot(x, y); return Math.abs(x) > ci || y > low * 0.3 ? n : n; }), clip = (q) => { // the skirts of the pistons come down between the bulkheads
      const h_ = Math.min(low - 0.024, rod - r - bore * 0.17 - 0.003), dirs = inline ? [[0, 1]] : flat ? [[1, 0], [-1, 0]] : [[Math.sin(half), Math.cos(half)], [-Math.sin(half), Math.cos(half)]]; for (const [a, b] of dirs) { const o = []; q.forEach((p, i) => { const e = q[(i + 1) % q.length], d0 = p[0] * a + p[1] * b - h_, d1 = e[0] * a + e[1] * b - h_; if (d0 <= 0) o.push(p); if (d0 * d1 < 0) { const f = d0 / (d0 - d1); o.push([p[0] + (e[0] - p[0]) * f, p[1] + (e[1] - p[1]) * f]); } }); q = o; } return q; }; void less;
    const cut = (bottom, mid) => { const p = (mid ? clip(outline) : outline).map(([x, y]) => [x, Math.max(y, bottom)]), sh = poly(p); sh.holes.push(circleHole(0, 0, mainR + 0.0022)); return sh; };
    for (let k = 1; k < rows; k++) add('block', extrude(cut(-mainR - 0.016, true), bh, 0.001), bm, g, V(0, 0, (rows / 2 - k) * pitch));
    for (const q of [1, -1]) { const m = len / 2 - 0.0135; add('block', extrude(cut(ys), len / 2 - m, 0.002), bm, g, V(0, 0, q * (len / 2 + m) / 2)); add('block', extrude(cut(ys, true), m - zEnd + 0.002, 0.001), bm, g, V(0, 0, q * (m + zEnd) / 2)); }
    if (!flat) for (let k = 1; k < rows; k++) { const z = (rows / 2 - k) * pitch, c = new THREE.Shape(); const x = mainR + 0.02, y0 = -mainR - 0.018; c.moveTo(-x, -0.002); c.lineTo(-x, y0 + 0.01); c.lineTo(-x + 0.012, y0); c.lineTo(x - 0.012, y0); c.lineTo(x, y0 + 0.01); c.lineTo(x, -0.002); c.lineTo(mainR + 0.0022, -0.002); c.absarc(0, 0, mainR + 0.0022, -0.05, -PI + 0.05, true); c.lineTo(-x, -0.002); add('block', extrude(c, bh + 0.0004, 0.0008), M.iron, g, V(0, 0, z)); if (-ys > mainR + 0.03) bolts('block', [-1, 1].map((q) => [V(q * (mainR + 0.0115), y0 + 0.004, z), V(0, -1, 0)]), Math.min(0.0055, bh * 0.36), M.dark); }
    for (let k = 0; k <= rows; k++) { const z = (rows / 2 - k) * pitch * (k === 0 || k === rows ? 1 : 1), l = k === 0 || k === rows ? 0.012 : bh; add('block', ring(mainR + 0.0004, mainR + 0.0022, -l / 2, l / 2, 40, 0.0002), M.copper, g, V(0, 0, z), [PI / 2, 0, 0]); }
    if (!inline && !flat) { // the floor of the valley
      const at = D.valley, gap = at * Math.tan(half) - w / Math.cos(half); if (gap > 0.003) { add('block', extrude([[-gap - 0.004, at], [gap + 0.004, at], [gap + 0.012, at + 0.009], [-gap - 0.012, at + 0.009]], len, 0.002), bm); for (let k = 0; k < rows && gap > 0.02; k++) add('block', box(Math.max(0.01, gap * 1.6), 0.006, 0.006, 0.002), bm, g, V(0, at + 0.011, ((rows - 1) / 2 - k) * pitch)); } }
  });

  // ---- the banks: a casting that follows its cylinders, open at the top
  const zOf = E.zOf, tilts = E.tilts;
  E.tiltGroups = tilts.map((t, b) => {
    const k = new THREE.Group(); k.rotation.z = -t; g.add(k); const mine = L.cyl.map((c, i) => ({ ...c, i })).filter((c) => (inline ? 0 : c.bank) === b), zc = b ? -off / 2 : off / 2, lb = rows * pitch + 0.03, l = lb / 2;
    K.as('block', () => {
      const plan = (half_, dip, len_, r_) => { const sh = new THREE.Shape(), n = rows * 12, z = (i) => -len_ + 2 * len_ * i / n, x = (i) => half_ - dip * Math.sin(Math.min(1, Math.max(0, (Math.abs((((z(i) + rows * pitch / 2) / pitch) % 1 + 1) % 1 - 0.5) - 0.22) / 0.28)) * PI / 2) ** 2; for (let i = 0; i <= n; i++) sh[i ? 'lineTo' : 'moveTo'](x(i), z(i)); for (let i = n; i >= 0; i--) sh.lineTo(-x(i), z(i)); sh.closePath(); for (const c of mine) sh.holes.push(circleHole(0, -(zOf(c.row, b) - zc), r_)); return sh; };
      const jug = smooth(new THREE.ExtrudeGeometry(plan(w, 0.009, l, bore / 2 + 0.0002), { depth: deck - low - 0.012, bevelEnabled: false, curveSegments: K.fine ? 28 : 12 }), 0.75); jug.rotateX(-PI / 2); add('block', jug, bm, k, V(0, low, zc));
      const top = smooth(new THREE.ExtrudeGeometry(plan(D.plate, 0.0, l, bore / 2 + 0.0002), { depth: 0.012, bevelEnabled: false, curveSegments: K.fine ? 28 : 12 }), 0.75); top.rotateX(-PI / 2); add('block', top, bm, k, V(0, deck - 0.012, zc));
      for (const c of mine) add('block', ring(bore / 2 + 0.0001, bore / 2 + 0.003, low - 0.004, deck + 0.0002, 48, 0.0004), shell.liner, k, V(0, 0, zOf(c.row, b)));
      // Core plugs and ribs on the outside of the water jacket.
      const face = flat || inline ? [-1, 1] : [E.side(b)], h = deck - low, R = Math.min(0.019, h * 0.2);
      for (const x of face) { for (const c of mine) { const z = zOf(c.row, b), y = low + h * 0.47; add('block', lathe([[0, -0.004], [R + 0.005, -0.004], [R + 0.005, 0.0025], [R + 0.0035, 0.004], [R, 0.004], [R - 0.001, 0.0015], [R * 0.75, 0.0005], [0, 0.0005]], 32), bm, k, V(x * w, y, z), [0, 0, -x * PI / 2]); add('block', lathe([[0, 0], [R * 0.72, 0], [R - 0.0012, 0.003], [R - 0.0004, 0.003], [R - 0.0004, -0.001], [0, -0.001]], 32), shell.brass, k, V(x * (w + 0.0005), y, z), [0, 0, -x * PI / 2]); }
        for (const [y, t] of [[low + h * 0.16, 0.007], [low + h * 0.8, 0.006]]) add('block', box(0.012, t, lb * 0.97, 0.002), bm, k, V(x * (w - 0.001), y, zc)); }
    });
    return { k, mine, zc, lb };
  });

  // ---- sump
  const px = D.rail + wall + 0.006, deep = D.deep = flat ? 0.075 : Math.max(0.085, 0.07 + r * 0.6), zs = -len / 2 + 0.004, l = len - 0.008, step = l * 0.42;
  K.as('pan', () => {
    const y = ys - 0.0035, pm = B.material === 'iron' ? shell.dark : shell.alu;
    const rim = () => { const sh = poly([[-px - 0.006, -len / 2], [px + 0.006, -len / 2], [px + 0.006, len / 2], [-px - 0.006, len / 2]]), q = D.rail - 0.002; sh.holes.push(new THREE.Path([[-q, -len / 2 + 0.018], [-q, len / 2 - 0.018], [q, len / 2 - 0.018], [q, -len / 2 + 0.018]].map(([a, b]) => new THREE.Vector2(a, b)))); return sh; }; add('block', extrude(rim(), 0.003, 0).rotateX(PI / 2), shell.dark, g, V(0, ys - 0.0018, 0)); add('block', extrude(rim(), 0.007, 0.0015).rotateX(PI / 2), pm, g, V(0, y - 0.0035, 0));
    // A deep part at the back, a shallow one in front, both hollow.
    const need = Math.max(0.028, sweep + ys + 0.014), under = Math.min(need, deep), tubby = (z0, z1, d, k) => { const t = 0.0045, a = px - 0.008, b = a * k, c = b - 0.028, sec = (e) => [[-a + e, 0], [-b + e * 0.8, -d + 0.03], [-c, -d + e], [c, -d + e], [b - e * 0.8, -d + 0.03], [a - e, 0]], p = sec(0).concat(sec(t).reverse()); add('block', cast(poly(p), z1 - z0, 0.001), pm, g, V(0, y - 0.004, (z0 + z1) / 2)); for (const z of [z0 + 0.003, z1 - 0.003]) { const p_ = sec(0), step_ = z > z0 + 0.01 ? z1 < zs + l - 0.01 : z0 > zs + 0.01; if (step_ && d <= under + 0.001) continue; add('block', extrude(poly(step_ ? [[-b * 1.02, -under], ...p_.slice(1, 5), [b * 1.02, -under]] : p_), 0.006, 0.002), pm, g, V(0, y - 0.004, z)); } return { a, b, c }; };
    const m = tubby(zs, zs + step, deep, 0.9); tubby(zs + step - 0.006, zs + l, Math.min(need, deep), 0.94); D.panShallow = y - 0.004 - Math.min(need, deep); D.panLow = y - 0.004 - deep;
    for (let i = 0; i < 9; i++) add('block', box(0.004, 0.007, step * 0.82, 0.0015), pm, g, V((i - 4) * m.c / 4.6, D.panLow - 0.002, zs + step / 2));
    bolts('block', [[V(m.b * 0.4, D.panLow + 0.004, zs + step - 0.012), V(0, -0.35, 1).normalize()]], 0.0095, M.brass);
    const nb = rows * 2 + 1, list = []; for (let i = 0; i <= nb; i++) for (const q of [-1, 1]) list.push([V(q * (px + 0.001), y - 0.007, (i / nb - 0.5) * (len - 0.026)), V(0, -1, 0)]); bolts('block', list, 0.0048, shell.steel);
    // The pickup for the oil, in the deep part.
    const py = Math.min(-sweep - 0.012, y - 0.012), pz = zs + step * 0.5; if (py - D.panLow > 0.03) { add('block', disc(0.034, 0.012, 0.002), M.steel, g, V(0, D.panLow + 0.016, pz)); if (py - D.panLow > 0.05) add('block', disc(0.008, py - D.panLow - 0.034, 0.001, 18), M.steel, g, V(0, (py + D.panLow + 0.02) / 2, pz)); }
  });

  // ---- bell housing flange, flywheel and clutch
  const fr = D.fr = r + 0.1, back = -len / 2, R = fr + 0.018;
  K.as('bell', () => {
    add('block', lathe([[mainR + 0.012, 0], [R + 0.014, 0], [R + 0.014, 0.01], [R + 0.004, 0.014], [R + 0.004, 0.06], [R + 0.012, 0.064], [R + 0.012, 0.074], [R - 0.004, 0.074], [R - 0.004, 0.012], [mainR + 0.012, 0.012], [mainR + 0.012, 0]], 72), shell.alu, g, V(0, 0, back - 0.0005), [-PI / 2, 0, 0]);
    for (let i = 0; i < 10; i++) { const a = (i + 0.5) / 10 * PI * 2, x = Math.cos(a), y = Math.sin(a); add('block', cyl(0.011, 0.011, 0.074, 20), shell.alu, g, V(x * (R + 0.012), y * (R + 0.012), back - 0.0375), [PI / 2, 0, 0]); bolts('block', [[V(x * (R + 0.012), y * (R + 0.012), back - 0.0745), V(0, 0, -1)]], 0.0062, shell.steel); add('block', box(0.05, 0.006, 0.01, 0.002), shell.alu, g, V(x * (R - 0.03), y * (R - 0.03), back - 0.0165), [0, 0, a]); }
  });
  // ---- crankshaft
  const crank = new THREE.Group(); g.add(crank); moving.crank = crank; const zf = D.zf, webT = D.webT, st = M.steel;
  K.as('crank', () => {
    const shaft = (z0, z1, R, mat = M.machined) => add('crank', disc(R, Math.abs(z1 - z0), 0.001, 40), mat, crank, V(0, 0, (z0 + z1) / 2), [PI / 2, 0, 0]);
    const inner = D.throw_ - webT, web = (pinA, z, t, two) => { const sh = new THREE.Shape(), R1 = pinR * 1.38, R2 = r + pinR * 1.25, q = Math.acos(Math.min(0.9, mainR * 1.2 / R2)); void q; if (two !== undefined) { const h = hull([{ x: 0, y: r, R: pinR * 1.05 }, { x: Math.sin(two - pinA) * r, y: Math.cos(two - pinA) * r, R: pinR * 1.05 }, { x: 0, y: 0, R: mainR * 0.8 }]); const m = add('crank', extrude(h, t, 0.0006), st, crank, V(0, 0, z)); m.rotation.z = -pinA; return; }
      sh.absarc(0, r, R1, -0.15, PI + 0.15, false); sh.lineTo(-mainR * 1.18, 0.006); sh.lineTo(-R2 * 0.97, -R2 * 0.2); sh.absarc(0, 0, R2, PI * 1.07, PI * 1.93, false); sh.lineTo(mainR * 1.18, 0.006); const m = add('crank', smooth(extrude(sh, t, 0.0022, 28), 0.8), st, crank, V(0, 0, z)); m.rotation.z = -pinA; };
    for (let row = 0; row < rows; row++) {
      const cs = L.cyl.filter((c) => c.row === row), zm = ((rows - 1) / 2 - row) * pitch, pins = [...new Set(cs.map((c) => c.pin))];
      if (pins.length === 1) add('crank', disc(pinR, inner * 2 + 0.002, 0.0005, 36), M.machined, crank, V(Math.sin(pins[0] * RAD) * r, Math.cos(pins[0] * RAD) * r, zm), [PI / 2, 0, 0]);
      else { for (const c of cs) { const q = Math.sign(zOf(row, c.bank) - zm) || 1; add('crank', disc(pinR, inner, 0.0005, 36), M.machined, crank, V(Math.sin(c.pin * RAD) * r, Math.cos(c.pin * RAD) * r, zm + q * inner / 2), [PI / 2, 0, 0]); } web(cs[0].pin * RAD, zm, D.gapR * 0.72, cs[1].pin * RAD); }
      for (const q of [1, -1]) { const c = cs.find((e) => Math.sign(zOf(row, e.bank) - zm) === q) || cs[0]; web(c.pin * RAD, zm + q * (inner + webT / 2), webT); }
      if (row) { const z = zm + pitch / 2; shaft(z - pitch / 2 + D.throw_ - 0.001, z + pitch / 2 - D.throw_ + 0.001, mainR); }
    }
    const z0 = (rows - 1) / 2 * pitch + D.throw_ - 0.001; shaft(z0, len / 2 + 0.004, mainR); shaft(len / 2 + 0.002, zf + 0.012, mainR * 0.62); shaft(-z0, back - 0.016, mainR); shaft(back - 0.014, back - 0.026, mainR + 0.007, st);
  });
  K.as('flywheel', () => {
    const fly = new THREE.Group(); crank.add(fly); fly.position.z = back - 0.026; const teeth = K.fine ? 118 : 60, sh = new THREE.Shape(); for (let i = 0; i < teeth; i++) for (const [q, R_] of [[0.05, fr - 0.004], [0.3, fr + 0.004], [0.62, fr + 0.004], [0.87, fr - 0.004]]) { const a = (i + q) / teeth * PI * 2; sh[i || q > 0.06 ? 'lineTo' : 'moveTo'](Math.cos(a) * R_, Math.sin(a) * R_); } sh.holes.push(circleHole(0, 0, fr - 0.013)); add('crank', extrude(sh, 0.011, 0.0008), st, fly, V(0, 0, -0.008));
    add('crank', lathe([[0, 0], [fr - 0.0135, 0], [fr - 0.0125, 0.003], [fr - 0.0125, 0.02], [fr * 0.92 - 0.014, 0.022], [fr * 0.62, 0.022], [fr * 0.6, 0.019], [0.032, 0.019], [0.03, 0.026], [0, 0.026]], 72), M.machined, fly, null, [-PI / 2, 0, 0]);
    // Clutch cover with the fingers of its spring.
    add('crank', lathe([[fr * 0.34, 0.036], [fr * 0.6, 0.0335], [fr * 0.76, 0.0225], [fr * 0.86, 0.0225], [fr * 0.86, 0.026], [fr * 0.78, 0.026], [fr * 0.63, 0.0385], [fr * 0.5, 0.0405], [fr * 0.34, 0.0385], [fr * 0.34, 0.036]], 64), M.dark, fly, null, [-PI / 2, 0, 0]);
    for (let i = 0; i < 18; i++) { const a = i / 18 * PI * 2; add('crank', box(fr * 0.3, 0.011, 0.0022, 0.0006), M.steel, fly, V(Math.cos(a) * fr * 0.36, Math.sin(a) * fr * 0.36, -0.042), [0, 0, a]); } add('crank', ring(0.017, 0.026, 0.0195, 0.045, 36), M.machined, fly, null, [-PI / 2, 0, 0]);
    bolts('crank', Array.from({ length: 9 }, (_, i) => { const a = (i + 0.5) / 9 * PI * 2; return [V(Math.cos(a) * fr * 0.82, Math.sin(a) * fr * 0.82, -0.026), V(0, 0, -1)]; }), 0.0052, M.steel, fly);
  });

  // ---- pistons and rods
  const crown = D.crown, rodW = D.rodW, br = bore / 2 - 0.0007;
  for (const [i, c] of L.cyl.entries()) {
    const b = inline ? 0 : c.bank, k = E.tiltGroups[b].k, z = zOf(c.row, b), p = new THREE.Group(); k.add(p); p.position.z = z;
    K.as('piston ' + i, () => {
      const gr = [], G = [0.0062, 0.0142, 0.0222], gw = 0.0024, in_ = br * 0.955; for (const y of G) gr.push([br, crown - y], [in_, crown - y], [in_, crown - y - gw], [br, crown - y - gw]); const low_ = crown - 0.028;
      add('pistons', lathe([[0, crown - 0.0035], [br * 0.56, crown - 0.0035], [br * 0.66, crown], [br - 0.0012, crown], [br, crown - 0.0012], ...gr, [br, low_], [br * 0.9, low_], [br * 0.86, low_ + 0.012], [br * 0.5, crown - 0.0115], [0, crown - 0.0105], [0, crown - 0.0035]], 56), M.piston, p);
      for (const [j, y] of G.entries()) add('pistons', ring(in_ + 0.0004, br + 0.0005, crown - y - gw + 0.0003, crown - y - 0.0003, 56, 0.0002), j === 1 ? M.iron : M.ring, p);
      const y1 = -bore * 0.17, sk = 0.95; for (const q of [0, PI]) { const sh = new THREE.Shape(); sh.absarc(0, 0, br, q - sk, q + sk, false); sh.absarc(0, 0, br - 0.0034, q + sk, q - sk, true); const e = extrude(sh, low_ - y1 + 0.002, 0.0008, 14); e.rotateX(PI / 2); add('pistons', smooth(e, 0.7), M.skirt, p, V(0, (low_ + y1) / 2, 0)); }
      for (const q of [-1, 1]) { const z0 = rodW / 2 + 0.0022, z1 = br * 0.8; add('pistons', ring(bore * 0.112, bore * 0.165, z0, z1, 32), M.piston, p, null, [q * PI / 2, 0, 0]); add('pistons', box(bore * 0.2, low_ - bore * 0.08, z1 - z0, 0.002), M.piston, p, V(0, bore * 0.1 + (low_ - bore * 0.08) / 2, q * (z0 + z1) / 2)); add('pistons', box(br * 1.46, low_ - y1 - 0.01, 0.0045, 0.001), M.piston, p, V(0, (low_ + y1) / 2 + 0.006, q * br * 0.66)); }
      add('pistons', ring(bore * 0.062, bore * 0.11, -br * 0.83, br * 0.83, 32), M.chrome, p, null, [PI / 2, 0, 0]);
      const h = s.head, xs = h.intakeValves > 1 || s.head.train !== 'push' ? [[-1, h.intakeValves, h.intakeValve], [1, h.exhaustValves, h.exhaustValve]] : []; for (const [x, n, dia] of xs) for (let j = 0; j < n; j++) add('pistons', cyl(dia * 0.00052, dia * 0.00052, 0.0005, 28), M.ring, p, V(x * E.side(b) * bore * 0.215, crown + 0.0001, n > 1 ? (j / (n - 1) - 0.5) * bore * 0.46 : 0), [0, 0, 0]);
    });
    const R = new THREE.Group(); k.add(R); K.as('rod ' + i, () => {
      const o = pinR + 0.0105, s1 = bore * 0.115, s2 = s1 + bore * 0.045; add('rods', ring(pinR + 0.0004, pinR + 0.0022, -rodW / 2, rodW / 2, 40, 0.0002), M.copper, R, null, [PI / 2, 0, 0]);
      add('rods', ring(pinR + 0.0022, o, -rodW / 2, rodW / 2, 44), st, R, null, [PI / 2, 0, 0]); add('rods', ring(s1, s2, -rodW / 2, rodW / 2, 36), st, R, V(0, rod, 0), [PI / 2, 0, 0]); add('rods', ring(s1 - 0.0012, s1, -rodW / 2 - 0.0002, rodW / 2 + 0.0002, 36, 0.0002), M.copper, R, V(0, rod, 0), [PI / 2, 0, 0]);
      const y0 = pinR + 0.008, y2 = rod - s2 + 0.003, a = pinR * 0.98, e = bore * 0.1, f = 0.0045; add('rods', extrude([[-a, y0], [a, y0], [a * 0.72, y0 + 0.014], [e, y2], [-e, y2], [-a * 0.72, y0 + 0.014]], rodW * 0.36, 0.0008), M.forged, R); for (const q of [-1, 1]) add('rods', extrude([[q * a, y0], [q * a * 0.72, y0 + 0.014], [q * e, y2], [q * (e - f), y2], [q * (a * 0.72 - f), y0 + 0.016], [q * (a - f * 1.6), y0]], rodW * 0.94, 0.0012), st, R);
      for (const q of [-1, 1]) { const x = q * (pinR + 0.0085); add('rods', box(0.0125, 0.036, rodW * 0.86, 0.002), st, R, V(x, -0.0015, 0)); add('rods', box(0.0128, 0.0007, rodW * 0.88, 0.0001), M.dark, R, V(x, 0, 0)); }
      bolts('rods', [-1, 1].map((q) => [V(q * (pinR + 0.0088), -0.0195, 0), V(0, -1, 0)]), Math.min(0.0042, rodW * 0.26), M.dark, R);
    });
    moving.pistons.push({ p, R, pin: c.pin * RAD, tilt: tilts[b], z, i });
  }

  // ---- starter, filter, mounts and dipstick
  const quiet = E.quiet, sx = cw + 0.014 + 0.036, reach = fr + 0.013, sy = flat ? w + 0.069 : Math.max(ys + 0.012, -Math.sqrt(Math.max(0, reach * reach - sx * sx))), sX = flat ? Math.sqrt(Math.max(0.001, reach * reach - sy * sy)) : sx;
  if (N > 2) K.as('starter', () => { const ear = inline ? [quiet * 0.012, -0.05] : [quiet * 0.05, 0.004]; const o = new THREE.Group(); o.position.set(quiet * (flat ? sX : sx), sy, back + 0.002); if (!inline) o.rotation.z = -quiet * PI / 2; g.add(o); const z = (a, b) => V(0, 0, (a + b) / 2), body = (R_, a, b, mat) => add('block', disc(R_, b - a, 0.002, 36), mat, o, z(a, b), [PI / 2, 0, 0]); add('block', cast(poly(hull([{ x: 0, y: 0, R: 0.037 }, { x: ear[0], y: ear[1], R: 0.011 }, { x: 0, y: 0.046, R: 0.024 }], 24)), 0.02, 0.003), M.alu, o, V(0, 0, 0.0105)); body(0.034, 0.02, 0.045, M.alu); body(0.035, 0.045, 0.118, M.dark); body(0.034, 0.118, 0.14, M.alu); body(0.012, 0.139, 0.146, M.steel);
    add('block', disc(0.02, 0.062, 0.002, 28), M.dark, o, V(0, 0.047, 0.05), [PI / 2, 0, 0]); add('block', disc(0.018, 0.012, 0.001, 28), M.plastic, o, V(0, 0.047, 0.086), [PI / 2, 0, 0]); for (const q of [-1, 1]) bolts('block', [[V(q * 0.008, 0.047, 0.092), V(0, 0, 1)]], 0.0036, M.copper, o); bolts('block', [[V(ear[0], ear[1], 0.02), V(0, 0, 1)]], 0.0055, M.steel, o); add('block', tube(bent([V(0.008, 0.047, 0.096), V(0.008, 0.047, 0.106), V(quiet * 0.012, 0.038, 0.108), V(quiet * 0.012, 0.028, 0.1)], 0.006), 0.003, 20, 8), M.copper, o); });
  if (N > 2) K.as('oil filter', () => { const q = inline && rows > 3 ? quiet : -quiet, x = flat ? 0 : q * (cw + 0.014), y = flat ? D.panShallow : ys + 0.046, z = flat ? len / 2 - 0.07 : len / 2 - 0.118, dir = flat ? V(0, -1, 0) : V(q, -0.42, 0).normalize(), o = new THREE.Group(); o.position.set(x, y, z); o.quaternion.setFromUnitVectors(UP, dir); g.add(o); if (!flat) o.position.addScaledVector(dir, 0.012); add('block', disc(0.034, 0.02, 0.003, 36), M.alu, o, V(0, 0.008, 0)); const can = lathe([[0, 0.019], [0.036, 0.019], [0.038, 0.022], [0.038, 0.088], [0.0355, 0.096], [0.024, 0.101], [0, 0.101]], 48); add('block', can, M.filter, o); for (let i = 0; i < 15; i++) { const a = i / 15 * PI * 2; add('block', box(0.0045, 0.015, 0.0025, 0.0008), M.filter, o, V(Math.cos(a) * 0.0368, 0.09, Math.sin(a) * 0.0368), [0, -a, 0]); } });
  D.mounts = []; if (!flat) for (const q of [-1, 1]) K.as('mount ' + q, () => { const f = (inline && rows > 3 ? quiet : -quiet) === q, z0 = -len / 2 + (q === quiet && N > 2 ? 0.155 : 0.015), z1 = N <= 2 ? len / 2 - 0.01 : f ? len / 2 - 0.165 : len / 2 - 0.05, z = z1 - z0 < 0.095 ? (z0 + z1) / 2 : Math.max(z0 + 0.047, Math.min(z1 - 0.047, 0.03)), x0 = cw + 0.0145, y = ys + (inline ? 0.042 : 0.036), o = new THREE.Group(); o.position.set(q * x0, y, z); g.add(o); add('block', box(0.008, 0.048, 0.088, 0.003), M.dark, o, V(q * 0.0045, 0, 0)); bolts('block', [-1, 1].flatMap((a) => [-1, 1].map((b) => [V(q * 0.0085, a * 0.0155, b * 0.033), V(q, 0, 0)])), 0.0055, M.steel, o); for (const e of [-1, 1]) add('block', extrude([[0, -0.024], [0.034, -0.024], [0.034, -0.016], [0, 0.016]], 0.005, 0.001), M.dark, o, V(q > 0 ? 0.008 : -0.008, 0, e * 0.024), q > 0 ? [0, 0, 0] : [0, PI, 0]); add('block', box(0.036, 0.007, 0.06, 0.002), M.dark, o, V(q * 0.026, -0.0215, 0)); add('block', disc(0.019, 0.022, 0.003, 32), M.rubber, o, V(q * 0.026, -0.037, 0)); add('block', disc(0.021, 0.005, 0.001, 32), M.steel, o, V(q * 0.026, -0.0505, 0)); D.mounts.push(V(q * (x0 + 0.026), y - 0.053, z)); });
  void AX; void moving;
}
