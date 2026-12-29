// The car around the engine: read from the game's files, the engine in its bay, the exhaust under the floor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import { CAR } from './fixture.mjs';
import { SHAPES } from './fixture3d.mjs';
import { loadCar } from '../electron/car.js';
import { installed } from '../electron/game.js';
import { KEY } from '../src/core/beamng.js';
import { plan, lengthOf, EXITS } from '../src/core/route.js';
import { Fit } from '../src/ui/fit3d.js';
import { Lab } from '../src/app/lab.js';
import { clean, PARAMS } from '../src/core/spec.js';
import * as THREE from 'three';
import { design, joins, underside, STYLES } from '../src/core/design.js';

const t = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-car-')), dir = path.join(t, 'game/content/vehicles'), bin = path.join(t, 'game/Bin64'), user = path.join(t, 'user'), pack = (o) => zipSync(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, strToU8(v)])));
fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.join(user, 'mods'), { recursive: true }); const own = Object.fromEntries(Object.entries(SHAPES).filter(([k]) => !k.startsWith('vehicles/common/'))), common = Object.fromEntries(Object.entries(SHAPES).filter(([k]) => k.startsWith('vehicles/common/')));
fs.writeFileSync(path.join(dir, 'tcar.zip'), pack({ 'vehicles/tcar/info.json': '{"Name":"Tester","default_pc":"base"}', 'vehicles/tcar/e.jbeam': CAR, ...own })); fs.writeFileSync(path.join(dir, 'common.zip'), pack(common)); test.after(() => fs.rmSync(t, { recursive: true, force: true }));
const keep = new Map(), car = loadCar(bin, user, 'tcar', { slots: ['tcar_engine'], keep }), near = (a, b, by = 0.03) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);

test('a car is read with its bay, its paint, its floor and the way of its exhaust', () => {
  assert.deepEqual([...new Set(car.meshes.map((m) => m.kind))].sort(), ['body', 'gearbox', 'lid', 'wheel']); assert.deepEqual(car.missing, []); assert.deepEqual(car.paint, [0.8, 0.1, 0.1, 1]); assert.ok(car.looks.tcar_paint.painted && !car.looks.tcar_metal.painted);
  near(car.ground, 0); near(car.bay.at[2], 1.35); near(car.bay.box.min[1], 0.35); assert.equal(car.bay.turn, 0); assert.ok(car.route.own); assert.equal(car.route.lanes.length, 2); near(car.route.tips[0].p[0], 0.4); near(car.route.tips[0].p[2], -2.25, 0.05); assert.ok([...keep.keys()].some((k) => k.startsWith('common|')));
  assert.equal(loadCar(bin, user, 'tcar', { slots: ['tcar_engine'], keep }).missing.length, 0); assert.throws(() => loadCar(bin, user, 'nothing', {}), /not found/);
});

test('every way out leads out of the car, above the road', () => {
  for (const exit of Object.keys(EXITS)) for (const pipes of [1, 2]) for (const l of plan(car, exit, pipes, 0.1)) {
    const e = l.at(-1); assert.ok(l.every((p) => p.every(Number.isFinite) && p[1] > car.ground + 0.05), `${exit} ${pipes}`); assert.ok(lengthOf(l) > 0.4 && lengthOf(l) < 6, `${exit}: ${lengthOf(l)} m`);
    if (['car', 'both', 'left', 'right', 'middle'].includes(exit)) assert.ok(e[2] < car.box.min[2] + 0.05, exit); if (exit === 'left') assert.ok(e[0] > 0.2); if (exit === 'right') assert.ok(e[0] < -0.2); if (exit === 'side') assert.ok(Math.abs(e[0]) > 0.75 && e[2] > car.box.min[2] + 1);
  }
});

test('the engine sits where the car\'s own does, and the pipes start at its headers', () => {
  const V = (x, y, z) => new THREE.Vector3(x, y, z), ends = [{ p: V(0.3, -0.05, -0.4), d: V(0, -0.4, -1).normalize() }, { p: V(-0.3, -0.05, -0.4), d: V(0, -0.4, -1).normalize() }];
  for (const [more, x] of [[{}, 0], [{ x: 100, turn: 90 }, 0.1], [{ lean: 20, tilt: 5 }, 0]]) {
    const s = clean({ car: { id: 'tcar', ...more } }), f = new Fit(car, s).seat(-0.35, -0.2, 0.4).lead(ends, 0.1, false); near(f.o.x, x); near(f.o.z - 0.35, 1, 0.01); assert.ok(f.o.y - 0.2 >= 0.1);
    for (const i of [0, 1]) { near(f.at(i ? -0.1 : 0.1, 0, 0.1).p.distanceTo(ends[i].p), 0, 0.01); const tip = f.at(i ? -0.1 : 0.1, 1, 0.1).p.applyMatrix4(f.m); near(tip.z, -2.25, 0.06); near(Math.abs(tip.x), 0.4, 0.04); } assert.ok(f.length > 3 && f.length < 6);
  }
});

test('what follows from the car goes back together with the change it came from', () => {
  const lab = new Lab(), was = lab.spec.exhaust.pipeLength; lab.change({ 'exhaust.exit': 'side' }); assert.ok(lab.follow({ 'exhaust.pipeLength': was + 500 })); assert.equal(lab.back.length, 1); assert.ok(!lab.follow({ 'exhaust.pipeLength': was + 500 })); assert.equal(lab.marks['exhaust.pipeLength'], undefined); lab.undo(); assert.equal(lab.spec.exhaust.pipeLength, was); assert.equal(lab.spec.exhaust.exit, 'car'); lab.change({ 'car.id': 'tcar', 'car.x': 50 }); lab.load({ name: 'Another' }); assert.equal(lab.spec.car.id, 'tcar'); assert.equal(lab.spec.car.x, 0); assert.equal(clean({}).car.id, ''); assert.ok(PARAMS['car.id'].text);
});

test('installed engines are listed, and those of an older version known', () => {
  const spec = JSON.stringify(clean({ name: 'Old one' })); fs.writeFileSync(path.join(user, 'mods/enginelab_old_one.zip'), pack({ 'enginelab/old_one.engine': spec, 'vehicles/tcar/enginelab/lab_old.jbeam': '{}', 'lua/vehicle/extensions/auto/engineLab_abc.lua': '' })); fs.writeFileSync(path.join(user, 'mods/enginelab_new.zip'), pack({ 'enginelab/new.engine': spec, 'vehicles/tcar/enginelab/x.jbeam': '{}', [`lua/vehicle/extensions/auto/${KEY}.lua`]: '' })); fs.writeFileSync(path.join(user, 'mods/enginelab_bad.zip'), 'no zip'); fs.writeFileSync(path.join(user, 'mods/other.zip'), 'x');
  assert.deepEqual(installed(user).map((m) => [m.file, m.old, m.cars]), [['enginelab_new.zip', false, ['tcar']], ['enginelab_old_one.zip', true, ['tcar']]]); assert.equal(installed(user)[1].spec.name, 'Old one'); assert.deepEqual(installed(path.join(t, 'nowhere')), []);
});

test('the hood opens on its hinge at the windscreen', () => {
  const h = car.hinges; assert.deepEqual(h.map((x) => x.what), ['hood']); near(h[0].at[2], 0.6, 0.03); assert.equal(h[0].axis, 'x'); assert.ok(h[0].angle < -40); assert.ok(car.meshes.some((m) => m.move === h[0].id && m.kind === 'lid'));
});

test('an exhaust is worked out from the engine and from the room there is in the car', () => {
  const V = (x, y, z) => new THREE.Vector3(x, y, z), ends = [{ p: V(0.3, -0.05, -0.4), d: V(0, -0.4, -1).normalize() }, { p: V(-0.3, -0.05, -0.4), d: V(0, -0.4, -1).normalize() }], banks = [1, -1].map((side) => ({ side, x: 0.22, y: 0.15, front: 0.2, back: -0.2, low: -0.3 }));
  const make = (more, style, c = car) => { const s = clean({ car: { id: 'tcar' }, ...more }), one = joins(c, s, style), f = new Fit(c, s).seat(-0.35, -0.2, 0.4).lead(ends, 0.1, one), v = V(0, 0, 0); return design(c, s, style, { ways: f.plain, banks, joined: one, toEngine: (p) => v.set(...p).applyMatrix4(f.inv).toArray() }); };
  for (const style of ['factory', 'sport', 'race']) { const r = make({}, style); for (const [p, v] of Object.entries(r.values)) { const d = PARAMS[p]; assert.ok(d, p); if (d.options) assert.ok(v in d.options, `${p} ${v}`); else assert.ok(v >= d.min && v <= d.max, `${style} ${p} ${v}`); } assert.ok(r.why.length); assert.ok(STYLES[style].label); }
  const dia = (o, style = 'sport') => make(o, style).values['exhaust.pipeDia']; assert.ok(dia({}, 'race') >= dia({}, 'factory'), 'a race exhaust is no narrower'); assert.ok(dia({ block: { bore: 70, stroke: 60 } }) < dia({}), 'a small engine gets narrow pipes');
  // The same car with a high floor has room for more.
  const high = { ...car, underside: { at: () => 0.6 } }, low = { ...car, underside: { at: () => car.ground + 0.35 } }, size = (c) => make({}, 'factory', c).values['exhaust.mufflerVolume'] || 0; assert.ok(size(high) > size(low), `${size(high)} ${size(low)}`); assert.ok(underside(car).at(0, 0) > 0.2);
});
