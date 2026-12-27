// Files the person picks: recordings, folders of loops, or BeamNG mods with engine sounds.
import { unzipSync, strFromU8 } from 'fflate';
import { readName } from '../core/recording.js';
import { readWav } from '../core/dsp.js';

const AUDIO = /\.(wav|ogg|flac|mp3|m4a|aac|opus|webm)$/i;
async function decode(name, bytes) {
  if (/\.wav$/i.test(name)) { try { const w = readWav(bytes); return w; } catch { /* an unusual WAV: the browser may still know it */ } }
  const c = new OfflineAudioContext(1, 1, 48000); try { const a = await c.decodeAudioData(bytes.slice().buffer); return { x: mono(Array.from({ length: a.numberOfChannels }, (_, i) => a.getChannelData(i))), fs: a.sampleRate }; } catch { throw new Error(`${name} could not be read as sound.`); }
}
const mono = (c) => { if (c.length === 1) return Float32Array.from(c[0]); const y = new Float32Array(c[0].length); for (const a of c) for (let i = 0; i < y.length; i++) y[i] += a[i] / c.length; return y; };
const bytesOf = async (f) => new Uint8Array(await f.arrayBuffer());

// The game's own list of loops: [[[path, rpm] ...off the pedal], [...on it]].
export function readBlend(text) { const j = JSON.parse(text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"])\/\/[^\n]*/g, '$1').replace(/,(\s*[\]}])/g, '$1')); return (j.samples || []).flatMap((l, on) => l.map((e) => (Array.isArray(e) ? { path: String(e[0]), rpm: Number(e[1]), on: on === 1 } : null))).filter((e) => e && e.rpm > 0 && e.path); }

export async function importFiles(files, { cylinders = 8, bank, pins, scale = 1 } = {}, { pool, say = () => {} }) {
  const zips = files.filter((f) => /\.zip$/i.test(f.name)); let list = files.filter((f) => AUDIO.test(f.name)).map((f) => ({ name: f.name, get: () => bytesOf(f) }));
  if (zips.length) {
    say('Looking through the mod'); const all = {}; for (const z of zips) Object.assign(all, unzipSync(await bytesOf(z), { filter: (f) => (AUDIO.test(f.name) || /\.sfxBlend2D\.json$/i.test(f.name)) && f.originalSize < 200e6 }));
    const blends = Object.keys(all).filter((n) => /\.sfxBlend2D\.json$/i.test(n)), low = Object.fromEntries(Object.keys(all).map((n) => [n.toLowerCase().replace(/^\//, ''), n]));
    if (blends.length) {
      const names = blends.map((n) => n.split('/').pop().replace(/\.sfxBlend2D\.json$/i, '')); let i = bank ? names.indexOf(bank) : blends.length === 1 ? 0 : -1; if (i < 0) return { choose: names };
      const entries = readBlend(strFromU8(all[blends[i]])), out = []; say(`Reading ${entries.length} loops`); for (const e of entries) { const k = low[e.path.toLowerCase().replace(/^\//, '')] || low[(blends[i].split('/').slice(0, -1).join('/') + '/' + e.path).toLowerCase()]; if (k) out.push({ ...(await decode(k, all[k])), rpm: e.rpm, on: e.on }); }
      if (!out.length) throw new Error('This mod only uses sounds of the game itself, so there is nothing to import.'); return { bank: await pool.run('loops', { list: out, options: { cylinders, name: names[i] } }) };
    }
    list = list.concat(Object.keys(all).filter((n) => AUDIO.test(n)).map((n) => ({ name: n, get: async () => all[n] })));
  }
  if (!list.length) throw new Error('There is no sound in here that can be read. WAV, OGG, FLAC, MP3 and M4A work.');
  const name = list[0].name.split('/').pop().replace(/\.[^.]+$/, '').slice(0, 40), named = list.map((f) => ({ ...f, ...readName(f.name) }));
  if (list.length > 1) { const ok = named.filter((f) => f.rpm); if (ok.length < 2) throw new Error('For several files at once, each needs the engine speed in its name, such as on_3500.wav.'); say(`Reading ${ok.length} loops`); const out = []; for (const f of ok) out.push({ ...(await decode(f.name, await f.get())), rpm: f.rpm, on: f.on }); return { bank: await pool.run('loops', { list: out, options: { cylinders, name } }), skipped: list.length - ok.length }; }
  say('Reading the recording'); const s = await decode(list[0].name, await list[0].get()); say('Finding the engine speed'); return { bank: await pool.run('recording', { sound: s.x, fs: s.fs, options: { cylinders, name, pins, scale } }) };
}
