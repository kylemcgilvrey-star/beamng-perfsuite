import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import { parse, text, turbo } from '../src/core/beamng.js';
import { dyno, rawLoop, finishLoops, LOADS, PLACES } from '../src/core/render.js';
import { wav, readWav } from '../src/core/dsp.js';
import { PRESETS, clone } from '../src/core/spec.js';
import * as game from '../electron/game.js';
import { CAR, BROKEN } from './fixture.mjs';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-game-')), bin = path.join(root, 'game', 'Bin64'), user = path.join(root, 'user', 'current');
fs.mkdirSync(path.join(root, 'game/content/vehicles'), { recursive: true }); fs.mkdirSync(bin); fs.mkdirSync(user, { recursive: true }); fs.writeFileSync(path.join(bin, 'BeamNG.drive.x64.exe'), '');
fs.writeFileSync(path.join(root, 'game/content/vehicles/tcar.zip'), zipSync({ 'vehicles/tcar/info.json': strToU8('{"Name":"Tester", "Brand":"Civetta",}'), 'vehicles/tcar/engine.jbeam': strToU8(CAR), 'vehicles/tcar/broken.jbeam': strToU8(BROKEN), 'vehicles/tcar/x.dae': new Uint8Array(9) })); fs.writeFileSync(path.join(root, 'game/content/vehicles/bad.zip'), 'no zip'); fs.writeFileSync(path.join(root, 'game/startup.ini'), '[other]\nUserPath=no\n[filesystem]\nUserPath = "../user"\n');
test.after(() => fs.rmSync(root, { recursive: true, force: true }));

const at = (rows, r) => { for (let i = 1; i < rows.length; i++) if (r <= rows[i][0]) return rows[i - 1][1] + (rows[i][1] - rows[i - 1][1]) * (r - rows[i - 1][0]) / (rows[i][0] - rows[i - 1][0]); return 0; };
const starter = { wav: wav(new Float32Array(900), 44100), rpm: 180, after: 0.8 }, mod = (spec) => { const small = (s) => dyno(s, { points: 10 }), bare = clone(spec); bare.boost.type = 'none'; const curve = small(spec), raw = [1000, 4000].flatMap((rpm) => LOADS.map((load) => rawLoop(spec, rpm, load, at(curve.rpm.map((r, i) => [r, curve.torque[i]]), rpm)))); return { spec, starter, curve, natural: spec.boost.type === 'none' ? null : small(bare), loops: finishLoops(spec, raw).map((l) => ({ rpm: l.rpm, load: l.load, ...Object.fromEntries(PLACES.map((k) => [k, wav(l[k], 44100)])) })) }; };

test('reads the game\'s loose JSON and writes strict JSON', () => { const p = parse(CAR); assert.equal(p.tcar_engine_v8.slots.length, 6); assert.equal(p.tcar_engine_v8.nodes[6][4].nodeWeight, 20); assert.deepEqual(JSON.parse(text(p)), JSON.parse(JSON.stringify(p))); assert.throws(() => parse('{"a" 1}')); });
test('finds the user folder that startup.ini names', () => assert.equal(game.userFolder(bin), user));
test('puts a V8 into the car', async () => {
  const g = await game.garage(bin); assert.deepEqual(g.unread, ['bad.zip']); assert.deepEqual(game.carList(g), [{ id: 'tcar', name: 'Civetta Tester', fits: ['tcar_engine'] }]);
  const m = mod(PRESETS[0]), r = game.build(g, m, ['tcar', 'nothere']); assert.equal(r.skipped[0].id, 'nothere'); const file = game.install(game.userFolder(bin), r.file, r.zip), z = unzipSync(fs.readFileSync(file)), j = Object.keys(z).filter((f) => f.endsWith('.jbeam')); assert.equal(j.length, 1);
  const parts = JSON.parse(strFromU8(z[j[0]])), [name, own] = Object.keys(parts), e = parts[name]; assert.equal(e.slotType, 'tcar_engine'); assert.equal(e.information.name, 'Coyote-style V8 5.0 (Engine Lab)');
  const slots = e.slots.slice(1).map((s) => s[0]); assert.deepEqual(slots, ['tcar_enginemounts', own, 'tcar_transmission'], 'mounts and gearbox stay, the rest is this engine\'s'); assert.equal(parts[own].slotType, own); assert.equal(parts[own].slots[1][0], 'tcar_header_v8', 'the exhaust still hangs on the intake'); assert.equal(parts[own].mainEngine.torqueModIntake, undefined);
  // What the game makes of it: the table less the friction it takes off.
  const q = e.mainEngine; for (const [i, rpm] of m.curve.rpm.entries()) if (rpm > 1000) { const got = at(q.torque.slice(1), rpm) - q.friction - q.dynamicFriction * rpm * Math.PI / 30; assert.ok(Math.abs(got - m.curve.torque[i]) < m.curve.peakTorque.nm * 0.03, `${rpm}: ${got} for ${m.curve.torque[i]}`); }
  for (const w of ['soundConfig', 'soundConfigExhaust']) { const c = e[q[w]], b = JSON.parse(strFromU8(z[`${c.sampleFolder}${c.sampleName}.sfxBlend2D.json`])); assert.equal(b.samples.length, 2); for (const l of b.samples) { assert.equal(l.length, 2); for (const [f, rpm] of l) { const s = readWav(z[f]); assert.equal(s.fs, 44100); assert.ok(s.x.length / s.fs * rpm / 120 > 5); } } }
  // What the script plays on top: every list of loops is there, with every loop in it, and the loads follow each other.
  for (const w of ['exhaust_low', 'exhaust_high', 'intake_low', 'intake_high', 'pipe']) { const b = JSON.parse(strFromU8(z[`${q.engineLabSounds}_${w}.sfxBlend2D.json`])); assert.ok(b.samples.length === 2 && b.samples.every((l) => l.length === 2 && l.every(([f]) => z[f])), w); }
  const loud = (load) => { const x = readWav(z[`${q.engineLabSounds}_exhaust_${load}_04000.wav`]).x; return Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length); }; assert.ok(loud('off') * 1.6 < loud('l40') && loud('l40') < loud('l62') && loud('l62') < loud('on'), 'louder with every step');
  for (const s of JSON.stringify(e).matchAll(/\$lab\w+/g)) assert.ok(e.variables.some((v) => v[0] === s[0]), s[0] + ' is declared'); assert.ok(z[q.starterSample], 'its starter is in the mod'); assert.ok(Object.keys(z).some((k) => k.endsWith('/credits.txt'))); assert.equal(q.starterSampleExhaust, undefined); assert.match(strFromU8(z['lua/vehicle/extensions/auto/engineLab.lua']), /base_muffled = 0/); assert.ok(Object.values(z).length > 8); assert.equal(fs.readdirSync(path.join(user, 'mods')).length, 1);
});
test('puts a four into the other kind of slots, and a big turbo into a V8', async () => {
  const g = await game.garage(bin), four = game.build(g, mod(PRESETS.find((p) => p.name.startsWith('High-rev'))), []); const p = Object.values(JSON.parse(four.files['vehicles/tcar/enginelab/' + Object.keys(four.files).find((f) => f.endsWith('.jbeam')).split('/').pop()])); assert.equal(p[0].slots2[1].length, 6); assert.equal(p[0].slots2[2][0], 'tcar_transmission');
  const s = clone(PRESETS[0]); s.name = 'Boosted'; Object.assign(s.boost, { type: 'turbo', psi: 12, size: 62, count: 2 }); const m = mod(s), r = game.build(g, m, ['tcar']), parts = Object.values(JSON.parse(Object.entries(r.files).find(([f]) => f.endsWith('.jbeam'))[1])), t = parts[1].turbocharger; assert.equal(t.bovSoundFileName, 'event:>Bov'); assert.match(t.wastegateStart, /^\$labBoost\d+$/); assert.equal(parts[1].variables[1][0], t.wastegateStart); assert.equal(parts[1].mainEngine.turbocharger, 'turbocharger');
  // Boost and natural torque together give the measured curve, once the turbo is up to speed.
  const q = parts[0].mainEngine, c = turbo(s, m.curve, m.natural); for (const [i, rpm] of m.curve.rpm.entries()) if (rpm > 4500 && rpm < 7200) { const lost = q.friction + q.dynamicFriction * rpm * Math.PI / 30, eff = at(t.engineDef.map((d) => [d[0], d[1]]), rpm), got = at(q.torque.slice(1), rpm) * (1 + 0.06 * (c.psi + 0.5) * eff) - lost; assert.ok(Math.abs(got / m.curve.torque[i] - 1) < 0.08, `${rpm}: ${got} for ${m.curve.torque[i]}`); }
});
