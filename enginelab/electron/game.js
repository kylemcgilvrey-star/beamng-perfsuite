// Finds BeamNG.drive, reads its cars and puts finished mods into it. Same places as the hub looks (installer/Game.cs).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { inflateRawSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { zipSync, strToU8 } from 'fflate';
import { Garage, NOT, parse, carList, leftOut, modFiles, KEY } from '../src/core/beamng.js';

const EXE = 'BeamNG.drive.x64.exe', is = (p) => { try { fs.accessSync(p); return true; } catch { return false; } };

// Reads single files out of a large zip without loading all of it.
export class Zip {
  constructor(file) {
    this.fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(this.fd).size, tail = this.at(Math.max(0, size - 65600), Math.min(size, 65600)), e = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6])); if (e < 0) throw new Error('Not a zip file'); let count = tail.readUInt16LE(e + 10), len = tail.readUInt32LE(e + 12), off = tail.readUInt32LE(e + 16);
      if (off === 0xffffffff || count === 0xffff || len === 0xffffffff) { const l = tail.lastIndexOf(Buffer.from([0x50, 0x4b, 6, 7])); if (l < 0) throw new Error('Not a zip file'); const b = this.at(Number(tail.readBigUInt64LE(l + 8)), 56); count = Number(b.readBigUInt64LE(32)); len = Number(b.readBigUInt64LE(40)); off = Number(b.readBigUInt64LE(48)); }
      const d = this.at(off, len); this.list = []; for (let p = 0, i = 0; i < count && p + 46 <= d.length && d.readUInt32LE(p) === 0x02014b50; i++) { const n = d.readUInt16LE(p + 28), x = d.readUInt16LE(p + 30), c = d.readUInt16LE(p + 32); let at = d.readUInt32LE(p + 42), z = d.readUInt32LE(p + 20); const full = d.readUInt32LE(p + 24); if (at === 0xffffffff || z === 0xffffffff) for (let q = p + 46 + n; q + 4 <= p + 46 + n + x;) { const id = d.readUInt16LE(q), s = d.readUInt16LE(q + 2); if (id === 1) { let v = q + 4; if (full === 0xffffffff) v += 8; if (z === 0xffffffff) { z = Number(d.readBigUInt64LE(v)); v += 8; } if (at === 0xffffffff) at = Number(d.readBigUInt64LE(v)); } q += 4 + s; } this.list.push({ name: d.toString('utf8', p + 46, p + 46 + n), how: d.readUInt16LE(p + 10), z, at, full }); p += 46 + n + x + c; }
    } catch (e) { this.close(); throw e; }
  }
  at(pos, len) { const b = Buffer.alloc(len); let n = 0; while (n < len) { const r = fs.readSync(this.fd, b, n, len - n, pos + n); if (!r) break; n += r; } return b; }
  read(e) { const h = this.at(e.at, 30), d = this.at(e.at + 30 + h.readUInt16LE(26) + h.readUInt16LE(28), e.z); return e.how ? inflateRawSync(d, { maxOutputLength: 512e6 }) : d; }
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

// A mod that lies there unpacked, read like a zip.
export class Folder {
  constructor(dir) { this.dir = dir; this.list = []; const walk = (d, depth) => { let l; try { l = fs.readdirSync(path.join(dir, d), { withFileTypes: true }); } catch { return; } for (const e of l) { const n = d ? d + '/' + e.name : e.name; if (e.isDirectory()) { if (depth < 8) walk(n, depth + 1); } else this.list.push({ name: n }); } }; for (const v of fs.readdirSync(dir)) if (v.toLowerCase() === 'vehicles') walk(v, 1); }
  read(e) { return fs.readFileSync(path.join(this.dir, e.name)); }
  close() {}
}
const split = (e) => { const at = e.name.split('/'); return at.length > 2 && at[0].toLowerCase() === 'vehicles' ? at : null; }, isLua = (at) => at[2].toLowerCase() === 'lua' && /\.lua$/i.test(at.at(-1)), isInfo = (at) => at.length === 3 && at[2].toLowerCase() === 'info.json';
const tell = (g, z, e, folder, words) => { try { g.about(folder, parse(z.read(e).toString('utf8')), words); } catch { g.names[folder] ??= folder; } };
function part(g, z, e, folder) { let t; try { t = z.read(e).toString('utf8'); } catch { return; } g.note(folder, t); if (!t.includes('"mainEngine"')) return; try { g.add(folder, parse(t)); } catch { /* a file the game can't read either */ } }
const breath = () => new Promise((r) => setImmediate(r));

// All mods: zips in the mods folder and the folders below it, and unpacked ones. The game keeps in db.json which of them are switched off.
export function modsIn(user) {
  const dir = path.join(user, 'mods'), out = [], off = new Set(); try { for (const m of Object.values(JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8')).mods || {})) if (m.active === false && typeof m.fullpath === 'string') off.add(m.fullpath.toLowerCase().replace(/^\/?mods\//, '').replace(/\/$/, '')); } catch { /* then all of them are on */ }
  const put = (n, unpacked) => out.push({ name: n, file: path.join(dir, n), unpacked, off: off.has(n.toLowerCase()) }), look = (d, depth) => { let l; try { l = fs.readdirSync(path.join(dir, d), { withFileTypes: true }); } catch { return; } for (const e of l) { const n = d ? d + '/' + e.name : e.name; if (e.isDirectory()) { if (d.toLowerCase() === 'unpacked') put(n, true); else if (depth < 3) look(n, depth + 1); } else if (/\.zip$/i.test(e.name) && !/^enginelab_/i.test(e.name)) put(n, false); } };
  look('', 0); return out.sort((a, b) => a.off - b.off || (a.name < b.name ? -1 : 1));
}

// Every part next to an engine, from the game's own cars and from the cars that mods bring.
export async function garage(bin64, user) {
  const root = path.dirname(bin64), dir = path.join(root, 'content', 'vehicles'); if (!is(dir)) throw new Error(`The game's cars aren't at ${dir}.`); const g = new Garage(), files = fs.readdirSync(dir).filter((f) => /\.zip$/i.test(f) && !NOT.includes(f.slice(0, -4).toLowerCase())).sort(); g.unread = [];
  let words = {}; try { words = JSON.parse(fs.readFileSync(path.join(root, 'locales/translations/en-US/vehiclesGenerated.translation.json'), 'utf8')); } catch { /* the folder names do */ }
  for (const f of files) {
    await breath(); let z; try { z = new Zip(path.join(dir, f)); } catch { g.unread.push(f); continue; }
    try { for (const e of z.list) { const at = split(e); if (!at) continue; if (isInfo(at)) tell(g, z, e, at[1], words); else if (/\.jbeam$/i.test(e.name)) part(g, z, e, at[1]); else if (isLua(at)) g.script(at[1], z.read(e).toString('utf8')); } } finally { z.close(); }
  }
  // Mods that only change one of the game's cars are not read: an engine of theirs is no measure of how one sits in it.
  const have = new Set([...Object.keys(g.names), ...files.map((f) => f.slice(0, -4))].map((n) => n.toLowerCase()).concat('common', NOT));
  for (const m of user ? modsIn(user) : []) {
    await breath(); let z; try { z = m.unpacked ? new Folder(m.file) : new Zip(m.file); } catch { g.unread.push(m.name); continue; }
    try {
      const all = z.list.map((e) => [e, split(e)]).filter(([, at]) => at), cars = new Set(); for (const [e, at] of all) if (isInfo(at) && !have.has(at[1].toLowerCase())) { have.add(at[1].toLowerCase()); cars.add(at[1]); tell(g, z, e, at[1], words); } if (!cars.size) continue;
      const own = 'common:' + m.name; for (const c of cars) { g.shared.set(c, own); g.mods.set(c, { file: m.name, off: m.off }); }
      for (const [e, at] of all) if (/\.jbeam$/i.test(e.name)) { if (cars.has(at[1])) part(g, z, e, at[1]); else if (at[1].toLowerCase() === 'common') part(g, z, e, own); } else if (isLua(at) && cars.has(at[1])) g.script(at[1], z.read(e).toString('utf8'));
    } finally { z.close(); }
  }
  return g;
}
// The engines this app put into the game: which cars have them, and whether they were made by an older version.
export function installed(user) {
  const dir = path.join(user, 'mods'); let l; try { l = fs.readdirSync(dir).filter((f) => /^enginelab_.*\.zip$/i.test(f)).sort(); } catch { return []; }
  return l.flatMap((file) => { let z; try { z = new Zip(path.join(dir, file)); } catch { return []; } try { const e = z.list.find((x) => /^enginelab\/[^/]+\.engine$/.test(x.name)); let spec = null; try { spec = JSON.parse(z.read(e).toString('utf8')); } catch { /* from before it was kept in there */ } return [{ file, spec, name: spec?.name || file.slice(10, -4), cars: [...new Set(z.list.map((x) => x.name.match(/^vehicles\/([^/]+)\/enginelab\/./)?.[1]).filter(Boolean))], old: !z.list.some((x) => x.name.endsWith(`/${KEY}.lua`)) }]; } finally { z.close(); } });
}
export { carList, leftOut };
export function build(g, mod, cars) { const m = modFiles(g, mod, cars); return { ...m, zip: zipSync(Object.fromEntries(Object.entries(m.files).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : [v, { level: 1 }]])), { level: 6, mtime: new Date(2026, 0, 1) }) }; }
// First beside it and then renamed, so a full disk never leaves half a mod.
export function install(user, name, zip) { if (!is(user)) throw new Error('Start BeamNG once and close it, then try again. It has to make its settings folder first.'); const dir = path.join(user, 'mods'), to = path.join(dir, name); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(to + '.new', zip); fs.renameSync(to + '.new', to); return to; }
