// Runs the engine at every speed that BeamNG needs, spread over the workers.
import { zipSync, strToU8 } from 'fflate';
import { speeds } from '../core/render.js';
import { wav } from '../core/dsp.js';
import { clone } from '../core/spec.js';

export async function renderMod(spec, bank, pool, step = () => {}) {
  spec = clone(spec); const list = speeds(spec), total = list.length * 2 + 3; let done = 0; const tick = (v) => { done++; step(done / total, `Recording the engine, ${Math.min(done, total - 3)} of ${total - 3}`); return v; };
  const blown = spec.boost.type !== 'none', bare = clone(spec); bare.boost.type = 'none';
  const [curve, natural, ...raw] = await Promise.all([pool.run('dyno', { spec, points: 24 }).then(tick), blown ? pool.run('dyno', { spec: bare, points: 24 }).then(tick) : Promise.resolve(null).then(tick), ...[false, true].flatMap((on) => list.map((rpm) => pool.run('loop', { spec, rpm, on }).then(tick)))]);
  step(0.96, 'Mixing'); const loops = (await pool.run('finish', { spec, raw, bank })).map((l) => ({ rpm: l.rpm, on: l.on, exhaust: wav(l.exhaust, 44100), engine: wav(l.engine, 44100) })); step(1);
  return { spec, curve, natural, loops };
}
export const loopZip = ({ spec, loops }) => zipSync({ 'engine.json': strToU8(JSON.stringify(spec, null, 2)), ...Object.fromEntries(loops.flatMap((l) => ['exhaust', 'engine'].map((k) => [`${k}_${l.on ? 'on' : 'off'}_${l.rpm}.wav`, l[k]]))) }, { level: 1 });
