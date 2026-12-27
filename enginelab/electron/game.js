// Finds BeamNG.drive, reads its cars and puts finished mods into it. Same places as the hub looks (installer/Game.cs).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { inflateRawSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { zipSync, strToU8 } from 'fflate';
import { Garage, NOT, parse, carList, modFiles } from '../src/core/beamng.js';

const EXE = 'BeamNG.drive.x64.exe', is = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };

// Reads single files out of a large zip without loading all of it.
export class Zip {
  constructor(file) {
    this.fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(this.fd).size, tail = this.at(Math.max(0, size - 65600), Math.min(size, 65600)), e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); if (e < 0) throw new Error('Not a zip file'); let count = tail.readUInt16LE(e + 10), len = tail.readUInt32LE(e + 12), off = tail.readUInt32LE(e + 16);
      if (off === 0xffffffff || count === 0xffff || len === 0xffffffff) { const l = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 6, 7])); if (l < 0) throw new Error('Not a zip file'); const b = this.at(Number(tail.readBigUInt64LE(l + 8)), 56); count = Number(b.readBigUInt64LE(32)); len = Number(b.readBigUInt64LE(40)); off = Number(b.readBigUInt64LE(48)); }
      const d = this.at(off, len); this.list = []; for (let p = 0, i = 0; i < count && p + 46 <= d.length && d.readUInt32LE(p) === 0x02014b50; i++) { const n = d.readUInt16LE(p + 28), x = d.readUInt16LE(p + 30), c = d.readUInt16LE(p + 32); let at = d.readUInt32LE(p + 42), z = d.readUInt32LE(p + 20); const full = d.readUInt32LE(p + 24); if (at === 0xffffffff || z === 0xffffffff) for (let q = p + 46 + n; q + 4 <= p + 46 + n + x;) { const id = d.readUInt16LE(q), s = d.readUInt16LE(q + 2); if (id === 1) { let v = q + 4; if (full === 0xffffffff) v += 8; if (z === 0xffffffff) { z = Number(d.readBigUInt64LE(v)); v += 8; } if (at === 0xffffffff) at = Number(d.readBigUInt64LE(v)); } q += 4 + s; } this.list.push({ name: d.toString('utf8', p + 46, p + 46 + n), how: d.readUInt16LE(p + 10), z, at }); p += 46 + n + x + c; }
    } catch (e) { this.close(); throw e; }
  }
  at(pos, len) { const b = Buffer.alloc(len); let n = 0; while (n < len) { const r = fs.readSync(this.fd, b, n, len - n, pos + n); if (!r) break; n += r; } return b; }
  read(e) { const h = this.at(e.at, 30), d = this.at(e.at + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), e.z); return e.how ? inflateRawSync(d, { maxOutputLength: 64e6 }) : d; }
  close() { fs.closeSync(this.fd); }
}

const reg = (key, name) => { try { const t = execFileSync('reg', ['query', key, '/v', name], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); return t.match(/REG_\w+\s+(.+?)\s*$/m)?.[1] || null; } catch { return null; } };
export const libraries = (vdf) => [...vdf.matchAll(/"path"\s+"([^"]+)"/g)].map((m) => m[1].replace(/\\\\/g, '\\'));
export function normalize(p) { if (!p) return null; p = p.trim().replace(/^"|"$/g, ''); try { if (fs.statSync(p).isFile()) p = path.dirname(p); } catch { return null; } for (const q of [p, path.join(p, 'Bin64'), path.join(path.dirname(p), 'Bin64')]) if (is(path.join(q, EXE))) return path.resolve(q); return null; }
export function find(chosen) {
  const own = normalize(chosen); if (own) return own; if (process.platform !== 'win32') return null; const hub = normalize(reg('HKCU\\Software\\BeamNG Performance Suite', 'Game')); if (hub) return hub;
  const steam = [['HKCU\\Software\\Valve\\Steam', 'SteamPath'], ['HKLM\\SOFTWARE\\WOW6432Node\\Valve\\Steam', 'InstallPath'], ['HKLM\\SOFTWARE\\Valve\\Steam', 'InstallPath']].map(([k, n]) => reg(k, n)).filter(Boolean).map((s) => s.replace(/\//g, '\\')), all = [...steam];
  for (const s of steam) for (const f of ['steamapps\\libraryfolders.vdf', 'config\\libraryfolders.vdf']) try { all.push(...libraries(fs.readFileSync(path.join(s, f), 'utf8'))); } catch { /* not there */ }
  for (const d of 'CDEFGHIJ') for (const p of ['SteamLibrary', 'Steam', 'Program Files (x86)\\Steam', 'Games\\SteamLibrary']) all.push(`${d}:\\${p}`);
  const found = [...new Set(all)].map((l) => path.join(l, 'steamapps\\common\\BeamNG.drive\\Bin64')).filter((b) => is(path.join(b, EXE))); return found.sort((a, b) => is(path.join(b, '..\\..\\..\\appmanifest_284160.acf')) - is(path.join(a, '..\\..\\..\\appmanifest_284160.acf')))[0] || null;
}
export function userFolder(bin64) {
  const root = path.dirname(bin64); try { const ini = fs.readFileSync(path.join(root, 'startup.ini'), 'utf8'), sec = ini.split(/^\s*\[/m).find((s) => /^filesystem\]/i.test(s)), set = sec?.match(/^\s*UserPath\s*=\s*(.+?)\s*$/im)?.[1]?.replace(/^"|"$/g, ''); if (set) { const p = path.resolve(root, set); return is(path.join(p, 'settings')) && !is(path.join(p, 'current')) ? p : path.join(p, 'current'); } } catch { /* the usual place */ }
  return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData/Local'), 'BeamNG', 'BeamNG.drive', 'current');
}
export const running = () => { if (process.platform !== 'win32') return false; try { return execFileSync('tasklist', ['/FI', `IMAGENAME eq ${EXE}`, '/NH'], { encoding: 'utf8', windowsHide: true }).includes('BeamNG'); } catch { return false; } };

// Every part next to an engine, from the game's own cars.
export async function garage(bin64) {
  const dir = path.join(path.dirname(bin64), 'content', 'vehicles'); if (!is(dir)) throw new Error(`The game's cars aren't at ${dir}.`); const g = new Garage(), files = fs.readdirSync(dir).filter((f) => /\.zip$/i.test(f) && !NOT.includes(f.slice(0, -4).toLowerCase())).sort(); g.unread = [];
  for (const f of files) {
    await new Promise((r) => setImmediate(r)); let z; try { z = new Zip(path.join(dir, f)); } catch { g.unread.push(f); continue; }
    try { for (const e of z.list) { const at = e.name.split('/'); if (at.length < 3 || at[0].toLowerCase() !== 'vehicles') continue; if (at.length === 3 && at[2].toLowerCase() === 'info.json') { try { const i = parse(z.read(e).toString('utf8')); g.names[at[1]] = [i.Brand, i.Name].filter((x) => typeof x === 'string').join(' ') || at[1]; } catch { /* the folder name does */ } continue; } if (!/\.jbeam$/i.test(e.name)) continue; let t; try { t = z.read(e).toString('utf8'); } catch { continue; } if (!t.includes('"mainEngine"')) continue; try { g.add(at[1], parse(t)); } catch { /* a file the game can't read either */ } } } finally { z.close(); }
  }
  return g;
}
export { carList };
export function build(g, mod, cars) { const m = modFiles(g, mod, cars); return { ...m, zip: zipSync(Object.fromEntries(Object.entries(m.files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : [v, { level: 1 }]])), { level: 6, mtime: new Date(2026, 0, 1) }) }; }
// First beside it and then renamed, so a full disk never leaves half a mod.
export function install(user, name, zip) { if (!is(user)) throw new Error('Start BeamNG once and close it, then try again. It has to make its settings folder first.'); const dir = path.join(user, 'mods'), to = path.join(dir, name); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(to + '.new', zip); fs.renameSync(to + '.new', to); return to; }
