import test from 'node:test';
import assert from 'node:assert/strict';
import { Lab } from '../../src/app/lab.js';
import { pack, unpack } from '../../src/app/carfile.js';
import { question, answer, use } from '../src/claude.js';

test('an engine goes to Claude as text and the answer changes it', async () => {
  const lab = new Lab(), q = question(lab, 'Make it louder.'); assert.match(q, /Make it louder\./); assert.match(q, /exhaust\.primaryLength = \d+ \(.+; \d+\.\.\d+ mm\)/); assert.match(q, /exhaust\.crossover = "\w+"/); assert.ok(q.length < 60000, 'too long to share: ' + q.length); assert.doesNotMatch(q, /^car\./m);
  const r = await use(lab, 'Longer headers {see below} help.\n```json\n{"why": "More torque {low}", "changes": {"exhaust.primaryLength": 99999, "exhaust.crossover": "x", "no.such": 1}}\n```\nEnjoy!');
  assert.equal(lab.spec.exhaust.crossover, 'x'); assert.equal(r.changed.find((c) => c.path === 'exhaust.primaryLength').to, 1400); assert.equal(lab.marks['exhaust.crossover'].by, 'claude'); assert.match(lab.feed.at(-1).text, /no\.such/); lab.undo(); assert.notEqual(lab.spec.exhaust.crossover, 'x');
});
test('nonsense from the clipboard changes nothing', () => {
  for (const t of ['', 'hello', '{', '{"changes": []}', '{"changes": {"__proto__": 1}}', '{"changes": {"car.id": "x"}}']) assert.throws(() => answer(t), t); assert.deepEqual(answer('{"changes":{"block.bore":90}} or {"changes":{"block.bore":95}}').changes, { 'block.bore': 95 });
});
test('a car fits into a file', () => {
  const car = { id: 'tcar', box: { min: [0, 0, 0], max: [1, 1, 1] }, bay: { at: [0, 0, 0] }, meshes: [{ kind: 'body', pos: new Float32Array([1, 2, 3.5]), uv: new Float32Array(0) }], pics: { a: new Uint8Array([1, 2, 3, 4, 5]) }, paint: null }, b = pack(car); assert.deepEqual(unpack(b), car);
  assert.throws(() => unpack(new Uint8Array(50)), /not a car/); assert.throws(() => unpack(b.slice(0, b.length - 20)), /not a car/);
});
