// The engine as one sees it, built from the same numbers that make its sound. Metres, crank along z, front of the engine towards +z.
import { hasTurbo, hasBlower } from '../core/boost.js';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { buildFuel } from './fuel3d.js';
import { layout, displacement } from '../core/spec.js';
import { isTwo } from '../core/two.js';
import { buildTwo } from './two3d.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z), PI = Math.PI, RAD = PI / 180, mm = 1e-3;

class Bent extends THREE.CatmullRomCurve3 { constructor(p) { super(p, false, 'centripetal'); this.arcLengthDivisions = 60; } }

// Every surface gets the same grain size, whatever the shape: 9 cm of metal for each repeat.
function boxUV(geo) {
  const p = geo.attributes.position, n = geo.attributes.normal, k = 1 / 0.09; if (!n) return; const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { const x = Math.abs(n.getX(i)), y = Math.abs(n.getY(i)), z = Math.abs(n.getZ(i)); uv[i * 2] = (x > y && x > z ? p.getZ(i) : p.getX(i)) * k; uv[i * 2 + 1] = (y >= x && y > z ? p.getZ(i) : p.getY(i)) * k; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

// fit: a car around it (fit3d.js), or nothing: then the exhaust runs straight back.
export function buildEngine(s, mats, fit = null) {
  if (isTwo(s)) return buildTwo(s, mats, fit);
  const { M, shell } = mats, g = new THREE.Group(), L = layout(s), B = s.block, N = B.cylinders, inline = B.layout === 'I', flat = B.layout === 'F';
  const bore = B.bore * mm, r = B.stroke * mm / 2, rod = B.rod * mm, pitch = bore * 1.2 + 0.006, rows = inline ? N : N / 2, off = inline ? 0 : Math.min(0.024, bore * 0.24);
  const blockMat = B.material === 'iron' ? shell.iron : shell.alu, deck = r + rod + bore * 0.42, len = rows * pitch + 0.05 + off, headH = bore * 0.95 + s.head.intakeLift * mm * 1.4, wide = bore * 1.34;
  const zOf = (row, bank) => ((rows - 1) / 2 - row) * pitch + (bank ? -off / 2 : off / 2);
  const parts = {}, moving = { pistons: [], rods: [], valves: [], glow: [], cams: [], spin: [], sparks: [] };
  const add = (part, geo, mat, parent = g, pos, rot) => { if (mat.normalMap && !mat.vertexColors) boxUV(geo); const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; m.userData.part = part; if (pos) m.position.copy(pos); if (rot) m.rotation.set(...rot); parent.add(m); (parts[part] ||= []).push(m); return m; };
  const box = (w, h, d, rad = 0.008) => new RoundedBoxGeometry(w, h, d, 3, Math.min(rad, w / 2.2, h / 2.2, d / 2.2)), cyl = (a, b, h, n = 40, open = false) => new THREE.CylinderGeometry(a, b, h, n, 1, open);
  const lathe = (pts, n = 48) => new THREE.LatheGeometry(pts.map(([x, y]) => new THREE.Vector2(x, y)), n);
  const tube = (pts, rad, seg = 48, n = 20) => new THREE.TubeGeometry(pts instanceof THREE.Curve ? pts : new Bent(pts), seg, rad, n);
  const extrude = (pts, depth, bevel = 0.006) => { const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))); const e = new THREE.ExtrudeGeometry(sh, { depth: depth - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 16 }); e.translate(0, 0, -depth / 2 + bevel); return e; };
  const bolts = (part, list, size = 0.007, mat = M.steel, parent = g) => { if (!list.length) return; const m = new THREE.InstancedMesh(cyl(size, size, size * 1.1, 6), mat, list.length), o = new THREE.Object3D(); list.forEach(([p, n], i) => { o.position.copy(p); o.quaternion.setFromUnitVectors(V(0, 1, 0), n); o.updateMatrix(); m.setMatrixAt(i, o.matrix); }); m.castShadow = true; m.userData.part = part; parent.add(m); };

  // ---- crankcase and banks
  const half = B.bankAngle / 2 * RAD, tilts = inline ? [0] : flat ? [90 * RAD, -90 * RAD] : L.right ? [-half, half] : [half, -half], push = s.head.train === 'push';
  const cw = r + 0.045, skirt = -(r + 0.05);
  const caseTop = inline ? r + rod * 0.35 : flat ? cw : (r + rod * 0.42) * Math.cos(half) + 0.02;
  const cx = inline ? wide / 2 : flat ? cw * 0.9 : Math.max(cw, (r + rod * 0.42) * Math.sin(half) + wide * 0.36 * Math.cos(half));
  add('block', extrude([[-cw * 1.02, skirt], [cw * 1.02, skirt], [cw * 1.16, skirt + 0.03], [cw * 1.16, 0.015], [cx, caseTop], [-cx, caseTop], [-cw * 1.16, 0.015], [-cw * 1.16, skirt + 0.03]], len), blockMat);
  for (let i = 0; i <= rows; i++) for (const x of [-1, 1]) add('block', box(0.016, Math.abs(skirt) + 0.01, 0.012, 0.004), blockMat, g, V(x * cw * 1.17, skirt / 2 + 0.008, (i - rows / 2) * pitch * 0.96));
  const pan = add('block', extrude([[-cw * 0.98, 0], [cw * 0.98, 0], [cw * 0.86, -0.075], [cw * 0.6, -0.115], [-cw * 0.6, -0.115], [-cw * 0.86, -0.075]], len * 0.97), shell.dark, g, V(0, skirt - 0.008, 0));
  add('block', box(cw * 2.16, 0.012, len + 0.006, 0.004), shell.machined, g, V(0, skirt - 0.003, 0));
  bolts('block', Array.from({ length: rows * 4 }, (_, i) => [V((i & 1 ? 1 : -1) * cw * 1.05, skirt + 0.005, ((i >> 1) - rows + 0.5) * len / (rows * 2.1)), V(0, 1, 0)]), 0.006);
  add('block', cyl(0.045, 0.045, 0.1), M.paint, g, V(-cw * 1.25, skirt - 0.01, len / 2 - 0.09), [0, 0, PI / 2.6]); // oil filter
  const cover = len / 2 + 0.028;
  add('block', extrude([[-cw * 1.05, skirt], [cw * 1.05, skirt], [cw * 1.12, 0.02], [cx * 0.94, caseTop * 0.98], [-cx * 0.94, caseTop * 0.98], [-cw * 1.12, 0.02]], 0.05, 0.01), shell.alu, g, V(0, 0, cover)); // timing cover
  add('block', cyl(r + 0.115, r + 0.115, 0.03, 72), shell.alu, g, V(0, 0.01, -len / 2 - 0.02), [PI / 2, 0, 0]);
  add('block', lathe([[r + 0.118, 0], [r + 0.13, 0.03], [r + 0.13, 0.05], [r + 0.112, 0.055], [r + 0.112, 0.012], [r + 0.11, 0]], 72), shell.alu, g, V(0, 0.01, -len / 2 - 0.035), [-PI / 2, 0, 0]);

  const banks = tilts.map((t, b) => {
    const k = new THREE.Group(); k.rotation.z = -t; g.add(k); const mine = L.cyl.map((c, i) => ({ ...c, i })).filter((c) => (inline ? 0 : c.bank) === b), low = inline ? 0 : flat ? cw * 0.7 : r + rod * 0.3, zc = b ? -off / 2 : off / 2, side = (b ? -1 : 1) * (L.right ? -1 : 1); // side: where the exhaust leaves
    const lb = rows * pitch + 0.03;
    // The bank is a row of open bores.
    const sh = new THREE.Shape(); const w = wide / 2, l = lb / 2, q = 0.012; sh.moveTo(-w + q, -l); sh.lineTo(w - q, -l); sh.quadraticCurveTo(w, -l, w, -l + q); sh.lineTo(w, l - q); sh.quadraticCurveTo(w, l, w - q, l); sh.lineTo(-w + q, l); sh.quadraticCurveTo(-w, l, -w, l - q); sh.lineTo(-w, -l + q); sh.quadraticCurveTo(-w, -l, -w + q, -l);
    for (const c of mine) { const h = new THREE.Path(); h.absarc(0, -(zOf(c.row, b) - zc), bore / 2, 0, PI * 2); sh.holes.push(h); }
    const jug = new THREE.ExtrudeGeometry(sh, { depth: deck - low, bevelEnabled: false, curveSegments: 40 }); jug.rotateX(-PI / 2); add('block', jug, blockMat, k, V(0, low, zc));
    for (const c of mine) for (const x of [-1, 1]) add('block', cyl(bore * 0.6, bore * 0.6, (deck - low) * 0.62, 32), blockMat, k, V(x * wide * 0.13, low + (deck - low) * 0.56, zOf(c.row, b)));
    add('head', box(wide * 1.02, 0.004, lb * 1.004, 0.001), M.copper, k, V(0, deck + 0.002, zc)).material = shell.dark;
    // Head: a box with chambers cut in is only seen from inside, so walls and roof are enough.
    const hw = wide * 1.12, y0 = deck + 0.004, wall = 0.011;
    for (const x of [-1, 1]) add('head', box(wall, headH, lb, 0.004), blockMat === shell.iron ? shell.iron : shell.alu, k, V(x * (hw / 2 - wall / 2), y0 + headH / 2, zc));
    for (const z of [-1, 1]) add('head', box(hw, headH, wall, 0.004), blockMat, k, V(0, y0 + headH / 2, zc + z * (lb / 2 - wall / 2)));
    for (const c of mine) { const roof = lathe([[bore * 0.5, 0], [bore * 0.44, bore * 0.09], [bore * 0.2, bore * 0.2], [0.001, bore * 0.225]], 40); add('head', roof, shell.machined, k, V(0, y0, zOf(c.row, b))); }
    add('head', box(hw * 0.98, 0.012, lb * 0.99, 0.003), blockMat, k, V(0, y0 + bore * 0.36, zc));
    const cy = y0 + headH; // valve cover
    const cov = extrude([[-hw * 0.52, 0], [hw * 0.52, 0], [hw * 0.52, 0.012], [hw * 0.46, 0.05], [hw * 0.3, 0.072], [-hw * 0.3, 0.072], [-hw * 0.46, 0.05], [-hw * 0.52, 0.012]], lb * 1.01, 0.007); add('head', cov, shell.paint, k, V(0, cy, zc));
    for (let i = 0; i < 7; i++) add('head', box(0.006, 0.006, lb * 0.86, 0.002), shell.machined, k, V((i - 3) * hw * 0.082, cy + 0.08, zc));
    bolts('head', Array.from({ length: (rows + 1) * 2 }, (_, i) => [V((i & 1 ? 1 : -1) * hw * 0.5, cy + 0.022, zc + ((i >> 1) / rows - 0.5) * lb * 0.94), V(0, 1, 0)]), 0.0062, M.chrome, k);
    add('head', cyl(0.022, 0.024, 0.024, 28), shell.plastic, k, V(hw * 0.26 * (b ? 1 : -1), cy + 0.088, zc + lb * 0.38));

    // Camshafts and valves.
    const h = s.head, single = h.intakeValves === 1, va = (single ? 9 : 17) * RAD, camY = y0 + headH - 0.012, xs = [[-side, h.intakeValves, h.intakeValve * mm, 'in'], [side, h.exhaustValves, h.exhaustValve * mm, 'ex']];
    for (const [x, count, dia, kind] of xs) {
      const cam = push ? null : new THREE.Group(); if (cam) { cam.position.set(x * bore * 0.36, camY, zc); k.add(cam); moving.cams.push({ o: cam, sign: 1 }); } if (cam) add('valves', cyl(0.0115, 0.0115, lb * 0.97, 24), M.steel, cam, null, [PI / 2, 0, 0]);
      for (const c of mine) for (let n = 0; n < count; n++) {
        const z = zOf(c.row, b) + (count > 1 ? (n / (count - 1) - 0.5) * bore * 0.46 : 0), v = new THREE.Group(), y = y0 + bore * 0.11; v.position.set(x * bore * (single ? 0.2 : 0.21), y, z); v.rotation.z = -x * va; k.add(v);
        const stem = headH - bore * 0.11 - 0.045, inner = new THREE.Group(); v.add(inner);
        add('valves', lathe([[0.001, 0], [dia / 2, 0], [dia / 2, 0.0022], [dia * 0.3, dia * 0.12], [0.0034, dia * 0.42], [0.003, stem], [0.001, stem]], 28), kind === 'in' ? M.steel : M.hot, inner);
        const coil = new THREE.Curve(); coil.getPoint = (t) => V(Math.cos(t * PI * 11) * 0.0125, t, Math.sin(t * PI * 11) * 0.0125); const sp = add('valves', new THREE.TubeGeometry(coil, 90, 0.0019, 6), M.brass, v); add('valves', cyl(0.0155, 0.0155, 0.007, 24), M.machined, inner, V(0, stem - 0.004, 0));
        moving.valves.push({ inner, sp, fire: c.fire, kind, stem, base: bore * 0.24, bank: b });
        if (push) { // the cam in the block lifts a rod, and the rocker on top turns that into a push on the valve
          const zp = z + (kind === 'in' ? -0.011 : 0.011), foot = V(-side * bore * 0.5, low + 0.02, zp), top = V(-side * bore * 0.6, y0 + headH - 0.02, zp), long = top.distanceTo(foot);
          const stick = new THREE.Group(); stick.position.copy(foot); stick.quaternion.setFromUnitVectors(V(0, 1, 0), top.clone().sub(foot).normalize()); k.add(stick); const rod = new THREE.Group(); stick.add(rod); add('valves', cyl(0.0042, 0.0042, long, 14), M.steel, rod, V(0, long / 2, 0)); add('valves', cyl(0.0105, 0.0105, 0.045, 24), M.machined, rod, V(0, -0.02, 0));
          const tip = V(v.position.x + x * Math.sin(va) * stem, y + Math.cos(va) * stem, z), arm = new THREE.Group(), mid = top.clone().lerp(tip, 0.4); arm.position.copy(mid); k.add(arm); const span = tip.x - top.x, bar = add('valves', box(Math.abs(span) + 0.012, 0.009, 0.013, 0.003), M.steel, arm, V(span * 0.1, 0.002, 0)); bar.rotation.z = Math.atan2(tip.y - top.y, span) + (span < 0 ? PI : 0); add('valves', cyl(0.009, 0.009, 0.022, 20), M.machined, arm, null, [PI / 2, 0, 0]);
          Object.assign(moving.valves.at(-1), { rod, arm, turn: -Math.sign(span) / Math.max(0.02, Math.abs(span) * 0.6), up: 0.4 / 0.6 }); continue;
        }
        const lobe = new THREE.Shape(); for (let a = 0; a <= 40; a++) { const an = a / 40 * PI * 2, d = Math.atan2(Math.sin(an), Math.cos(an)), R = 0.0165 + 0.95 * h[kind === 'in' ? 'intakeLift' : 'exhaustLift'] * mm * Math.max(0, 1 - (d / (0.25 * (kind === 'in' ? h.intakeDuration : h.exhaustDuration) * RAD * 1.08)) ** 2) ** 1.6; lobe[a ? 'lineTo' : 'moveTo'](Math.sin(an) * R, -Math.cos(an) * R); }
        const lg = new THREE.ExtrudeGeometry(lobe, { depth: 0.012, bevelEnabled: false }); lg.translate(0, 0, -0.006); const lm = add('valves', lg, M.machined, cam, V(0, 0, z - zc)); const mid = kind === 'in' ? 360 + h.lobeSeparation - h.camAdvance : 360 - h.lobeSeparation - h.camAdvance; lm.rotation.z = (c.fire + mid) / 2 * RAD;
      }
    }
    // Plugs, coils and the light of the flame.
    for (const c of mine) {
      const z = zOf(c.row, b); add('ignition', cyl(0.007, 0.007, headH * 0.7, 16), M.machined, k, V(0, y0 + bore * 0.22 + headH * 0.35, z)); add('ignition', box(0.03, 0.03, 0.042, 0.006), M.plastic, k, V(0, cy + 0.092, z)); add('ignition', cyl(0.011, 0.012, 0.03, 20), M.plastic, k, V(0, cy + 0.072, z));
      const flame = new THREE.Mesh(new THREE.CylinderGeometry(bore * 0.485, bore * 0.485, 1, 32), new THREE.MeshBasicMaterial({ color: 0xff7a22, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false })); flame.position.set(0, deck, z); k.add(flame); flame.visible = false; moving.glow.push({ o: flame, i: c.i, top: y0 + bore * 0.12 });
    }
    return { k, mine, side, zc, lb, hw, y0, cy, t };
  });

  if (push && !inline && !flat) { // the one camshaft, between the banks
    const cam = new THREE.Group(); cam.position.set(0, caseTop * 0.72, 0); g.add(cam); moving.cams.push({ o: cam }); add('valves', cyl(0.019, 0.019, len * 0.96, 32), M.steel, cam, null, [PI / 2, 0, 0]);
    for (const c of L.cyl) for (const j of [-1, 1]) { const e = add('valves', cyl(0.023, 0.023, 0.012, 32), M.machined, cam, V(0, 0, zOf(c.row, c.bank) + j * 0.011), [PI / 2, 0, 0]), a = (c.fire + (j < 0 ? 470 : 250)) / 2 * RAD + tilts[c.bank]; e.position.x = Math.sin(a) * 0.006; e.position.y = -Math.cos(a) * 0.006; }
  }

  // ---- crank, rods, pistons
  const crank = new THREE.Group(); g.add(crank); moving.crank = crank;
  const mainR = Math.max(0.022, bore * 0.32), pinR = Math.max(0.018, bore * 0.25), webT = Math.min(0.018, pitch * 0.16);
  add('crank', cyl(mainR, mainR, len + 0.1, 40), M.steel, crank, V(0, 0, 0.02), [PI / 2, 0, 0]).scale.set(0.82, 1, 0.82);
  for (let row = 0; row < rows; row++) {
    const cs = L.cyl.filter((c) => c.row === row), zs = cs.map((c) => zOf(row, c.bank)), a = cs[0].pin * RAD, zm = zs.reduce((x, y) => x + y, 0) / zs.length;
    for (const [j, c] of cs.entries()) add('crank', cyl(pinR, pinR, Math.max(off, 0.026) + 0.004, 32), M.machined, crank, V(Math.sin(c.pin * RAD) * r, Math.cos(c.pin * RAD) * r, zs[j]), [PI / 2, 0, 0]);
    const w = new THREE.Shape(); const R1 = pinR * 1.35, R2 = r + pinR * 1.25; w.absarc(0, r, R1, 0, PI, false); w.lineTo(-mainR * 1.15, 0); w.absarc(0, 0, R2, PI * 1.08, PI * 1.92, false); w.lineTo(mainR * 1.15, 0); w.lineTo(R1, r);
    for (const z of [-1, 1]) { const e = new THREE.ExtrudeGeometry(w, { depth: webT - 0.004, bevelEnabled: true, bevelSize: 0.002, bevelThickness: 0.002, bevelSegments: 2, curveSegments: 24 }); e.translate(0, 0, -webT / 2); const m = add('crank', e, M.steel, crank, V(0, 0, zm + z * (off + Math.max(off, 0.026)) * 0.5 + z * webT * 0.75)); m.rotation.z = -a; }
  }
  const crown = bore * 0.42, rodW = Math.max(0.014, off * 0.8);
  for (const [i, c] of L.cyl.entries()) {
    const b = inline ? 0 : c.bank, k = banks[b].k, z = zOf(c.row, b), p = new THREE.Group(); k.add(p); p.position.z = z;
    const br = bore / 2 - 0.0006; add('pistons', lathe([[0.001, crown - 0.004], [br * 0.6, crown - 0.004], [br * 0.8, crown], [br, crown], [br, crown - 0.006], [br * 0.965, crown - 0.006], [br * 0.965, crown - 0.0085], [br, crown - 0.0085], [br, crown - 0.014], [br * 0.965, crown - 0.014], [br * 0.965, crown - 0.0165], [br, crown - 0.0165], [br, crown - 0.022], [br * 0.965, crown - 0.022], [br * 0.965, crown - 0.026], [br, crown - 0.026], [br, -bore * 0.16], [br * 0.93, -bore * 0.16], [br * 0.9, crown - 0.03], [0.001, crown - 0.012]], 48), M.piston, p);
    for (const y of [0.0072, 0.0152, 0.024]) add('pistons', new THREE.TorusGeometry(br * 0.992, 0.0011, 6, 48), M.ring, p, V(0, crown - y, 0), [PI / 2, 0, 0]);
    add('pistons', cyl(bore * 0.115, bore * 0.115, bore * 0.82, 24), M.chrome, p, null, [PI / 2, 0, 0]);
    const R = new THREE.Group(); k.add(R); add('rods', new THREE.TorusGeometry(pinR * 1.22, pinR * 0.24, 12, 36), M.steel, R).scale.z = rodW / (pinR * 0.42); add('rods', new THREE.TorusGeometry(bore * 0.15, bore * 0.04, 12, 28), M.steel, R, V(0, rod, 0)).scale.z = rodW / (bore * 0.08) * 0.9;
    const beam = extrude([[-pinR * 0.8, pinR * 1.2], [pinR * 0.8, pinR * 1.2], [bore * 0.085, rod - bore * 0.15], [-bore * 0.085, rod - bore * 0.15]], rodW * 0.72, 0.002); add('rods', beam, M.steel, R); add('rods', extrude([[-pinR * 0.45, pinR * 1.6], [pinR * 0.45, pinR * 1.6], [bore * 0.04, rod - bore * 0.2], [-bore * 0.04, rod - bore * 0.2]], rodW * 0.8, 0.001), M.dark, R);
    moving.pistons.push({ p, R, pin: c.pin * RAD, tilt: tilts[b], z, i });
  }
  const fly = new THREE.Group(); crank.add(fly); const fr = r + 0.1; add('crank', cyl(fr, fr, 0.022, 72), M.machined, fly, V(0, 0, -len / 2 - 0.045), [PI / 2, 0, 0]);
  { const teeth = 90, t = new THREE.InstancedMesh(new THREE.BoxGeometry(0.0042, 0.008, 0.012), M.steel, teeth), o = new THREE.Object3D(); for (let i = 0; i < teeth; i++) { const a = i / teeth * PI * 2; o.position.set(Math.cos(a) * (fr + 0.003), Math.sin(a) * (fr + 0.003), -len / 2 - 0.045); o.rotation.z = a - PI / 2; o.updateMatrix(); t.setMatrixAt(i, o.matrix); } t.userData.part = 'crank'; fly.add(t); }
  add('crank', cyl(0.05, 0.05, 0.02, 40), M.dark, fly, V(0, 0, -len / 2 - 0.065), [PI / 2, 0, 0]);

  // ---- belt drive at the front
  const zf = cover + 0.055, pulleys = [], pulley = (x, y, R, ratio) => { const o = new THREE.Group(); o.position.set(x, y, zf); g.add(o); add('front', lathe([[0.008, -0.011], [R * 0.86, -0.011], [R, -0.012], [R * 0.95, -0.006], [R * 0.95, 0.006], [R, 0.012], [R * 0.86, 0.011], [R * 0.8, 0.003], [R * 0.3, 0.003], [R * 0.24, 0.014], [0.001, 0.014]], 48), M.dark, o, null, [PI / 2, 0, 0]); for (let i = 0; i < 5; i++) { const a = i / 5 * PI * 2; add('front', cyl(R * 0.13, R * 0.13, 0.001, 20), M.hole, o, V(Math.cos(a) * R * 0.55, Math.sin(a) * R * 0.55, 0.0038), [PI / 2, 0, 0]); } moving.spin.push({ o, ratio }); pulleys.push({ x, y, R }); return o; };
  pulley(0, 0, 0.078, 1); pulley(cw * 1.7, 0.09, 0.034, 2.3); pulley(cw * 1.2, Math.max(0.2, caseTop * 0.95), 0.036, 2.2); pulley(0, Math.max(0.15, caseTop * 0.62), 0.062, 1.25); pulley(-cw * 1.35, 0.13, 0.05, 1.56);
  { // the belt: the outline around all pulleys
    const pts = []; for (const p of pulleys) for (let i = 0; i < 40; i++) pts.push([p.x + Math.cos(i / 40 * PI * 2) * (p.R + 0.002), p.y + Math.sin(i / 40 * PI * 2) * (p.R + 0.002)]); pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]); const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), hull = (q) => { const h = []; for (const p of q) { while (h.length > 1 && cr(h[h.length - 2], h[h.length - 1], p) <= 0) h.pop(); h.push(p); } h.pop(); return h; };
    const H = hull(pts).concat(hull(pts.slice().reverse())), pos = [], idx = []; H.forEach(([x, y], i) => { pos.push(x, y, zf - 0.009, x, y, zf + 0.009); const a = i * 2, b = ((i + 1) % H.length) * 2; idx.push(a, b, a + 1, a + 1, b, b + 1); }); const G = new THREE.BufferGeometry(); G.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); G.setIndex(idx); G.computeVertexNormals(); const m = add('front', G, M.belt.clone()); m.material.side = THREE.DoubleSide; }
  { const p = pulleys[1]; add('front', cyl(0.056, 0.056, 0.1, 36), M.alu, g, V(p.x, p.y, zf - 0.08), [PI / 2, 0, 0]); for (let i = 0; i < 12; i++) add('front', box(0.004, 0.02, 0.06, 0.001), M.dark, g, V(p.x + Math.cos(i / 6 * PI) * 0.053, p.y + Math.sin(i / 6 * PI) * 0.053, zf - 0.08), [0, 0, i / 6 * PI - PI / 2]); }

  // ---- intake
  const stacks = [], I = s.intake, rad = I.runnerDia * mm / 2, rl = Math.max(0.05, I.runnerLength * mm), topY = Math.max(...banks.map((b) => (b.y0 + headH) * Math.cos(b.t))) , port = (bk, c, inn) => { const x = (inn ? -bk.side : bk.side) * bk.hw / 2, y = bk.y0 + headH * 0.4, p = V(x, y, zOf(c.row, bk.mine === undefined ? 0 : (inline ? 0 : c.bank))); const d = V(inn ? -bk.side : bk.side, inn ? 0.55 : -0.1, 0).normalize(); p.applyAxisAngle(V(0, 0, 1), -bk.t); d.applyAxisAngle(V(0, 0, 1), -bk.t); return { p, d }; };
  const blown = hasBlower(s), lobes = ['roots', 'screw', 'twin'].includes(s.boost.type), turbo = hasTurbo(s); let inlet = V(0, topY + 0.12, len / 2 + 0.1), blowerAt = null;
  if (I.type === 'itb') {
    for (const bk of banks) for (const c of bk.mine) {
      const { p, d } = port(bk, c, true), up = V(0, 1, 0), e = p.clone().addScaledVector(d, rl * 0.45).addScaledVector(up, rl * 0.42); add('intake', tube([p.clone().addScaledVector(d, -0.01), p.clone().addScaledVector(d, rl * 0.2), e], rad, 24), M.alu); const dir = e.clone().sub(p.clone().addScaledVector(d, rl * 0.2)).normalize(), q = new THREE.Quaternion().setFromUnitVectors(up, dir);
      const tb = add('intake', cyl(rad * 1.18, rad * 1.18, 0.034, 32), M.machined, g, e); tb.quaternion.copy(q); const horn = add('intake', lathe([[rad, 0], [rad, rl * 0.1 + 0.02], [rad * 1.15, rl * 0.1 + 0.04], [rad * 1.55, rl * 0.1 + 0.055], [rad * 1.6, rl * 0.1 + 0.052], [rad * 1.2, rl * 0.1 + 0.036], [rad * 1.05, 0]], 40), M.carbon, g, e.clone().addScaledVector(dir, 0.016)); horn.material.side = THREE.DoubleSide; horn.quaternion.copy(q); inlet = V(0, e.y + 0.08, 0); stacks.push({ p: e.clone().addScaledVector(dir, rl * 0.1 + 0.03), dir, bank: bk });
    }
  } else {
    const vol = I.plenum * 1e-3, carb = I.type === 'carb', pl = Math.min(len * 0.98, Math.max(len * 0.55, Math.cbrt(vol) * 1.8)), pr = Math.max(rad * 1.25, Math.min(0.13, Math.sqrt(vol / pl / PI))), py = topY + (inline ? -0.02 : 0.05) + pr + (lobes && !inline ? -0.06 : 0) + Math.min(0.13, rl * 0.16), px = inline ? -(wide * 0.75 + Math.min(0.24, rl * 0.42)) : 0;
    if (carb) { add('intake', box(pr * 1.9, pr * 0.9, pl * 0.9, 0.02), M.alu, g, V(px, py - pr * 0.4, 0)); }
    else { const pg = lathe([[0.001, -pl / 2 - pr * 0.45], [pr * 0.7, -pl / 2 - pr * 0.35], [pr * 0.96, -pl / 2], [pr, -pl / 2 + 0.03], [pr, pl / 2 - 0.03], [pr * 0.96, pl / 2], [pr * 0.7, pl / 2 + pr * 0.35], [0.001, pl / 2 + pr * 0.45]], 48); const m = add('intake', pg, M.alu, g, V(px, py, 0), [PI / 2, 0, 0]); m.scale.set(1.2, 1, 0.92); for (let i = 0; i < Math.round(pl / 0.05); i++) add('intake', new THREE.TorusGeometry(pr * 1.005, 0.0028, 8, 48), M.alu, g, V(px, py, (i + 0.5) * 0.05 - pl / 2)).scale.set(1.2, 0.92, 1); }
    for (const bk of banks) for (const c of bk.mine) {
      const { p, d } = port(bk, c, true), z = p.z * Math.min(1, pl / len * 1.02), end = inline ? V(px + pr * 0.6, py - pr * 0.1, z) : V(px - bk.side * -1 * pr * (carb ? 0.6 : 0.95) * (carb ? 1 : -1), py - (carb ? pr * 0.4 : 0), z), arc = inline ? [p.clone().addScaledVector(d, -0.01), p.clone().addScaledVector(d, 0.05), V((p.x + end.x) / 2, Math.max(p.y, end.y) + rl * 0.13, z), end] : [p.clone().addScaledVector(d, -0.01), p.clone().addScaledVector(d, 0.045 + rl * 0.05), V(end.x * (carb ? 1.05 : 1.45), (p.y + end.y) / 2 + rl * 0.06, z), end];
      add('intake', tube(arc, rad, 36), M.alu); const f = add('intake', box(rad * 2.7, 0.012, rad * 2.9, 0.004), M.machined, g, p); f.quaternion.setFromUnitVectors(V(0, 1, 0), d);
    }
    const tr = I.throttle * mm / 2; inlet = V(px, py, pl / 2 + pr * 0.4);
    if (carb) {
      let top = py + pr * 0.05;
      if (lobes) top += 0.22;
      add('intake', box(0.12, 0.075, 0.15, 0.012), M.brass, g, V(px, top + 0.045, 0)); add('intake', cyl(0.045, 0.04, 0.04, 28), M.machined, g, V(px, top + 0.1, 0.03)); inlet = V(px, top + 0.18, 0);
      const ar = 0.11 + I.openness * 0.07; if (!blown) { add('intake', cyl(ar, ar, 0.05, 64), I.openness > 0.5 ? M.wire : M.plastic, g, V(px, top + 0.145, 0)); add('intake', cyl(ar * 1.03, ar * 1.03, 0.01, 64), M.chrome, g, V(px, top + 0.175, 0)); add('intake', cyl(ar * 1.03, ar * 1.03, 0.008, 64), M.chrome, g, V(px, top + 0.118, 0)); add('intake', cyl(0.012, 0.012, 0.02, 6), M.chrome, g, V(px, top + 0.187, 0)); }
    } else if (!lobes) {
      add('intake', cyl(tr * 1.22, tr * 1.22, 0.055, 40), M.machined, g, V(px, py, pl / 2 + pr * 0.45 + 0.03), [PI / 2, 0, 0]); const flap = add('intake', cyl(tr * 0.99, tr * 0.99, 0.002, 40), M.brass, g, V(px, py, pl / 2 + pr * 0.45 + 0.05), [PI / 2, 0, 0]); moving.flap = flap;
      const o = V(px, py, pl / 2 + pr * 0.45 + 0.055);
      if (!turbo && !blown) { const bend = V(px + (inline ? 0.02 : -0.06), py + 0.02, o.z + 0.12), box_ = V(px + (inline ? -0.12 : -0.27), py - 0.04, o.z + 0.13); add('intake', tube([o, o.clone().add(V(0, 0, 0.06)), bend, box_], tr * 1.1, 40), M.rubber); if (I.openness > 0.5) { const cone = add('intake', cyl(tr * 1.25, tr * 1.9, 0.16, 48), M.wire, g, box_.clone().add(V(-0.09, 0, 0.005)), [0, 0, PI / 2]); add('intake', cyl(tr * 1.0, tr * 1.27, 0.02, 48), M.chrome, cone, V(0, 0.09, 0)); for (let i = 0; i < 26; i++) add('intake', box(0.004, 0.158, 0.006, 0.001), M.rubber, cone, V(Math.cos(i / 13 * PI) * tr * 1.58, 0, Math.sin(i / 13 * PI) * tr * 1.58)).rotation.z = 0; } else add('intake', box(0.2, 0.15, 0.2, 0.03), M.plastic, g, box_.clone().add(V(-0.09, 0, 0))); inlet = box_; }
      moving.throttleMouth = o;
    }
    if (lobes) { const y = py + pr * (carb ? 0.05 : 0.6) + 0.1; const c = add('boost', extrude([[-0.12, -0.075], [0.12, -0.075], [0.14, -0.02], [0.115, 0.06], [0.055, 0.085], [-0.055, 0.085], [-0.115, 0.06], [-0.14, -0.02]], Math.min(0.5, len * 0.85, s.boost.case > 0 ? 0.2 + s.boost.case * 0.035 : 1), 0.01), s.boost.type === 'screw' ? M.alu : M.machined, g, V(px, y, -0.01)); for (let i = 0; i < 9; i++) add('boost', box(0.262, 0.012, 0.006, 0.002), M.machined, g, V(px, y - 0.03 + i * 0.0001, (i - 4) * 0.045)); const pp = new THREE.Group(); pp.position.set(px, y, len / 2 + 0.07); g.add(pp); add('boost', cyl(0.062, 0.062, 0.07, 48), M.dark, pp, null, [PI / 2, 0, 0]); moving.spin.push({ o: pp, ratio: s.boost.pulley || 1.9 }); const lower = new THREE.Group(); lower.position.set(0, 0, zf + 0.06); g.add(lower); add('boost', cyl(0.09, 0.09, 0.07, 48), M.dark, lower, null, [PI / 2, 0, 0]); moving.spin.push({ o: lower, ratio: 1 }); const h = y; const bl = add('boost', box(0.004, h, 0.062, 0.001), M.belt, g, V(-0.078, h / 2, zf + 0.06)); bl.rotation.z = -0.028; add('boost', box(0.004, h, 0.062, 0.001), M.belt, g, V(0.078, h / 2, zf + 0.06)).rotation.z = 0.028; pp.position.z = zf + 0.06; add('boost', cyl(0.03, 0.03, 0.12, 24), M.machined, g, V(px, y, zf - 0.02), [PI / 2, 0, 0]); if (!carb) { const sc = add('boost', extrude([[-0.09, 0], [0.09, 0], [0.11, 0.09], [-0.11, 0.09]], 0.16, 0.012), M.paint, g, V(px, y + 0.09, 0.02)); for (let i = 0; i < 3; i++) add('boost', cyl(0.027, 0.027, 0.004, 24), M.hole, g, V(px + (i - 1) * 0.06, y + 0.135, 0.106), [PI / 2, 0, 0]); } inlet = V(px, y + 0.2, 0.1); }
  }

  if (s.boost.type === 'centrifugal' && inlet) {
    const R = s.boost.size * mm * 1.05, at = V(-(inline ? wide * 0.9 : 0.24), Math.max(0.16, topY * 0.72), zf + 0.02), T = new THREE.Group(); T.position.copy(at); g.add(T); const ps = Array.from({ length: 31 }, (_, i) => { const a = -i / 30 * PI * 1.9 + PI; return V(Math.cos(a) * R * (1 + 0.012 * i / 3), Math.sin(a) * R * (1 + 0.012 * i / 3), 0.075); });
    add('boost', tube(ps, R * 0.36, 80), M.machined, T); add('boost', cyl(R * 1.02, R * 1.02, R * 0.5, 48), M.machined, T, V(0, 0, 0.075), [PI / 2, 0, 0]); add('boost', cyl(R * 0.85, R * 0.95, 0.06, 40), M.alu, T, V(0, 0, 0.02), [PI / 2, 0, 0]); add('boost', cyl(R * 0.5, R * 0.55, 0.09, 40), M.silicone, T, V(0, 0, 0.15), [PI / 2, 0, 0]);
    const own = new THREE.Group(); own.position.set(at.x, at.y, zf + 0.0); g.add(own); add('boost', cyl(0.035, 0.035, 0.03, 40), M.dark, own, null, [PI / 2, 0, 0]); moving.spin.push({ o: own, ratio: 2.4 }); const low = new THREE.Group(); low.position.set(0, 0, zf); g.add(low); add('boost', cyl(0.085, 0.085, 0.03, 48), M.dark, low, null, [PI / 2, 0, 0]); moving.spin.push({ o: low, ratio: 1 });
    const l = Math.hypot(at.x, at.y), tilt = Math.atan2(-at.x, at.y); for (const q of [-1, 1]) { const b = add('boost', box(0.004, l, 0.026, 0.001), M.belt, g, V(at.x / 2 + q * 0.058 * Math.cos(tilt), at.y / 2 + q * 0.058 * Math.sin(tilt), zf)); b.rotation.z = tilt + q * Math.asin(0.05 / l) * -1; }
    if (moving.throttleMouth) { const to = moving.throttleMouth, out = at.clone().add(V(0, R * 1.1, 0.075)); add('boost', tube([out, out.clone().add(V(0.02, 0.08, 0.02)), V((at.x + to.x) / 2, Math.max(out.y, to.y) + 0.06, to.z + 0.1), V(to.x, to.y, to.z + 0.08), to], 0.034, 60), M.alu); } blowerAt = at.clone().add(V(0, 0, 0.1));
  }
  buildFuel(s, { g, M, add, box, cyl, tube, banks, port, len, runner: rad, stacks, mouth: moving.throttleMouth || inlet, rowZ: (c) => zOf(c.row, inline ? 0 : c.bank) });

  // ---- exhaust, as long as it really is
  const X = s.exhaust, prD = X.primaryDia * mm / 2, colR = X.collectorDia * mm / 2, pipeR = X.pipeDia * mm / 2, tips = [], hotCurves = [], uneven = (i) => 1 + X.unequal / 100 * (((i * 0.618 + 0.13) % 1) * 2 - 1), floor = -0.52;
  const turboSpots = []; let ends = [], way = null, routed = null, mid = null, twin_ = false;
  if (fit) { const reach = (list) => { const o = new THREE.Box3(), b = new THREE.Box3(); for (const k of list) for (const m of parts[k] || []) { m.updateWorldMatrix(true, false); m.geometry.computeBoundingBox(); o.union(b.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld)); } return o; }; fit.seat(-len / 2 - 0.02, reach(['block', 'front']).min.y, reach(['block', 'head', 'intake', 'fuel', 'ignition']).max.y); }
  const heat = (geo, from, to) => { const n = geo.attributes.position.count, col = new Float32Array(n * 3), uv = geo.attributes.uv, a = new THREE.Color(), stops = [[0, 0x6a4a3a], [0.1, 0x74507e], [0.2, 0x3f5fae], [0.34, 0x9a7ec0], [0.5, 0xd3a24e], [0.72, 0xd9cdb8], [1, 0xc9c8c4]]; for (let i = 0; i < n; i++) { const t = from + (to - from) * uv.getX(i); let k = 0; while (k < stops.length - 2 && stops[k + 1][0] < t) k++; a.set(stops[k][1]).lerp(new THREE.Color(stops[k + 1][1]), THREE.MathUtils.clamp((t - stops[k][0]) / (stops[k + 1][0] - stops[k][0]), 0, 1)); col.set([a.r, a.g, a.b], i * 3); } geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); return geo; };
  const flameAt = (p, d, rr) => { tips.push({ p: p.clone(), d: d.clone().normalize(), r: rr }); };
  const endTip = (p, d, rr, part = 'exhaust') => { const q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d.clone().normalize()); const m = add(part, lathe([[rr * 0.93, 0], [rr * 1.0, 0], [rr * 1.02, 0.12], [rr * 1.06, 0.128], [rr * 1.02, 0.134], [rr * 0.94, 0.128], [rr * 0.92, 0]], 48), M.chrome, g, p); m.quaternion.copy(q); const h = add(part, cyl(rr * 0.93, rr * 0.93, 0.002, 32), M.hole, g, p.clone().addScaledVector(d, 0.03)); h.quaternion.copy(q); flameAt(p.clone().addScaledVector(d, 0.13), d, rr); };
  const stretch = (a, da, b, db, want, side) => { // a pipe from a to b that is as long as asked: it swings out as far as it needs to
    let lo = 0, hi = 1.2, best; for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2, mid = a.clone().lerp(b, 0.45).add(fit ? V(side * m * 0.28, -m * 0.16, m * 0.7) : V(side * m * 0.75, -m * 0.12, m * 0.25)); best = new Bent([a.clone().addScaledVector(da, -0.015), a.clone().addScaledVector(da, 0.05), mid, b.clone().addScaledVector(db, -0.09), b]); if (best.getLength() < want) lo = m; else hi = m; } return best; };
  if (X.header === 'open') for (const bk of banks) for (const c of bk.mine) {
    const { p, d } = port(bk, c, false), l = X.primaryLength * mm * uneven(c.i), dir = V(bk.side * 0.75, flat ? 0.2 : 0.62, -0.42).normalize(), out = new Bent([p.clone().addScaledVector(d, -0.015), p.clone().addScaledVector(d, 0.05), p.clone().addScaledVector(d, 0.09 + l * 0.14).addScaledVector(dir, l * 0.2), p.clone().addScaledVector(d, 0.09 + l * 0.14).addScaledVector(dir, l * 0.75)]);
    add('header', heat(tube(out, prD, 48), 0, 0.75), M.header); const f = add('header', box(prD * 3, 0.012, prD * 3, 0.004), M.steel, g, p); f.quaternion.setFromUnitVectors(V(0, 1, 0), d); const e = out.getPoint(1), t = out.getTangent(1), h = add('header', cyl(prD * 0.92, prD * 0.92, 0.002, 28), M.hole, g, e.clone().addScaledVector(t, -0.004)); h.quaternion.setFromUnitVectors(V(0, 1, 0), t); const rim = add('header', new THREE.TorusGeometry(prD * 0.97, prD * 0.06, 10, 32), M.pipe, g, e); rim.quaternion.setFromUnitVectors(V(0, 0, 1), t); flameAt(e, t, prD);
  } else {
    for (const bk of banks) {
      const log = X.header === 'log', ports = bk.mine.map((c) => ({ c, ...port(bk, c, false) })), want = log ? 0.12 : X.primaryLength * mm, last = ports.reduce((a, b) => (b.p.z < a.p.z ? b : a)), xo = Math.abs(last.p.x) + 0.1 + prD, reach = Math.min(0.55, want * 0.42), yc = flat ? -0.3 : Math.max(fit ? fit.under + 0.24 : floor + 0.2, last.p.y - 0.12 - want * 0.36);
      const cIn = log ? V(last.p.x + bk.side * 0.075, last.p.y - 0.03, last.p.z - pitch * 0.55) : V(bk.side * Math.min(xo, 0.5), yc, last.p.z - 0.02 - reach * 0.35), dir = log ? V(0, -0.25, -1).normalize() : V(-bk.side * 0.08, -0.42, -1).normalize();
      if (log) { const f = ports.reduce((a, b) => (b.p.z > a.p.z ? b : a)); add('header', heat(tube([V(f.p.x + bk.side * 0.07, f.p.y - 0.02, f.p.z + 0.03), V(f.p.x + bk.side * 0.07, f.p.y - 0.02, 0), cIn], colR * 0.95, 40), 0.1, 0.4), M.header); }
      const around = (j, n) => { const a = j / n * PI * 2 + PI / 4, R = n > 1 ? prD * 1.02 / Math.sin(PI / Math.max(n, 2)) * 0.98 : 0, e1 = V(1, 0, 0), e2 = V(0, 1, 0).applyAxisAngle(e1, -0.4); return cIn.clone().addScaledVector(e1, Math.cos(a) * R * 0.9).addScaledVector(e2, Math.sin(a) * R * 0.9); };
      ports.forEach((q, j) => {
        const f = add('header', box(prD * 2.9, 0.012, prD * 3, 0.004), M.steel, g, q.p); f.quaternion.setFromUnitVectors(V(0, 1, 0), q.d);
        const cur = log ? new Bent([q.p.clone().addScaledVector(q.d, -0.015), q.p.clone().addScaledVector(q.d, 0.045), V(q.p.x + bk.side * 0.07, q.p.y - 0.02, q.p.z - 0.02)]) : stretch(q.p, q.d, around(j, ports.length), dir, want * uneven(q.c.i), bk.side); hotCurves.push(cur); add('header', heat(tube(cur, prD, 72, 22), 0, log ? 0.2 : 0.62), M.header);
      });
      const cl = Math.min(1.2, X.collectorLength * mm), cEnd = cIn.clone().addScaledVector(dir, Math.min(cl, 0.22)); { const wideR = log ? colR : Math.max(colR, prD * 2.25), m = add('header', heat(cyl(colR, wideR, Math.min(cl, 0.22), 40), 0.62, 0.72), M.header, g, cIn.clone().lerp(cEnd, 0.5)); m.quaternion.setFromUnitVectors(V(0, 1, 0), dir); }
      ends.push({ p: cEnd, d: dir, side: bk.side, rest: Math.max(0.02, cl - 0.22) });
    }
    // Everything behind the headers runs along the floor, at its true length.
    const y = floor, runs = []; const sized = (e, x) => { const z = e.p.z - 0.2 - Math.abs(y - e.p.y) * 0.45; const c = new Bent([e.p, e.p.clone().addScaledVector(e.d, 0.06), V(x + (e.p.x - x) * 0.3, y + 0.05, z + 0.03), V(x, y, z - 0.06)]); add('exhaust', heat(tube(c, pipeR, 40), 0.7, 0.9), M.header); return z - 0.06; };
    if (turbo) {
      const size = s.boost.size * mm, one = s.boost.count === 1 && ends.length === 2; if (one) { const to = V(ends[0].p.x * 0.9, ends[0].p.y + 0.02, ends[0].p.z - 0.05), e = ends[1]; add('exhaust', heat(tube([e.p, e.p.clone().addScaledVector(e.d, 0.07), V(0, Math.min(e.p.y, to.y) - 0.1, e.p.z - 0.12), to], colR, 48), 0.7, 0.82), M.header); ends = [{ ...ends[0], p: to }]; }
      const many = Math.max(1, Math.round(s.boost.count / ends.length)), each = Array(many).fill(1); if (s.boost.stages === 'compound') each.push(1.5);
      ends = ends.map((e) => {
        for (const [q, k] of each.entries()) {
          const size = s.boost.size * mm * k;
          const c = e.p.clone().add(V(e.side * 0.02, 0.03 + q * s.boost.size * mm * (2.9 + (k - 1) * 1.2), -0.03 - q * 0.02)), R = size * 0.98, T = new THREE.Group(); T.position.copy(c); g.add(T);
          const scroll = (mat, z, k, sg) => { const ps = []; for (let i = 0; i <= 30; i++) { const a = i / 30 * PI * 1.85 * sg; ps.push([V(Math.cos(a) * R * k * (1.02 + 0.16 * i / 30), Math.sin(a) * R * k * (1.02 + 0.16 * i / 30), z), R * k * (0.2 + 0.24 * i / 30)]); } const base = new THREE.TubeGeometry(new Bent(ps.map((p) => p[0])), 90, 1, 20), pos = base.attributes.position, cu = new Bent(ps.map((p) => p[0])); for (let i = 0; i <= 90; i++) { const w = cu.getPointAt(i / 90), rr = R * k * (0.2 + 0.24 * i / 90); for (let j = 0; j <= 20; j++) { const n = i * 21 + j; pos.setXYZ(n, w.x + (pos.getX(n) - w.x) * rr, w.y + (pos.getY(n) - w.y) * rr, w.z + (pos.getZ(n) - w.z) * rr); } } base.computeVertexNormals(); add('boost', base, mat, T); add('boost', cyl(R * k * 1.02, R * k * 1.02, R * 0.4, 40), mat, T, V(0, 0, z), [PI / 2, 0, 0]); };
          scroll(M.hot, -R * 0.75, 0.86, 1); scroll(M.machined, R * 0.8, 1, -1); add('boost', cyl(R * 0.45, R * 0.45, R * 1.3, 28), M.iron, T, null, [PI / 2, 0, 0]); add('boost', lathe([[R * 0.62, 0], [R * 0.6, R * 0.5], [R * 0.72, R * 0.78], [R * 0.68, R * 0.8], [R * 0.54, R * 0.5], [R * 0.54, 0]], 40), M.machined, T, V(0, 0, R * 1.1), [PI / 2, 0, 0]);
          const wheel = new THREE.Group(); wheel.position.z = R * 1.32; T.add(wheel); add('boost', lathe([[0.001, R * 0.3], [R * 0.09, R * 0.28], [R * 0.14, R * 0.05], [R * 0.5, -R * 0.12]], 24), M.chrome, wheel, null, [PI / 2, 0, 0]); const n = s.boost.blades; for (let i = 0; i < n; i++) { const f = add('boost', box(R * 0.42, R * 0.012, R * 0.26, 0.0003), M.chrome, wheel, V(Math.cos(i / n * PI * 2) * R * 0.29, Math.sin(i / n * PI * 2) * R * 0.29, R * 0.06)); f.rotation.set(0.5, 0, i / n * PI * 2, 'ZXY'); }
          if (!q && s.boost.gate === 'air') { const w = c.clone().add(V(e.side * R * 1.5, R * 0.2, -R * 0.9)); add('boost', cyl(0.026, 0.026, 0.07, 28), M.paint, g, w); add('boost', cyl(0.03, 0.03, 0.012, 28), M.machined, g, w.clone().add(V(0, -0.03, 0))); add('boost', tube([c.clone().add(V(e.side * R * 0.7, -R * 0.2, -R * 0.75)), w.clone().add(V(-e.side * 0.02, -0.05, 0)), w.clone().add(V(0, -0.02, 0))], 0.018, 24), M.header); add('boost', heat(tube([w.clone().add(V(0, -0.03, 0)), w.clone().add(V(e.side * 0.04, -0.06, -0.05)), w.clone().add(V(e.side * 0.09, -0.03, -0.16))], 0.02, 30), 0.6, 0.9), M.header); }
          moving.turbos = (moving.turbos || []).concat(wheel); turboSpots.push(c);
          const to = moving.throttleMouth || inlet, ic = V(e.side * -0.02, -0.12, len / 2 + 0.36); if (!q) { const w = 0.62, core = add('boost', box(w, 0.2, 0.07, 0.006), M.dark, g, ic); for (let i = 0; i < 22; i++) add('boost', box(w * 0.98, 0.0028, 0.074, 0.0005), M.alu, core, V(0, (i - 10.5) * 0.0088, 0)); for (const x of [-1, 1]) add('boost', box(0.075, 0.21, 0.08, 0.02), M.alu, core, V(x * (w / 2 + 0.034), 0, 0)); const a = c.clone().add(V(e.side * R * 1.25, -R * 0.4, R * 0.8)), sx = Math.max(Math.abs(a.x) + 0.05, 0.42); add('boost', tube([a, a.clone().add(V(e.side * 0.05, -0.02, 0.1)), V(e.side * sx, -0.1, 0.05), V(e.side * sx, -0.12, len / 2 + 0.22), V(e.side * (w / 2 + 0.05), -0.12, ic.z)], 0.028, 72), M.alu); add('boost', tube([V(-e.side * (w / 2 + 0.05), -0.12, ic.z), V(-e.side * (w / 2 + 0.12), 0.02, ic.z - 0.02), V(-e.side * 0.3 + to.x * 0.4, to.y - 0.08, ic.z + 0.02), V(to.x, to.y, to.z + 0.12), to], 0.032, 72), M.alu); add('boost', cyl(0.037, 0.037, 0.055, 32), M.silicone, g, V(to.x, to.y, to.z + 0.05), [PI / 2, 0, 0]); if (s.boost.valve !== 'none') { const bv = V(-e.side * (w / 2 + 0.12), 0.05, ic.z - 0.02); add('boost', cyl(0.027, 0.027, 0.06, 28), M.paint, g, bv.add(V(-e.side * 0.04, 0, 0)), [0, 0, PI / 2]); } }
        }
        return { ...e, p: e.p.clone().add(V(-e.side * 0.02, -0.02, -0.1 - size)), d: V(0, -0.4, -1).normalize() };
      });
    }
    const join = twin_ = ends.length === 2 && X.crossover === 'y', gap = ends.length === 2 ? Math.max(0.17, pipeR * 2.4) * (fit ? 0.6 : 1) : 0, near = ends.length === 2 ? Math.max(gap, pipeR * 1.25) : 0, xs = ends.length === 2 ? [near, -near] : [fit ? 0 : ends[0].side * 0.12];
    const lateCat = join && X.catAt === 'joined' && X.cat !== 'none', earlyCat = X.cat !== 'none' && !lateCat ? 0.22 : 0; let pl = X.pipeLength * mm, ml = X.muffler === 'none' ? 0 : X.mufflerLength * mm, tl = X.tailLength * mm, z = 0, total = 1;
    // In a car everything together is as long as the way to where it comes out.
    if (fit) { fit.lead(ends, near, join); const lead = 0.2, free = fit.length - lead - earlyCat, most = Math.max(0.1, free - 0.3), k = Math.min(1, most / Math.max(0.01, ml + tl)); const own = fit.length - ends[0].rest - 0.1, box = Math.min(ml, Math.max(0.1, own - 0.05)), tail = Math.min(tl, Math.max(0.05, own - box)); routed = { 'exhaust.pipeLength': Math.max(100, Math.round((own + 0.1 - box - tail) * 100) * 10), ...(ml ? { 'exhaust.mufflerLength': Math.round(box * 100) * 10 } : {}), 'exhaust.tailLength': Math.round(tail * 100) * 10, 'exhaust.bends': fit.bends }; ml *= k; tl *= k; pl = Math.max(0.05, free - ml - tl); total = lead + earlyCat + pl + ml + tl; way = (x, z) => fit.at(x, -z / total, near); }
    const at = (x, z) => (way ? way(x, z) : { p: V(x, y, z), t: V(0, 0, -1), x: V(1, 0, 0), y: V(0, 1, 0) }), turnTo = (m, f) => { m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.x, f.t, f.y)); return m; };
    const pipe = (pts, rad, mat = M.pipe) => { const n = way ? pts.flatMap((p, i) => { if (!i) return [p]; const a = pts[i - 1], k = Math.max(1, Math.round(Math.abs(p.z - a.z) / 0.09)); return Array.from({ length: k }, (_, j) => a.clone().lerp(p, (j + 1) / k)); }) : pts, c = n.map((p) => (way ? at(p.x, p.z).p : p)); return add('exhaust', tube(c, rad, Math.max(28, c.length * 5), 28), mat); };
    if (fit) for (const x of xs) heat(pipe([V(x, y, 0.012), V(x, y, -0.21)], pipeR, M.header).geometry, 0.7, 0.9);
    const zs = fit ? xs.map(() => -0.2) : ends.map((e, i) => sized(e, xs[i])); z = Math.min(...zs); ends.forEach((e, i) => { if (zs[i] > z + 0.001) add('exhaust', cyl(pipeR, pipeR, zs[i] - z, 32), M.pipe, g, V(xs[i], y, (zs[i] + z) / 2), [PI / 2, 0, 0]); });
    const straight = (x, z0, l, R, mat = M.pipe) => (way ? pipe([V(x, y, z0 + 0.004), V(x, y, z0 - l - 0.004)], R, mat) : add('exhaust', cyl(R, R, l, 40), mat, g, V(x, y, z0 - l / 2), [PI / 2, 0, 0]));
    const weld = (x, z0, R) => { const f = at(x, z0), m = add('exhaust', new THREE.TorusGeometry(R * 1.005, R * 0.035, 8, 40), M.dark, g, f.p); m.quaternion.setFromUnitVectors(V(0, 0, 1), f.t); return m; };
    // From the round pipe to the shell of a silencer: wider than tall, with flat sides where power is high.
    const shape = (geo, R, wide, power, up = 'z') => { const p = geo.attributes.position, u = up === 'z' ? 2 : 1; for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getComponent(i, u), r = Math.hypot(x, y); if (r < 1e-6) continue; const c = Math.abs(x / r), d = Math.abs(y / r), k = THREE.MathUtils.clamp((r - pipeR) / Math.max(1e-6, R - pipeR), 0, 1), g = r * (1 + (1 / (c ** power + d ** power) ** (1 / power) - 1) * k); p.setX(i, x / r * g * (1 + (wide - 1) * k)); p.setComponent(i, u, y / r * g); } geo.computeVertexNormals(); };
    // A box in the pipe stays stiff: it spans from where the pipe goes in to where it comes out.
    const can = (x, z0, l, R, mat, sx = 1, power = 2) => { const a = at(x, z0), b = at(x, z0 - l), t = b.p.clone().sub(a.p), L = Math.max(0.05, t.length()), q = Math.min(0.062, L * 0.3), n = pipeR / R, f = { t: t.normalize(), x: a.x.clone() }; f.x.addScaledVector(f.t, -f.x.dot(f.t)).normalize(); f.y = V(0, 0, 0).crossVectors(f.x, f.t); void n;
      const m = add('exhaust', lathe([[pipeR, 0], [pipeR * 1.05, q * 0.2], [R * 0.97, q * 0.8], [R, q], [R, L - q], [R * 0.97, L - q * 0.8], [pipeR * 1.05, L - q * 0.2], [pipeR, L]], 56), mat, g, a.p); turnTo(m, f); shape(m.geometry, R, sx, power); for (const k of [q, L - q]) { const w = add('exhaust', new THREE.TorusGeometry(R * 1.002, 0.003, 8, 56), M.dark, g, a.p.clone().addScaledVector(f.t, k)); w.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.x, f.y.clone().negate(), f.t)); shape(w.geometry, R, sx, power, 'y'); } return m; };
    if (earlyCat) { for (const x of xs) can(x, z, 0.22, pipeR * (X.cat === 'stock' ? 1.95 : 1.65), M.hot); z -= 0.22; }
    const wideX = way && xs.length === 2 ? Math.max(1, at(near, z - pl * X.crossoverAt / 100).p.distanceTo(at(-near, z - pl * X.crossoverAt / 100).p) / 0.4) : 1; // pipes far apart need a longer way to meet
    const meet = pipeR * (1.02 - 0.25 * Math.min(1.6, X.crossoverDia / X.pipeDia)) , close = (z) => (way && xs.length === 2 ? Math.max(0.01, at(near, z).p.distanceTo(at(-near, z).p) / 2) : Math.max(near, 0.01)); // how close the sides of an X come, and how far apart they were
    const span = join ? 0.26 : 0.39 * Math.min(wideX, Math.max(1, pl * 0.8 / 0.39)), z1 = z - (fit ? Math.max(0.02, Math.min(pl - (ends.length === 2 && X.crossover !== 'none' && X.crossover !== 'h' ? span + 0.02 : 0.02), pl * X.crossoverAt / 100)) : pl * X.crossoverAt / 100), z2 = z - pl; let lanes = xs, R = pipeR; for (const x of xs) { straight(x, z, z - z1, pipeR); weld(x, z - 0.02, pipeR); }
    if (join) { for (const x of xs) pipe([V(x, y, z1 + 0.01), V(x, y, z1 - 0.06), V(x * 0.2, y, z1 - 0.2), V(0, y, z1 - 0.26)], pipeR); R = pipeR * 1.3; lanes = [0]; straight(0, z1 - 0.22, Math.max(0.03, z1 - z2 - 0.22), R); weld(0, z1 - 0.26, R); if (lateCat) can(0, z1 - 0.42, 0.24, pipeR * (X.cat === 'stock' ? 2.3 : 1.95), M.hot); }
    else if (ends.length === 2 && X.crossover === 'x') { const k = span / 0.39, m1 = meet / close(z1 - 0.17 * k), m2 = meet / close(z1 - 0.21 * k); for (const x of xs) { pipe([V(x, y, z1 + 0.01), V(x, y, z1 - 0.05 * k), V(x * m1, y, z1 - 0.17 * k), V(x * m2, y, z1 - 0.21 * k), V(x, y, z1 - 0.33 * k), V(x, y, z1 - 0.39 * k)], pipeR); straight(x, z1 - span + 0.01, Math.max(0.02, z1 - z2 - span + 0.01), pipeR); } }
    else { for (const x of xs) straight(x, z1, z1 - z2, pipeR); if (ends.length === 2 && X.crossover === 'h') { const h = Math.min(X.crossoverDia * mm / 2, pipeR * 1.4), a = at(near, z1 - 0.05).p, b = at(-near, z1 - 0.05).p, m = add('exhaust', cyl(h, h, a.distanceTo(b), 28), M.pipe, g, a.clone().lerp(b, 0.5)); m.quaternion.setFromUnitVectors(V(0, 1, 0), a.sub(b).normalize()); } }
    z = fit ? z2 : Math.min(z2, z1 - (join ? 0.24 : ends.length === 2 && X.crossover === 'x' ? 0.4 : 0));
    if (X.resonator >= 20) { const l = Math.min(1.4, 0.52 / (4 * X.resonator) * 1000, fit ? Math.max(0.1, -z - 0.5) : 9); for (const x of lanes) { const o = Math.sign(x || 1) * (R + pipeR * 1.1), far = V(x + o, y, z + 0.16 + l); pipe([V(x, y, z + 0.12), V(x + o * 0.95, y, z + 0.16), far], pipeR * 0.8); add('exhaust', new THREE.SphereGeometry(pipeR * 0.8, 24, 12), M.pipe, g, at(far.x, far.z).p); } }
    if (X.muffler !== 'none') { const vol = X.mufflerVolume * 1e-3 * (join ? 1.5 : 1), L = X.mufflerLength * mm, wide = X.mufflerShape === 'round' ? 1 : Math.max(1, X.mufflerFlat), power = { round: 2, oval: 2.3, box: 5 }[X.mufflerShape], full = { round: 0.785, oval: 0.83, box: 0.95 }[X.mufflerShape], mr = Math.max(R * 1.12, Math.sqrt(vol / L / wide / full) / 2); for (const x of lanes) can(x, z, ml, mr, M.muffler, wide, power); if (X.flap > 0.01) for (const x of lanes) { const f = at(x, z + 0.06); turnTo(add('exhaust', box(0.05, 0.06, 0.05, 0.008), M.dark, g, f.p.addScaledVector(f.y, R + 0.05)), f); } z -= ml; }
    const tr = X.tipDia * mm / 2; for (const x of lanes) { const kick = fit ? 0 : Math.min(0.14, tl * 0.2); pipe([V(x, y, z + 0.01), V(x, y, z - tl * 0.35), V(x, y + kick, z - tl * 0.75), V(x, y + kick, z - tl)], R); const e = at(x, z - tl); if (kick) e.p.y += kick; endTip(e.p, e.t, join ? tr * 1.15 : tr); }
    if (fit?.twin) { const a = at(lanes[0], z + 0.01), e = at(lanes[0], z - tl), b = fit.twin, back = Math.max(0.04, a.p.distanceTo(e.p) * 0.5); add('exhaust', tube([a.p, a.p.clone().addScaledVector(a.t, 0.05), b.clone().addScaledVector(e.t, -Math.min(0.22, back)), b], R, 60, 28), M.pipe); endTip(b, e.t, join ? tr * 1.15 : tr); }
    if (way) mid = at(0, z * 0.5).p;
  }

  // ---- what moves
  const wrap = (a) => ((a % 720) + 720) % 720, h = s.head, inC = 360 + h.lobeSeparation - h.camAdvance, exC = 360 - h.lobeSeparation - h.camAdvance;
  const lift = (phi, c, dur, mx) => { let d = phi - c; d -= 720 * Math.round(d / 720); const x = d / (dur / 2); return Math.abs(x) < 1 ? mx * mm * (1 - x * x) ** 2.3 : 0; };
  const update = (deg, t) => {
    const a = deg * RAD; crank.rotation.z = -a; for (const c of moving.cams) c.o.rotation.z = -a / 2;
    const tops = [];
    for (const m of moving.pistons) { const q = a + m.pin - m.tilt, sn = Math.sin(q) * r, cs = Math.cos(q) * r, y = cs + Math.sqrt(rod * rod - sn * sn); m.p.position.y = y; m.R.position.set(sn, cs, m.z); m.R.rotation.z = Math.atan2(sn, y - cs); tops[m.i] = y + crown; }
    for (const v of moving.valves) { const phi = wrap(deg - v.fire), l = v.kind === 'in' ? lift(phi, inC, h.intakeDuration, h.intakeLift) : lift(phi, exC, h.exhaustDuration, h.exhaustLift); v.inner.position.y = -l; v.sp.position.y = v.base; v.sp.scale.y = v.stem - v.base - 0.006 - l; if (v.arm) { v.rod.position.y = l * v.up; v.arm.rotation.z = l * v.turn; } }
    for (const p of moving.spin) p.o.rotation.z = -a * p.ratio;
    if (moving.flap) moving.flap.rotation.x = PI / 2 - (t?.throttle ?? 0) * 1.4 - 0.06;
    for (const w of moving.turbos || []) w.rotation.z -= Math.min(2.2, (t?.shaft || 0) / 60000);
    for (const f of moving.glow) { const c = t?.cyl?.[f.i], T = c ? c[1] : 0, k = THREE.MathUtils.clamp((T - 900) / 1700, 0, 1), top = tops[f.i]; f.o.visible = k > 0.02; if (!f.o.visible) continue; const hh = Math.max(0.004, f.top - top); f.o.scale.y = hh; f.o.position.y = top + hh / 2; f.o.material.opacity = 0.16 + 0.75 * k * k; f.o.material.color.setRGB(3.2 * k + 0.4, 1.15 * k * k + 0.05, 0.28 * k ** 4 + 0.01); }
  };
  update(0, null);
  const T = tips.length ? tips : [{ p: V(0, 0, -2), d: V(0, 0, -1), r: 0.03 }], left = T.filter((t) => t.p.x > 0.01), right = T.filter((t) => t.p.x < -0.01), mean = (l) => l.reduce((a, t) => a.add(t.p), V(0, 0, 0)).multiplyScalar(1 / l.length);
  return { group: g, parts, update, tips, routed, joined: twin_, seats: banks.map((bk) => { const l = bk.mine.map((c) => port(bk, c, false).p); return { side: bk.side, x: Math.abs(l[0].x), y: l[0].y, front: Math.max(...l.map((p) => p.z)), back: Math.min(...l.map((p) => p.z)), low: fit ? fit.under + 0.22 : floor }; }), len, topY, height: deck + headH, cut: inline ? { n: V(-1, 0, 0), d: 0 } : flat ? { n: V(0, -1, 0), d: 0 } : { n: V(-Math.cos(half), Math.sin(half), 0), d: 0 },
    places: { exhaustL: left.length ? mean(left) : mean(T), exhaustR: right.length ? mean(right) : mean(T), intake: inlet, mech: V(0, 0.15, 0), pipe: mid || V(0, mean(T).y, mean(T).z * 0.5), boost: turboSpots[0] || blowerAt || inlet }, litres: displacement(s) * 1000 };
}
