// No part of the 3D engine may go through another one: checked on every ready-made engine, on engines with other parts, on the two-stroke, and against the stand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PRESETS, clone, set } from '../src/core/spec.js';
import { buildEngine } from '../src/ui/engine3d.js';
import { buildStand } from '../src/ui/stand3d.js';
import { solids, clashes, paints, joined } from './lib/clash.mjs';

const mats = paints(), all = Object.values(PRESETS).map((p) => p.spec || p), named = (n) => { const s = all.find((q) => q.name.includes(n)); assert.ok(s, 'no engine called ' + n); return clone(s); }, STAND = ['brake', 'frame', 'exhaust stand'];
const bad = (list) => list.filter((q) => q.cm2 > 6).map((q) => `${q.a} in ${q.b}: ${q.cm2} cm2 at ${q.at.join(' ')}`);
function look(s, turns = [0]) {
  const e = buildEngine(s, mats, null, 1, true); let wrong = 0; e.group.traverse((o) => { if (!o.isMesh) return; const a = o.geometry.attributes.position.array; for (let i = 0; i < a.length; i += 17) if (!Number.isFinite(a[i])) wrong++; }); assert.equal(wrong, 0, s.name + ' has broken shapes');
  for (const deg of turns) { e.update(deg, { throttle: 0.6, rpm: 3000 }); assert.deepEqual(bad(clashes(solids(e.group), { step: 0.008, okay: joined })), [], `${s.name} at ${deg} degrees`); } return e;
}
for (const s of all) test(s.name, () => { const e = look(s, [0, 130]), stand = solids(buildStand(e, mats, mats.M.standPaint, 0.86, 1, true)); assert.deepEqual(bad(clashes(stand.concat(solids(e.group)), { step: 0.01, okay: (a, b) => STAND.includes(a) === STAND.includes(b) })), [], 'the stand'); });

const OTHER = [['Coyote', { 'exhaust.header': 'log' }], ['Coyote', { 'boost.type': 'turbo', 'boost.count': 2 }], ['Coyote', { 'intake.type': 'itb', 'fuel.injection': 'shower' }], ['Coyote', { 'intake.type': 'carb' }], ['Coyote', { 'exhaust.header': 'pairs', 'exhaust.crossover': 'y' }], ['straight six', { 'boost.stages': 'compound', 'boost.gate': 'air' }], ['straight six', { 'boost.type': 'none', 'intake.type': 'carb' }], ['High-rev', { 'block.cylinders': 3 }], ['High-rev', { 'fuel.injection': 'direct' }], ['V12', { 'boost.type': 'screw' }], ['boxer', { 'block.cylinders': 6 }], ['7.4', { 'exhaust.header': 'log' }], ['7.4', { 'fuel.injection': 'mech' }], ['V-twin', { 'intake.type': 'itb' }],
  ['two-stroke', { 'block.material': 'iron' }], ['two-stroke', { 'block.cylinders': 3 }], ['two-stroke', { 'block.layout': 'V', 'block.cylinders': 4 }], ['two-stroke', { 'block.layout': 'F', 'block.cylinders': 2 }]];
for (const [n, ch] of OTHER) test(`${n} ${JSON.stringify(ch)}`, () => { const s = named(n); for (const [k, v] of Object.entries(ch)) set(s, k, v); look(s); });
test('fewer details for a phone', () => { const count = (d) => { let n = 0; buildEngine(named('Coyote'), mats, null, d).group.traverse((o) => { if (o.isMesh) n += (o.geometry.index?.count || o.geometry.attributes.position.count) / 3 * (o.isInstancedMesh ? o.count : 1); }); return n; }; assert.ok(count(0.4) < count(1) * 0.55); });
