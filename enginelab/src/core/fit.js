// Finds a turbo that really makes the boost one asks for, by trying them on the simulated dyno. Only when no turbo can, the exhaust behind it is opened.
import { clone, set, get, clean } from './spec.js';

const SIZES = [46, 52, 58, 64, 72, 82], share = (s, d) => { const from = s.ecu.redline * 0.55, up = d.rpm.flatMap((r, i) => (r >= from ? [Math.min(1, d.boost[i] / s.boost.psi)] : [])), all = d.boost.map((b) => Math.min(1, b / s.boost.psi)), mean = (a) => a.reduce((x, y) => x + y, 0) / a.length; return { top: mean(up), all: mean(all) }; };
export const reached = (d) => Math.max(...d.boost);

// run(spec, points) gives a dyno run. Returns { changes, psi, enough }.
export async function fitBoost(spec, run) {
  const base = {}, twin = spec.boost.type === 'twin'; let best = null;
  const rounds = [{ 'boost.stages': 'single' }, ...(twin ? [] : [{ 'boost.stages': 'compound' }]), { 'boost.stages': twin ? 'single' : 'compound', 'exhaust.pipeDia': Math.max(100, spec.exhaust.pipeDia), 'exhaust.tipDia': Math.max(100, spec.exhaust.tipDia), 'exhaust.cat': 'none', 'exhaust.muffler': ['none', 'straight'].includes(spec.exhaust.muffler) ? spec.exhaust.muffler : 'straight', 'boost.ar': 1 }];
  for (const round of rounds) {
    const tries = await Promise.all(SIZES.map(async (size) => { const c = { ...base, ...round, 'boost.size': size }, s = clone(spec); for (const [k, v] of Object.entries(c)) set(s, k, v); const t = clean(s), d = await run(t, 9); return { c, ...share(t, d), psi: reached(d) }; }));
    // Enough at the top comes first; among those that manage it, the one that wakes up soonest.
    for (const t of tries) { t.score = Math.min(0.93, t.top) * 3 + t.all * 0.5; if (!best || t.score > best.score) best = t; } if (best.top >= 0.93) break;
  }
  return { changes: Object.fromEntries(Object.entries(best.c).filter(([k, v]) => get(spec, k) !== v)), psi: Math.round(best.psi), enough: best.top >= 0.9 };
}
