// Shows mobile/out/www to a browser, for the tests.
import http from 'node:http';
import { readFileSync } from 'node:fs';
import path from 'node:path';
const www = path.join(import.meta.dirname, '../out/www'), TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wav': 'audio/wav' };
export const serve = () => new Promise((ok) => { const s = http.createServer((q, r) => { const f = path.join(www, path.normalize(new URL(q.url, 'http://x').pathname)); try { const b = readFileSync(f); r.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); r.end(b); } catch { r.writeHead(404); r.end(); } }).listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() })); });
