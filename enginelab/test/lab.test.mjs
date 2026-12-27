import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { buildSync } from 'esbuild';
import { Lab } from '../src/app/lab.js';
import { TOOLS, checkArgs } from '../src/app/tools.js';
import { bridge, liveFolder, connect } from '../electron/bridge.js';
import { dyno } from '../src/core/render.js';

const pool = { run: async (k, a) => { if (k === 'dyno') return dyno(a.spec, { points: 8 }); throw new Error('no ' + k); } }, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lab-')), wait = async (f) => { for (let i = 0; i < 100; i++) { const v = f(); if (v) return v; await new Promise((r) => setTimeout(r, 50)); } throw new Error('Waited too long'); };
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the person and Claude work on the same engine', async () => {
  const lab = new Lab({ pool }); let told = 0; lab.listen('spec', () => told++);
  lab.change({ 'block.bore': 100 }, { drag: 'a' }); lab.change({ 'block.bore': 102 }, { drag: 'a' }); assert.equal(lab.back.length, 1, 'one pull on a slider is one step');
  const r = await lab.command('set_values', { changes: { 'exhaust.primaryLength': 99999, 'exhaust.crossover': 'h' }, why: 'More burble' }); assert.equal(r.changed.find((c) => c.path === 'exhaust.primaryLength').to, 1400); assert.match(r.changed.find((c) => c.path === 'exhaust.primaryLength').note, /nearest/); assert.equal(lab.marks['exhaust.crossover'].by, 'claude'); assert.equal(lab.feed.at(-1).text, 'More burble');
  lab.say('Louder please', 'you'); const m = await lab.command('read_messages'); assert.equal(m.messages[0].text, 'Louder please'); assert.deepEqual(m.changed_by_the_person['block.bore'], { from: 92.2, to: 102 }); assert.equal((await lab.command('read_messages')).messages.length, 0);
  await lab.command('undo'); assert.equal(lab.spec.exhaust.crossover, 'x'); assert.equal(lab.spec.block.bore, 102); await lab.command('redo'); assert.equal(lab.spec.exhaust.crossover, 'h'); assert.ok(told >= 5);
  await assert.rejects(lab.command('set_values', { changes: { 'block.wings': 2 } }), /no value called/); await assert.rejects(lab.command('set_values', { changes: { '__proto__.x': 2 } }), /no value called/); await assert.rejects(lab.command('run', { action: 'fly' }), /must be one of/); await assert.rejects(lab.command('nothing'), /no tool/);
  const d = await lab.command('dyno'); assert.ok(d.peak_power.hp > 300); await lab.command('open_engine', { name: 'Supercar V10 5.2' }); assert.equal((await lab.command('get_engine')).firing_order, '1-10-9-4-3-6-5-8-7-2');
});
test('only a program with the key gets in', async () => {
  const f = path.join(dir, 'b/bridge.json'), b = await bridge(f, async (n, a) => ({ n, a })), { port, key } = JSON.parse(fs.readFileSync(f)); const go = (headers, body = '{"name":"undo"}') => new Promise((ok) => { const q = http.request({ port, host: '127.0.0.1', path: '/run', method: 'POST', headers }, (r) => { let t = ''; r.on('data', (x) => (t += x)); r.on('end', () => ok([r.statusCode, JSON.parse(t)])); }); q.end(body); });
  assert.equal((await go({}))[0], 403); assert.equal((await go({ authorization: 'Bearer ' + key, origin: 'https://x.test' }))[0], 403); assert.equal((await go({ authorization: 'Bearer ' + key, host: 'x.test:80' }))[0], 403); assert.deepEqual(await go({ authorization: 'Bearer ' + key }), [200, { ok: { n: 'undo', a: {} } }]); assert.match((await go({ authorization: 'Bearer ' + key }, '{"name":"run"}'))[1].error, /needs action/);
  // The program that Claude starts, all the way through.
  const js = path.join(dir, 'mcp.cjs'); buildSync({ entryPoints: [new URL('../electron/mcp.js', import.meta.url).pathname], bundle: true, platform: 'node', format: 'cjs', outfile: js, define: { __VERSION__: '"1"' } }); const p = spawn(process.execPath, [js, f]); let out = ''; p.stdout.on('data', (x) => (out += x)); for (const m of [{ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } }, { method: 'notifications/initialized' }, { id: 2, method: 'tools/list' }, { id: 3, method: 'tools/call', params: { name: 'say', arguments: { text: 'hi' } } }, { id: 4, method: 'nope' }]) p.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...m }) + '\n'); p.stdin.end(); await new Promise((r) => p.on('close', r));
  const a = Object.fromEntries(out.trim().split('\n').map((l) => { const j = JSON.parse(l); return [j.id, j]; })); assert.equal(a[1].result.protocolVersion, '2025-06-18'); assert.equal(a[2].result.tools.length, TOOLS.length); assert.equal(JSON.parse(a[3].result.content[0].text).a.text, 'hi'); assert.equal(a[4].error.code, -32601); b.close(); assert.ok(!fs.existsSync(f));
});
test('the folder works both ways', async () => {
  const seen = [], d = path.join(dir, 'live'), l = liveFolder(d, { run: async (n) => (n === 'screenshot' ? { image: 'data:image/jpeg;base64,AAAA' } : { n }), changed: (o) => seen.push(o), values: {} }); l.write({ spec: { block: { bore: 90 } }, facts: {} }); const f = path.join(d, 'engine.json'); await wait(() => fs.existsSync(path.join(d, 'status.json'))); await new Promise((r) => setTimeout(r, 500)); assert.equal(seen.length, 0, 'the app\'s own writing is no change');
  fs.writeFileSync(f, '{"block":{"bore":'); await new Promise((r) => setTimeout(r, 500)); assert.equal(seen.length, 0, 'half a file waits'); fs.writeFileSync(f, '{"block":{"bore":95}}'); await wait(() => seen.length); assert.equal(seen[0].block.bore, 95);
  fs.writeFileSync(path.join(d, 'inbox/1.json'), '{"tool":"undo"}'); fs.writeFileSync(path.join(d, 'inbox/2.json'), '{"tool":"screenshot"}'); fs.writeFileSync(path.join(d, 'inbox/3.json'), '{"tool":"bad"}'); await wait(() => ['1.json', '2.jpg', '2.json', '3.json'].every((x) => fs.existsSync(path.join(d, 'outbox', x)))); assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'outbox/1.json'))).ok.n, 'undo'); assert.match(JSON.parse(fs.readFileSync(path.join(d, 'outbox/3.json'))).error, /no tool/); l.close();
});
test('connecting keeps what is already in Claude\'s file', () => { const f = path.join(dir, 'claude.json'); fs.writeFileSync(f, '{"theme":"dark","mcpServers":{"other":{"command":"x"}}}'); connect([f], { command: 'lab' }); const j = JSON.parse(fs.readFileSync(f)); assert.deepEqual(Object.keys(j.mcpServers), ['other', 'engine-lab']); assert.equal(j.theme, 'dark'); fs.writeFileSync(f, '{bad'); assert.throws(() => connect([f], {}), /nothing was changed/); assert.equal(fs.readFileSync(f, 'utf8'), '{bad'); });
test('every tool says what it takes', () => { for (const t of TOOLS) { assert.ok(t.description.length > 20); assert.equal(t.schema.type, 'object'); } assert.throws(() => checkArgs('dyno', { points: '9' })); assert.throws(() => checkArgs('dyno', { constructor: 1 })); });
