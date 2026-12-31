// The engine as one sees it, built from the same numbers that make its sound. Metres, crank along z, front of the engine towards +z.
// bottom3d.js: block, crank, rods, pistons. top3d.js: heads and valves. drive3d.js: the front. air3d.js: intake and fuel. pipes3d.js: headers, turbos, exhaust.
import * as THREE from 'three';
import { layout, displacement } from '../core/spec.js';
import { isTwo } from '../core/two.js';
import { buildTwo, turnerTwo } from './two3d.js';
import { V, PI, RAD, mm, AZ, UP, bent, kit, Room } from './kit3d.js';
import { buildBottom } from './bottom3d.js';
import { buildTop } from './top3d.js';
import { buildDrive } from './drive3d.js';
import { buildAir } from './air3d.js';
import { buildPipes } from './pipes3d.js';

// fit: a car around it (fit3d.js), or nothing: then the exhaust runs straight back. detail: 1 is everything, 0.4 is enough for a phone. raw: every part on its own, for the test that looks for parts inside each other.
export function buildEngine(s, mats, fit = null, detail = 1, raw = false) {
  if (isTwo(s)) return buildTwo(s, mats, fit, detail, raw);
  const { M, shell } = mats, g = new THREE.Group(), L = layout(s), B = s.block, h = s.head, N = B.cylinders, inline = B.layout === 'I', flat = B.layout === 'F', K = kit(g, detail), push = h.train === 'push';
  const bore = B.bore * mm, r = B.stroke * mm / 2, rod = B.rod * mm, pitch = bore * 1.2 + 0.006, rows = inline ? N : N / 2, off = inline ? 0 : Math.min(0.024, bore * 0.24), wide = bore * 1.34, half = B.bankAngle / 2 * RAD, lift = Math.max(h.intakeLift, h.exhaustLift) * mm;
  const pinR = Math.max(0.017, bore * 0.245), mainR = Math.max(0.021, bore * 0.29), rodW = inline ? Math.max(0.016, pitch * 0.2) : off * 0.82, webT = Math.min(0.018, pitch * 0.15), gapR = off * 0.18; // gapR: between two rods on one pin
  const inner = inline ? rodW / 2 + 0.0012 : off / 2 + rodW / 2 + 0.0012, sweep = r + pinR + 0.0215, ci = sweep + 0.005, cw = ci + 0.0085, va = push ? 10 * RAD : 13 * RAD;
  const headH = push ? Math.max(0.078, bore * 0.78 + h.intakeLift * mm) : bore * 0.95 + h.intakeLift * mm * 1.4, camUp = (headH - 0.012 - bore * 0.11) / Math.cos(va), ridge = 0.0165 + lift + 0.0095, single = h.intakeValves === 1, camX = push ? bore * 0.36 : Math.max(bore * 0.21 + Math.tan(va) * (headH - 0.012 - bore * 0.11), 0.0165 + lift + 0.004), hw = push ? 2 * Math.max(wide / 2 + 0.0225, 0.075) : 2 * (camX + ridge + 0.002), crown = bore * 0.42;
  const low = Math.max(r + rod * 0.3, flat ? ci * 0.8 : inline ? 0 : wide / 2 / Math.tan(half)), deck = r + rod + crown, camY = push && !inline && !flat && rows > 1 ? Math.max((wide / 2 + 0.029) / Math.sin(half), sweep + 0.024) : 0, len = rows * pitch + 0.05 + off;
  const d = { bore, r, rod, pitch, rows, off, len, deck, half, wide, pinR, mainR, rodW, webT, gapR, throw_: inner + webT, sweep, ci, cw, low, ys: flat ? -(ci + 0.004) : -(push ? Math.max(0.04, sweep * 0.55) : sweep * 0.72), headH, hw, push, camX, camUp, va, ridge, crown, camY, plate: push ? wide / 2 + 0.0025 : hw / 2 - 0.002, face: hw / 2 + 0.005, zf: len / 2 + 0.079, zsep: Math.max(bore * 0.24, (h.intakeValve + h.exhaustValve) * mm / 4 + 0.001), rodX: wide / 2 + 0.0085, pushStem: Math.max(0.052, headH * 0.62), lean: 0 };
  d.valley = camY ? camY + 0.031 : (wide / 2 + 0.012) / Math.max(0.2, Math.sin(half)); if (camY) d.valley = Math.min(camY + 0.031, deck * Math.cos(half) + 0.02);
  const E = { s, K, M, shell, L, g, N, d, inline, parts: K.parts, moving: { pistons: [], rods: [], valves: [], glow: [], cams: [], spin: [], sparks: [] }, tilts: inline ? [0] : flat ? [90 * RAD, -90 * RAD] : L.right ? [-half, half] : [half, -half] };
  E.zOf = (row, bank) => ((rows - 1) / 2 - row) * pitch + (bank ? -off / 2 : off / 2); E.side = (b) => (b ? -1 : 1) * (L.right ? -1 : 1); E.quiet = inline ? -E.side(0) : E.side(1); // quiet: the side without the exhaust, or the bank that sits further back
  // Where a valve stands in its bank, and how it leans.
  E.valveAt = (b, c, inn, n, count) => { const side = E.side(b), x = inn ? -side : side, z = E.zOf(c.row, inline ? 0 : c.bank); if (push && count === 1) { const most = 2 * (bore / 2 - d.zsep - 0.0012); return { x: -side * bore * 0.02, z: z + (inn ? -d.zsep : d.zsep), lean: side * va, most: Math.min(most, inn ? 1 : 1) }; } const zs = count > 1 ? bore * 0.46 : 0, dia = (inn ? h.intakeValve : h.exhaustValve) * mm; return { x: x * bore * 0.21, z: z + (count > 1 ? (n / (count - 1) - 0.5) * zs : 0), lean: -x * (push ? 0.12 : va), most: Math.min(count > 1 ? zs / Math.max(1, count - 1) - 0.001 : 1, bore * 0.415, dia) }; };
  E.style = { coil: M.plastic, injector: M.plastic, rail: M.machined, boot: M.anodised, wire: M.wire, hose: M.silicone, valve: M.paint };

  buildBottom(E); const banks = E.banks = buildTop(E); d.y1 = Math.max(...banks.map((bk) => V(0, bk.cy, 0).applyAxisAngle(AZ, -bk.t).y));
  // Where a port meets its manifold, and which way it looks.
  const port = E.port = (bk, c, inn) => { const x = inn ? -bk.side : bk.side; return { p: V(x * d.face, bk.portY, bk.portZ(c, inn)).applyAxisAngle(AZ, -bk.t), d: V(x, 0, 0).applyAxisAngle(AZ, -bk.t) }; };
  buildDrive(E);
  const mech = s.fuel.injection === 'mech', diesel = s.fuel.type === 'diesel';
  if (push && !diesel && (s.intake.type === 'carb' || mech) && rows > 1) K.as('distributor', () => { // at the back, driven by the camshaft
    const y0 = d.camY ? d.valley + 0.01 : 0, z = -len / 2 + 0.013; if (!d.camY) return; const y1 = Math.max(...banks.map((bk) => V(-bk.side * d.hw / 2, bk.cy, 0).applyAxisAngle(AZ, -bk.t).y)) - 0.01, l = y1 - y0; K.add('ignition', K.disc(0.014, l, 0.001, 28), M.alu, g, V(0, y0 + l / 2, z)); K.add('ignition', K.lathe([[0, 0], [0.02, 0], [0.042, 0.018], [0.044, 0.022], [0.044, 0.04], [0, 0.04]], 44), M.alu, g, V(0, y1 - 0.001, z)); K.add('ignition', K.lathe([[0, 0], [0.0445, 0], [0.046, 0.003], [0.046, 0.022], [0.04, 0.034], [0.026, 0.04], [0, 0.04]], 44), M.redCap, g, V(0, y1 + 0.0395, z)); const top = y1 + 0.0795, list = [];
    for (let i = 0; i <= N; i++) { const a = i / N * PI * 2 + PI / N, x = i < N ? Math.sin(a) * 0.031 : 0, q = i < N ? Math.cos(a) * 0.031 : 0; K.add('ignition', K.disc(0.0062, 0.026, 0.001, 18), i < N ? M.redCap : M.redCap, g, V(x, top + 0.003, z + q)); K.add('ignition', K.disc(0.0072, 0.02, 0.0015, 18), M.rubber, g, V(x, top + 0.0225, z + q)); if (i < N) list.push(V(x, top + 0.03, z + q)); }
    E.dist = { at: (side, i) => list.filter((p) => Math.sign(p.x) === side || Math.abs(p.x) < 1e-6).sort((a, b) => Math.abs(b.x) - Math.abs(a.x) || a.z - b.z)[i] || list[i] };
  });
  const air = buildAir(E), I = E.cone; void I;
  const pipes = buildPipes(E, air, fit); extras();
  K.done(); if (!raw) K.merge((o) => o.userData.part === 'exhaust' && fit);

  // The dipstick, last: it takes whatever room is left.
  function extras() {
    if (N <= 2 || flat) return; K.as('dipstick', () => {
      const R = new Room(V(-0.6, -0.2, -len / 2 - 0.05), V(0.6, 0.7, len / 2 + 0.05), 0.012).add(g), side = E.quiet; let best = null; for (const z of [-0.12, 0.02, 0.1, -0.2, 0.16, 0.24, -0.27]) for (const q of inline ? [side] : [side, -side]) { const a = V(q * (cw + 0.012), d.ys + 0.026, z * len / 0.5), f = Math.min(R.free(a.clone().add(V(q * 0.03, 0.02, 0))), R.free(a.clone().add(V(q * 0.045, 0.06, 0))), R.free(a.clone().add(V(q * 0.016, 0.004, 0))) + 0.012); if (d.mounts.some((m) => Math.sign(m.x) === q && Math.abs(m.z - a.z) < 0.062) || (q === E.quiet && a.z < -len / 2 + 0.185)) continue; if (!best || f > best.f + 0.003) best = { f, a, q }; } if (!best) return;
      const { a, q } = best, bk = banks.find((e) => e.side === (inline ? -q : q)) || banks[0], x = inline ? q : bk.side; let top = null; for (const z of [a.z, a.z - 0.05, a.z + 0.05, -len / 2 + 0.03, len / 2 - 0.05]) for (const o of [0.03, 0.045, 0.065]) { const p = V(x * (d.hw / 2 + o), bk.cy + 0.03, z).applyAxisAngle(AZ, -bk.t), f = Math.min(0.016, R.free(p)) - Math.abs(z - a.z) * 0.02 - o * 0.05; if (!top || f > top.f) top = { f, p }; }
      const w = R.way(a, V(q, 0.35, 0).normalize(), top.p, UP, 0.0052, { gap: 0.006, lead: 0.014, bend: 0.03 }); if (R.clear(w, 0.0055, 0.06, 1) < -0.004) return; K.add('block', K.tube(w, 0.005, 60, 12), M.steel); const o = new THREE.Group(); o.position.copy(top.p); g.add(o); K.add('block', K.disc(0.0072, 0.012, 0.001, 18), M.steel, o, V(0, 0.003, 0)); const loop = new THREE.TorusGeometry(0.0115, 0.0024, 10, 28); K.add('block', loop, M.yellow, o, V(0, 0.0215, 0)); void bent;
    });
  }

  // ---- what moves
  const turns = { r, rod, crown, moving: E.moving, inC: 360 + h.lobeSeparation - h.camAdvance, exC: 360 - h.lobeSeparation - h.camAdvance, inD: h.intakeDuration, inL: h.intakeLift, exD: h.exhaustDuration, exL: h.exhaustLift }, update = turner(turns);
  update(0, null);
  const { tips, routed, joined, turboSpots, mid, floor } = pipes, T = tips.length ? tips : [{ p: V(0, 0, -2), d: V(0, 0, -1), r: 0.03 }], left = T.filter((t) => t.p.x > 0.01), right = T.filter((t) => t.p.x < -0.01), mean = (l) => l.reduce((a, t) => a.add(t.p), V()).multiplyScalar(1 / l.length), topY = Math.max(...banks.map((b) => (b.y0 + headH) * Math.cos(b.t)));
  return { group: g, parts: K.parts, update, turns, tips, routed, joined, mounts: d.mounts, low: d.panLow, seats: banks.map((bk) => { const l = bk.mine.map((c) => port(bk, c, false).p); return { side: bk.side, x: Math.abs(l[0].x), y: l[0].y, front: Math.max(...l.map((p) => p.z)), back: Math.min(...l.map((p) => p.z)), low: fit ? fit.under + 0.22 : floor }; }), len, topY, height: deck + headH, cut: inline ? { n: V(-1, 0, 0), d: 0 } : flat ? { n: V(0, -1, 0), d: 0 } : { n: V(-Math.cos(half), Math.sin(half), 0), d: 0 },
    places: { exhaustL: left.length ? mean(left) : mean(T), exhaustR: right.length ? mean(right) : mean(T), intake: air.inlet, mech: V(0, 0.15, 0), pipe: mid || V(0, mean(T).y, mean(T).z * 0.5), boost: turboSpots[0] || air.blowerAt || air.inlet }, litres: displacement(s) * 1000 };
}

// What moves, from the numbers in turns: the window can do this with an engine that was built somewhere else (ship3d.js).
export function turner(q) {
  if (q.two) return turnerTwo(q); const { r, rod, crown, moving, inC, exC, inD, inL, exD, exL } = q;
  const crank = moving.crank, wrap = (a) => ((a % 720) + 720) % 720;
  const liftOf = (phi, c, dur, mx) => { let q = phi - c; q -= 720 * Math.round(q / 720); const x = q / (dur / 2); return Math.abs(x) < 1 ? mx * mm * (1 - x * x) ** 2.3 : 0; };
  return (deg, t) => {
    const a = deg * RAD; crank.rotation.z = -a; for (const c of moving.cams) c.o.rotation.z = -a / 2;
    const tops = [];
    for (const m of moving.pistons) { const q = a + m.pin - m.tilt, sn = Math.sin(q) * r, cs = Math.cos(q) * r, y = cs + Math.sqrt(rod * rod - sn * sn); m.p.position.y = y; m.R.position.set(sn, cs, m.z); m.R.rotation.z = Math.atan2(sn, y - cs); tops[m.i] = y + crown; }
    for (const v of moving.valves) { const phi = wrap(deg - v.fire), l = v.kind === 'in' ? liftOf(phi, inC, inD, inL) : liftOf(phi, exC, exD, exL); v.inner.position.y = -l; v.sp.position.y = v.base; v.sp.scale.y = Math.max(0.004, v.stem - v.base - l); if (v.arm) { v.rod.position.y = l * v.up; v.arm.rotation.z = l * v.turn; } }
    for (const p of moving.spin) p.o.rotation.z = -a * p.ratio;
    if (moving.flap) moving.flap.rotation.x = PI / 2 - (t?.throttle ?? 0) * 1.4 - 0.06;
    for (const w of moving.turbos || []) w.rotation.z -= Math.min(2.2, (t?.shaft || 0) / 60000);
    for (const f of moving.glow) { const c = t?.cyl?.[f.i], T = c ? c[1] : 0, k = THREE.MathUtils.clamp((T - 900) / 1700, 0, 1), top = tops[f.i]; f.o.visible = k > 0.02; if (!f.o.visible) continue; const hh = Math.max(0.004, f.top - top); f.o.scale.y = hh; f.o.position.y = top + hh / 2; f.o.material.opacity = 0.16 + 0.75 * k * k; f.o.material.color.setRGB(3.2 * k + 0.4, 1.15 * k * k + 0.05, 0.28 * k ** 4 + 0.01); }
  };
}
