// Runs the engine at every speed that BeamNG needs, spread over the workers.
import { zipSync, strToU8 } from 'fflate';
import { speeds, LOADS, PLACES, BRAKE, brakes } from '../core/render.js';
import { wav } from '../core/dsp.js';
import { clone } from '../core/spec.js';

export async function renderMod(spec, bank, pool, step = () => {}) {
  spec = clone(spec); const list = speeds(spec), slowing = brakes(spec), total = list.length * LOADS.length + slowing.length + 3; let done = 0; const tick = (v) => { done++; step(done / total, `Recording the engine, ${Math.min(done, total - 3)} of ${total - 3}`); return v; };
  const blown = spec.boost.type !== 'none', bare = clone(spec); bare.boost.type = 'none';
  const points = spec.block.strokes === 'two' ? 40 : 24, [curve, natural] = await Promise.all([pool.run('dyno', { spec, points }).then(tick), blown ? pool.run('dyno', { spec: bare, points }).then(tick) : Promise.resolve(null).then(tick)]);
  const most = (rpm) => { const i = Math.max(1, curve.rpm.findIndex((r) => r >= rpm)), a = curve.rpm[i - 1], x = Math.max(0, Math.min(1, (rpm - a) / (curve.rpm[i] - a))); return rpm > curve.rpm.at(-1) ? curve.torque.at(-1) : curve.torque[i - 1] * (1 - x) + curve.torque[i] * x; };
  const raw = await Promise.all(LOADS.flatMap((load) => list.map((rpm) => pool.run('loop', { spec, rpm, load, most: most(rpm) }).then(tick))).concat(slowing.map((rpm) => pool.run('loop', { spec, rpm, load: BRAKE }).then(tick))));
  step(0.96, 'Mixing'); const [mixed, spun] = await Promise.all([pool.run('finish', { spec, raw, bank }), pool.run('turbo', { spec, raw })]), turbo = spun && { full: spun.full, lift: { loud: spun.lift.loud, wav: wav(spun.lift.sound, 44100) }, loops: spun.loops.map((l) => ({ ...l, turbo: wav(l.turbo, 44100) })) }, brake = mixed.filter((l) => l.load === BRAKE).map((l) => ({ rpm: l.rpm, nm: l.nm, exhaust: wav(l.exhaust, 44100) })), loops = mixed.filter((l) => l.load !== BRAKE).map((l) => ({ rpm: l.rpm, load: l.load, ...Object.fromEntries(PLACES.map((k) => [k, wav(l[k], 44100)])) })); step(1);
  return { spec, curve, natural, loops, turbo, brake };
}
export const loopName = (which, load, rpm) => `${which}_${load === 0 ? 'off' : load === 1 ? 'on' : 'load' + Math.round(load * 100)}_${rpm}.wav`;
export const loopZip = ({ spec, loops }) => zipSync({ 'engine.json': strToU8(JSON.stringify(spec, null, 2)), ...Object.fromEntries(loops.flatMap((l) => PLACES.map((k) => [loopName(k, l.load, l.rpm), l[k]]))) }, { level: 1 });
