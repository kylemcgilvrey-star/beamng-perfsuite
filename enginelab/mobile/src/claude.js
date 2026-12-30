// Claude on a phone. Nothing can reach into an app there, so the engine goes to the Claude app as text, and Claude's answer comes back the same way.
import { PARAMS, SECTIONS, get } from '../../src/core/spec.js';

const limits = (p) => (p.options ? Object.keys(p.options).join('|') : p.flag ? 'true|false' : p.text ? 'text' : `${p.min}..${p.max}${p.unit ? ' ' + p.unit : ''}`);
export function question(lab, ask) {
  const s = lab.spec, lines = Object.keys(SECTIONS).filter((k) => k !== 'car').flatMap((k) => ['', `# ${SECTIONS[k]}`, ...Object.entries(PARAMS).filter(([p]) => p.startsWith(k + '.')).map(([p, d]) => `${p} = ${JSON.stringify(get(s, p))} (${d.label}; ${limits(d)})`)]), d = lab.short(lab.dynoNow);
  return [`This is an engine from my app Engine Lab. ${ask || 'Look at it and tell me how to make it better.'}`, '', 'The app works out power and sound from these values. Explain briefly what you would change and why. Then end with one JSON block in exactly this form, so that I can paste your answer into the app:', '{"why": "one short sentence", "changes": {"exhaust.primaryLength": 520}}', 'Use only paths from the list, and stay within their limits.', '', 'Facts: ' + JSON.stringify(lab.facts()), ...(d ? ['Dyno: ' + JSON.stringify({ peak_power: d.peak_power, peak_torque: d.peak_torque, rpm: d.rpm, torque_nm: d.torque_nm, knock: d.knock, boost_psi: d.boost_psi })] : []), ...lines].join('\n');
}
// The last JSON in the text that holds changes. Claude writes words around it.
export function answer(text) {
  text = String(text); let found = null;
  for (let i = text.indexOf('{'); i >= 0; i = text.indexOf('{', i + 1)) {
    let deep = 0, quote = false, end = -1; for (let j = i; j < text.length; j++) { const c = text[j]; if (quote) { if (c === '\\') j++; else if (c === '"') quote = false; } else if (c === '"') quote = true; else if (c === '{') deep++; else if (c === '}' && !--deep) { end = j; break; } }
    if (end < 0) continue; try { const o = JSON.parse(text.slice(i, end + 1)); if (o && typeof o.changes === 'object' && o.changes && !Array.isArray(o.changes)) { found = o; i = end; } } catch { /* some other bracket */ }
  }
  if (!found) throw new Error('There are no changes in that text. Copy Claude\'s whole answer, with the block in curly brackets at its end.');
  const all = Object.keys(found.changes), good = all.filter((p) => Object.hasOwn(PARAMS, p) && !p.startsWith('car.')); if (!good.length) throw new Error('None of the values in that answer exist in this app.');
  return { changes: Object.fromEntries(good.map((p) => [p, found.changes[p]])), why: String(found.why || '').slice(0, 300), unknown: all.filter((p) => !good.includes(p)) };
}
export async function use(lab, text) {
  const a = answer(text), r = await lab.command('set_values', { changes: a.changes, ...(a.why ? { why: a.why } : {}) });
  if (a.unknown.length) lab.say(`Left out, because this app has no such value: ${a.unknown.join(', ')}.`, 'claude'); return r;
}
