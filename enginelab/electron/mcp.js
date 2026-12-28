// Runs as a program of its own beside Claude and passes its calls on to the open app. Speaks MCP: one JSON message per line.
import fs from 'node:fs';
import http from 'node:http';
import readline from 'node:readline';
import { TOOLS } from '../src/app/tools.js';

const file = process.argv[2], out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const call = (name, args) => new Promise((ok, no) => {
  const shut = () => no(new Error('Engine Lab is not open. Ask the person to start it, then try again.')); let b; try { b = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return shut(); }
  const q = http.request({ host: '127.0.0.1', port: b.port, path: '/run', method: 'POST', headers: { authorization: 'Bearer ' + b.key, 'content-type': 'application/json' }, timeout: 300000 }, (r) => { const bits = []; r.on('data', (x) => bits.push(x)); r.on('end', () => { try { const j = JSON.parse(Buffer.concat(bits).toString('utf8')); if (j.error) no(new Error(j.error)); else ok(j.ok); } catch { shut(); } }); }); q.on('error', shut); q.on('timeout', () => { q.destroy(); no(new Error('Engine Lab took too long to answer.')); }); q.end(JSON.stringify({ name, args }));
});
const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
async function answer(m) {
  if (m.method === 'initialize') return { protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0], capabilities: { tools: {} }, serverInfo: { name: 'engine-lab', version: __VERSION__ }, instructions: 'Engine Lab is a 3D engine builder that the person has open and works in at the same time as you. Start with get_engine and read_messages. The person sees and hears each change at once, so change a few values at a time and say why. You cannot hear: use listen before and after to check that the sound moved the way it should, and dyno for power. Leave values alone that the person has just set, unless they ask.' };
  if (m.method === 'ping') return {}; if (m.method === 'tools/list') return { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.schema })) };
  if (m.method === 'tools/call') { try { const v = await call(m.params?.name, m.params?.arguments || {}); if (v?.image) { const p = v.image.match(/^data:(image\/\w+);base64,(.*)$/s); return { content: [{ type: 'image', mimeType: p[1], data: p[2] }] }; } return { content: [{ type: 'text', text: JSON.stringify(v ?? {}, null, 1) }] }; } catch (e) { return { content: [{ type: 'text', text: e.message }], isError: true }; } }
  throw Object.assign(new Error('Unknown method ' + m.method), { code: -32601 });
}
let open = 0, ended = false; const leave = () => { if (ended && !open) process.exit(0); };
readline.createInterface({ input: process.stdin }).on('line', async (l) => { if (!l.trim()) return; let m; try { m = JSON.parse(l); } catch { return out({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON' } }); } if (m.id === undefined || m.method === undefined) return; open++; try { out({ jsonrpc: '2.0', id: m.id, result: await answer(m) }); } catch (e) { out({ jsonrpc: '2.0', id: m.id, error: { code: e.code || -32603, message: e.message } }); } open--; leave(); }).on('close', () => { ended = true; leave(); });
