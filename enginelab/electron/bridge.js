// The door for Claude: a small server that only programs on this computer can reach, and only with the key from a file in the person's own folder.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { TOOLS, checkArgs } from '../src/app/tools.js';

export function bridge(file, run) {
  const key = crypto.randomBytes(24).toString('hex'), right = Buffer.from('Bearer ' + key), okKey = (h) => { const b = Buffer.from(String(h || '')); return b.length === right.length && crypto.timingSafeEqual(b, right); };
  const server = http.createServer((q, r) => {
    const say = (code, o) => { const t = JSON.stringify(o); r.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); r.end(t); };
    // A web page must never get in, even one that points its own name at this computer.
    if (q.headers.origin || !/^127\.0\.0\.1:\d+$/.test(q.headers.host || '') || !okKey(q.headers.authorization)) return say(403, { error: 'Not allowed' });
    if (q.method !== 'POST' || q.url !== '/run') return say(404, { error: 'Not found' });
    let size = 0; const bits = []; q.on('data', (b) => { size += b.length; if (size > 1e6) { say(413, { error: 'Too much' }); q.destroy(); } else bits.push(b); }); q.on('end', async () => { if (size > 1e6) return; try { const { name, args } = JSON.parse(Buffer.concat(bits).toString('utf8')); checkArgs(name, args || {}); say(200, { ok: await run(name, args || {}) }); } catch (e) { say(200, { error: e.message || String(e) }); } });
  });
  return new Promise((ok, no) => { server.on('error', no); server.listen(0, '127.0.0.1', () => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ port: server.address().port, key }), { mode: 0o600 }); ok({ server, close: () => { try { fs.rmSync(file, { force: true }); } catch { /* gone already */ } server.close(); } }); }); });
}

const README = `Engine Lab, folder for Claude
=============================

engine.json   The engine that is open in the app right now. Change values in it and save: the app shows and sounds the change at once,
              marked as Claude's, and the person can undo it. Add "why": "one sentence" to say what the change is for.
status.json   Written by the app: firing order, last dyno run, and what every value means and its limits. Read this first.
inbox/        For everything else. Put a file such as inbox/1.json with {"tool": "dyno", "args": {}} in here.
outbox/       The answer comes back under the same name, as {"ok": ...} or {"error": "..."}. Pictures are saved next to it as .jpg.

Tools: ${TOOLS.map((t) => t.name).join(', ')}.
What they take:
${TOOLS.map((t) => `  ${t.name} ${JSON.stringify(t.schema.properties)}\n      ${t.description}`).join('\n')}

Engine Lab has to be open. Write files completely before giving them their final name.
`;
// The same through files, for a Claude that can only reach a folder.
export function liveFolder(dir, { run, changed, values }) {
  const at = (f) => path.join(dir, f), last = { text: '' }; for (const d of ['', 'inbox', 'outbox']) fs.mkdirSync(at(d), { recursive: true }); fs.writeFileSync(at('README.txt'), README);
  const whole = (f, t) => { fs.writeFileSync(f + '.tmp', t); fs.renameSync(f + '.tmp', f); }; const busy = new Set(); let bad = '';
  const look = async () => {
    try { const t = fs.readFileSync(at('engine.json'), 'utf8'); if (t !== last.text && t !== bad) { try { const o = JSON.parse(t); last.text = t; changed(o); } catch { bad = t; } } } catch { /* not there for a moment */ }
    let list = []; try { list = fs.readdirSync(at('inbox')).filter((f) => /^[\w .-]+\.json$/i.test(f) && !busy.has(f)).sort(); } catch { return; }
    for (const f of list) { let j; try { if (fs.statSync(at('inbox/' + f)).size > 1e6) throw new Error('Too much'); j = JSON.parse(fs.readFileSync(at('inbox/' + f), 'utf8')); } catch (e) { const age = Date.now() - (fs.statSync(at('inbox/' + f), { throwIfNoEntry: false })?.mtimeMs || 0); if (age < 2500) continue; j = null; fs.rmSync(at('inbox/' + f), { force: true }); whole(at('outbox/' + f), JSON.stringify({ error: 'Could not read this: ' + e.message })); continue; } busy.add(f); fs.rmSync(at('inbox/' + f), { force: true });
      Promise.resolve().then(() => { checkArgs(j.tool, j.args || {}); return run(j.tool, j.args || {}); }).then((v) => { if (v?.image) { const m = v.image.match(/^data:image\/(\w+);base64,(.*)$/s), n = f.replace(/\.json$/i, m[1] === 'png' ? '.png' : '.jpg'); fs.writeFileSync(at('outbox/' + n), Buffer.from(m[2], 'base64')); v = { picture: 'outbox/' + n }; } whole(at('outbox/' + f), JSON.stringify({ ok: v }, null, 1)); }).catch((e) => { try { whole(at('outbox/' + f), JSON.stringify({ error: e.message })); } catch { /* the folder is gone */ } }).finally(() => busy.delete(f)); }
  };
  let queued = null; const timer = setInterval(look, 350); timer.unref?.();
  return { dir, close: () => clearInterval(timer), write(s) { queued = s; clearTimeout(this.t); this.t = setTimeout(() => { try { const text = JSON.stringify(queued.spec, null, 2); let now = ''; try { now = fs.readFileSync(at('engine.json'), 'utf8'); } catch { /* the first time */ } if (now && now !== last.text && now !== bad && last.text) return look().then(() => 0); last.text = text; whole(at('engine.json'), text); whole(at('status.json'), JSON.stringify({ engine: queued.facts, dyno: queued.dyno, recording: queued.recording, values }, null, 1)); } catch { /* a read-only folder: the other ways still work */ } }, 250); } };
}

// Adds Engine Lab to the Claude app's own list of tools, and leaves the rest of that file as it is.
export function connect(files, entry) {
  const done = []; for (const f of files) { let j = {}; if (fs.existsSync(f)) { const t = fs.readFileSync(f, 'utf8'); if (t.trim()) { try { j = JSON.parse(t.replace(/^\uFEFF/, '')); } catch { throw new Error(`${f} is not valid JSON, so nothing was changed. Repair it first.`); } fs.writeFileSync(f + '.before-engine-lab', t); } } if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error(`${f} was not understood, so nothing was changed.`); j.mcpServers = { ...(j.mcpServers || {}), 'engine-lab': entry }; fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f + '.tmp', JSON.stringify(j, null, 2)); fs.renameSync(f + '.tmp', f); done.push(f); } return done;
}
