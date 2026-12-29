// The Windows side of the app: the window, files, the game, and the door for Claude.
import { app, utilityProcess, BrowserWindow, ipcMain, dialog, shell, protocol, Menu } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import * as game from './game.js';
import { bridge, liveFolder, connect } from './bridge.js';
import { PARAMS, clean } from '../src/core/spec.js';

protocol.registerSchemesAsPrivileged([{ scheme: 'lab', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required'); if (process.env.ENGINE_LAB_DATA) app.setPath('userData', process.env.ENGINE_LAB_DATA);
if (!app.requestSingleInstanceLock()) app.quit();
let win = null, live = null, door = null, cars = null, reading = null, id = 0; const waiting = new Map(), data = (f) => path.join(app.getPath('userData'), f), docs = () => process.env.ENGINE_LAB_DOCS || path.join(app.getPath('documents'), 'Engine Lab');
const store = { read() { try { return JSON.parse(fs.readFileSync(data('settings.json'), 'utf8')); } catch { return {}; } }, write(o) { const f = data('settings.json'); fs.writeFileSync(f + '.tmp', JSON.stringify({ ...this.read(), ...o }, null, 1)); fs.renameSync(f + '.tmp', f); } };
const bin = () => { const b = game.find(process.env.ENGINE_LAB_GAME || store.read().game); if (!b) throw new Error('BeamNG.drive was not found on this computer. Pick its folder.'); return b; };

// A question to the window, answered there by the same code that the buttons use.
const run = (name, args) => new Promise((ok, no) => { if (!win) return no(new Error('The window is closed.')); const n = ++id, t = setTimeout(() => { waiting.delete(n); no(new Error('The app took too long to answer.')); }, 280000); waiting.set(n, (r) => { clearTimeout(t); r.error ? no(new Error(r.error)) : ok(r.ok); }); win.webContents.send('command', n, name, args); });
const engines = () => path.join(docs(), 'Engines'), safe = (n) => n.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/[. ]+$/, '').trim().slice(0, 60) || 'engine';
const library = () => { try { return fs.readdirSync(engines()).filter((f) => f.endsWith('.engine')).sort().flatMap((f) => { try { return [clean(JSON.parse(fs.readFileSync(path.join(engines(), f), 'utf8')))]; } catch { return []; } }); } catch { return []; } };
const script = () => path.join(__dirname, 'mcp.cjs'), configs = () => { const roam = app.getPath('appData'), list = [path.join(roam, 'Claude', 'claude_desktop_config.json')], pk = path.join(process.env.LOCALAPPDATA || '', 'Packages'); try { for (const d of fs.readdirSync(pk)) if (/^Claude_/i.test(d)) list.push(path.join(pk, d, 'LocalCache', 'Roaming', 'Claude', 'claude_desktop_config.json')); } catch { /* not installed from the store */ } return list.filter((f) => fs.existsSync(path.dirname(f))); };

const does = {
  info: () => ({ version: app.getVersion(), running: game.running() }),
  async cars(again) { const b = bin(); if (again === true || cars?.b !== b) cars = { b, g: await game.garage(b, game.userFolder(b)) }; const list = game.carList(cars.g); if (!list.length) throw new Error('No car with an engine was found in the game.'); return { list, left: game.leftOut(cars.g) }; },
  // One car as it stands in the showroom, for the window to draw. Read anew each time and kept nowhere.
  async car(name) { await does.cars(); const c = game.carList(cars.g).find((x) => x.id === name); if (!c) throw new Error('This car is not in your game: ' + name); reading?.kill(); const p = reading = utilityProcess.fork(path.join(__dirname, 'carworker.cjs')); return new Promise((ok, no) => { p.on('message', (m) => { if (m.step) { win?.webContents.send('step', m.step); return; } m.car ? ok(m.car) : no(new Error(m.error)); setTimeout(() => p.kill(), 5000); }); p.on('exit', () => { if (reading === p) reading = null; no(new Error('Reading this car was stopped.')); }); p.postMessage({ bin: cars.b, user: game.userFolder(cars.b), id: c.id, slots: c.fits, index: data('shapes.json') }); }); },
  installed: () => game.installed(game.userFolder(bin())),
  async removeMod(file) { const dir = game.userFolder(bin()); if (game.running()) throw new Error('Close BeamNG first.'); const m = game.installed(dir).find((x) => x.file === file); if (!m) throw new Error('This engine is not in the game.'); await shell.trashItem(path.join(dir, 'mods', m.file)); return game.installed(dir); },
  async pickGame() { const r = await dialog.showOpenDialog(win, { title: 'Folder of BeamNG.drive', properties: ['openDirectory'] }); if (r.canceled) return false; const b = game.normalize(r.filePaths[0]); if (!b) throw new Error('BeamNG.drive is not in that folder.'); store.write({ game: b }); return true; },
  async exportMod({ cars: ids, install, ...mod }) { await does.cars(); if (install && game.running()) throw new Error('Close BeamNG first, then install.'); const m = game.build(cars.g, mod, ids); let file; if (install) file = game.install(game.userFolder(cars.b), m.file, m.zip); else { const dir = path.join(docs(), 'Mods'); fs.mkdirSync(dir, { recursive: true }); file = path.join(dir, m.file); fs.writeFileSync(file, m.zip); shell.showItemInFolder(file); } return { file, cars: m.cars, skipped: m.skipped, bytes: m.zip.length, installed: !!install }; },
  library, saveEngine(s) { s = clean(s); fs.mkdirSync(engines(), { recursive: true }); fs.writeFileSync(path.join(engines(), safe(s.name) + '.engine'), JSON.stringify(s, null, 2)); return library(); },
  async removeEngine(n) { const f = path.join(engines(), safe(String(n)) + '.engine'); if (fs.existsSync(f)) await shell.trashItem(f); return library(); },
  async saveAs(name, bytes) { const r = await dialog.showSaveDialog(win, { defaultPath: path.join(docs(), safe(path.basename(name))) }); if (r.canceled) return null; fs.writeFileSync(r.filePath, bytes); return r.filePath; },
  // Only sound: nothing else on the computer is read for the window.
  read(p) { const ok = /\.(wav|ogg|flac|mp3|m4a|aac|opus|webm|zip)$/i, st = fs.statSync(p, { throwIfNoEntry: false }); if (!st) throw new Error('There is nothing at ' + p); const list = st.isDirectory() ? fs.readdirSync(p).filter((f) => ok.test(f)).map((f) => path.join(p, f)) : [p]; if (!list.length || !list.every((f) => ok.test(f))) throw new Error('There is no sound there. WAV, OGG, FLAC, MP3, M4A and mods as ZIP work.'); if (list.reduce((a, f) => a + fs.statSync(f).size, 0) > 1.5e9) throw new Error('That is too much at once.'); return list.map((f) => ({ name: path.basename(f), bytes: fs.readFileSync(f) })); },
  async shot() { return 'data:image/jpeg;base64,' + (await win.webContents.capturePage()).toJPEG(86).toString('base64'); },
  claudeInfo: () => ({ folder: live?.dir || docs(), command: `claude mcp add engine-lab -e ELECTRON_RUN_AS_NODE=1 -- "${process.execPath}" "${script()}" "${data('bridge.json')}"` }),
  connectClaude() { const f = configs(); if (!f.length) throw new Error('The Claude desktop app was not found on this computer. Install it, or use one of the other ways.'); connect(f, { command: process.execPath, args: [script(), data('bridge.json')], env: { ELECTRON_RUN_AS_NODE: '1' } }); return 'Done. Close the Claude app completely and open it again, then ask it to look at your engine.'; },
  reveal(p) { if (path.resolve(p).startsWith(path.resolve(docs()))) shell.openPath(path.resolve(p)); },
};
for (const [n, f] of Object.entries(does)) ipcMain.handle(n, async (e, ...a) => { if (!e.senderFrame?.url.startsWith('lab://app/')) return { error: 'Not allowed' }; try { return { ok: await f(...a) }; } catch (x) { return { error: x.message || String(x) }; } });
ipcMain.on('answer', (_, n, r) => { waiting.get(n)?.(r); waiting.delete(n); }); ipcMain.on('live', (_, s) => live?.write(s));

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null); const root = path.join(__dirname, 'ui');
  protocol.handle('lab', (q) => { const f = path.normalize(path.join(root, decodeURIComponent(new URL(q.url).pathname))); const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wav': 'audio/wav' }[path.extname(f)]; try { if (f.startsWith(root + path.sep) && type) return new Response(fs.readFileSync(f), { headers: { 'content-type': type.startsWith('text') ? type + '; charset=utf-8' : type } }); } catch { /* not there */ } return new Response('', { status: 404 }); });
  const values = Object.fromEntries(Object.entries(PARAMS).map(([k, p]) => [k, { is: p.label, ...(p.options ? { options: p.options } : p.flag ? { type: 'true or false' } : p.text ? { type: 'text' } : { unit: p.unit, from: p.min, to: p.max }), help: p.help }]));
  try { live = liveFolder(path.join(docs(), 'Claude'), { run, values, changed: (o) => win?.webContents.send('file', o) }); } catch (e) { console.error(e); } try { door = await bridge(data('bridge.json'), run); } catch (e) { console.error(e); }
  win = new BrowserWindow({ width: 1600, height: 940, minWidth: 1060, minHeight: 640, backgroundColor: '#0c0d0f', title: 'Engine Lab', show: false, webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
  win.once('ready-to-show', () => { win.maximize(); win.show(); }); win.on('closed', () => { win = null; }); win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('before-input-event', (_, i) => { if (i.type === 'keyDown' && i.key === 'F11') win.setFullScreen(!win.isFullScreen()); if (i.type === 'keyDown' && i.key === 'F12') win.webContents.toggleDevTools(); }); win.loadURL('lab://app/index.html' + (process.env.ENGINE_LAB_STILL ? '?still' : ''));
});
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } }); app.on('window-all-closed', () => app.quit()); app.on('will-quit', () => { door?.close(); live?.close(); });
