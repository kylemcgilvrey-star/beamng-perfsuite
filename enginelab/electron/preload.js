// The few things the window may ask of the computer.
import { contextBridge, ipcRenderer as ipc } from 'electron';
const ask = (name) => (...a) => ipc.invoke(name, ...a).then((r) => { if (r.error) throw new Error(r.error); return r.ok; });
contextBridge.exposeInMainWorld('lab', {
  ...Object.fromEntries(['info', 'cars', 'pickGame', 'exportMod', 'library', 'saveEngine', 'removeEngine', 'saveAs', 'read', 'shot', 'claudeInfo', 'connectClaude', 'reveal', 'car', 'installed', 'removeMod'].map((n) => [n, ask(n)])),
  live: (s) => ipc.send('live', s), answer: (id, r) => ipc.send('answer', id, r), onCommand: (fn) => ipc.on('command', (_, id, name, args) => fn(id, name, args)), onStep: (fn) => ipc.on('step', (_, text) => fn(text)), onFile: (fn) => ipc.on('file', (_, raw) => fn(raw)),
});
