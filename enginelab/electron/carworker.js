// Reads a car in a process of its own: it takes a few seconds and a lot of memory, and the window must not wait for either.
import fs from 'node:fs';
import { loadCar } from './car.js';

process.parentPort.once('message', ({ data: { bin, user, id, slots, index } }) => {
  const say = (m) => process.parentPort.postMessage(m);
  try {
    let known = []; try { known = JSON.parse(fs.readFileSync(index, 'utf8')); } catch { /* the first car */ } const keep = new Map(Array.isArray(known) ? known : []), had = keep.size;
    const car = loadCar(bin, user, id, { slots, keep, step: (text) => say({ step: text }) }); say({ car });
    // Which file holds which shape. It saves looking through all of them again.
    if (keep.size !== had) try { fs.writeFileSync(index + '.new', JSON.stringify([...keep].slice(-6000))); fs.renameSync(index + '.new', index); } catch { /* then it is slow again next time */ }
  } catch (e) { say({ error: e.message || String(e) }); }
});
