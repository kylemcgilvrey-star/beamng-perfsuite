// What the window asks of the phone, and how its parts are laid out there. window.shell is the Android side (MainActivity.java); in a browser it is missing.
import { unpack } from '../../src/app/carfile.js';
import { question, use } from './claude.js';
import * as cars from './cars.js';

const native = window.shell || null, $ = (id) => document.getElementById(id);
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids); return e; };
const b64 = (u) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const said = (r) => { if (typeof r === 'string' && r.startsWith('!')) throw new Error(r.slice(1)); return r; };
const ICONS = { run: 'M12 14l4-5M4 17a9 9 0 1 1 16 0', tune: 'M4 7h9M17 7h3M4 12h3M11 12h9M4 17h10M18 17h2M15 5v4M9 10v4M16 15v4', charts: 'M4 4v16h16M7 15c4 0 4-8 8-8 2 0 3 2 4 5', sound: 'M4 10v4h4l5 4V6L8 10zM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11', view: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6' };
const icon = (k) => { const n = 'http://www.w3.org/2000/svg', s = document.createElementNS(n, 'svg'), p = document.createElementNS(n, 'path'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('aria-hidden', 'true'); p.setAttribute('d', ICONS[k]); s.append(p); return s; };
const PAGES = { run: 'Run', tune: 'Tune', charts: 'Dyno', sound: 'Sound', view: 'View' };
let app = null, page = 'run', last = '', lost = false;
// How sharp the picture is, as a share of what the quality asks for. A phone that can't keep up gets a softer picture before a jerky one.
const sharp = { k: 1, sum: 0, n: 0, was: 0, rest: 0, good: 0 };

// ---------------------------------------------------------------- pages
function build() {
  const pages = el('main'), nav = el('nav'), strip = el('div'); pages.id = 'pages'; nav.id = 'nav'; strip.id = 'strip';
  const put = (k, ...kids) => { const s = el('section', 'page', ...kids); s.dataset.page = k; pages.append(s); };
  const named = (text, n) => { const l = el('label', 'pick', el('span', '', text)); l.append(n); return l; };
  const see = $('see'), modes = el('div', 'modes', ...see.querySelectorAll('[data-mode]')); for (const b of modes.children) b.classList.remove('quiet', 'small'); see.classList.remove('panel'); see.replaceChildren(modes, named('Camera', $('cam')), named('Place', $('room')), named('Listen from', $('mic')), el('p', 'note', 'One finger turns the engine, two move and zoom. Tap a part to tune it, tap it twice to look closer.')); $('cam').options[0].textContent = 'Move to';
  for (const id of ['left', 'right', 'bottom']) $(id).classList.remove('panel');
  const start = $('start'), pedal = $('pedal'), rpm = el('div'); rpm.id = 'rpm'; rpm.append(el('b', '', '0'), el('span', '', 'rpm')); strip.append(start, el('div', 'gas', pedal, el('span', '', 'Gas')), rpm);
  document.querySelector('.keys')?.remove(); put('run', $('drive'), $('read')); put('tune', $('left')); put('charts', $('charts')); put('sound', $('right')); put('view', see); $('bottom').remove();
  for (const [k, name] of Object.entries(PAGES)) { const b = el('button', '', icon(k), el('span', '', name)); b.type = 'button'; b.dataset.go = k; b.setAttribute('aria-label', name); b.onclick = () => go(page === k ? '' : k); nav.append(b); }
  const facts = $('facts'); document.body.append(facts, strip, pages, nav); for (const [id, sign, name] of [['undo', '\u21b6', 'Undo'], ['redo', '\u21b7', 'Redo']]) { $(id).textContent = sign; $(id).setAttribute('aria-label', name); } $('top').classList.remove('panel'); go('run', true); helps(); typing();
}
// '' closes the page, and the engine gets the whole screen.
function go(k, quiet) {
  page = k; if (k) last = k; document.body.classList.toggle('wide', !k);
  for (const s of document.querySelectorAll('.page')) s.hidden = s.dataset.page !== k; for (const b of document.querySelectorAll('#nav button')) { b.classList.toggle('on', b.dataset.go === k); b.setAttribute('aria-pressed', String(b.dataset.go === k)); }
  if (!quiet) app?.size(); if (k === 'tune') document.querySelector('#sections .on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
// On the computer the pointer shows what a value does. Here a tap on its name does.
function helps() {
  const open = (label) => {
    const text = label.title.replace(/\n?Double-click for the standard value/, ''), back = el('div', 'sheet low'), close = () => back.remove(), std = el('button', 'btn', 'Standard value'), ok = el('button', 'btn main', 'Close'); std.onclick = () => { label.dispatchEvent(new MouseEvent('dblclick')); close(); }; ok.onclick = close; back.onclick = (e) => { if (e.target === back) close(); };
    const box = el('div', '', el('header', '', label.textContent), el('div', 'scroll', el('p', '', text || 'Sets this value.'), el('div', 'line', ...(label.closest('.param') ? [std] : []), ok))); box.setAttribute('role', 'dialog'); box.setAttribute('aria-label', label.textContent); back.append(box); document.body.append(back);
  };
  document.addEventListener('click', (e) => { const l = e.target.closest?.('.param label[title]'); if (l && !e.target.matches('input,select')) { e.preventDefault(); open(l); } });
}
// While the keyboard is up there is no room for the picture.
function typing() {
  let full = innerHeight; const look = () => { const a = document.activeElement, on = !!a?.matches?.('input[type=text],input[type=number],input:not([type]),textarea'); if (!on) full = Math.max(innerHeight, innerWidth > innerHeight ? 0 : full); const was = document.body.classList.contains('typing'), now = on && innerHeight < full * 0.78; document.body.classList.toggle('typing', now); if (now && !was) a.scrollIntoView({ block: 'center' }); if (was !== now) app?.size(); };
  addEventListener('resize', look); addEventListener('focusin', look); addEventListener('focusout', () => setTimeout(look, 50)); addEventListener('orientationchange', () => { full = 0; });
  addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches?.('input')) e.target.blur(); });
}

// ---------------------------------------------------------------- files that come in
async function take(files) {
  const f = files[0]; if (!f) return; const kind = f.name.toLowerCase();
  if (/\.(engine|json)$/.test(kind)) { app.openFile(JSON.parse(await f.text())); app.toast('Opened ' + app.lab.spec.name); go('run'); }
  else if (/\.enginecar$/.test(kind)) await takeCar(f); else { go('sound'); await app.bringIn(files); }
}
async function takeCar(f) { const bytes = new Uint8Array(await f.arrayBuffer()), car = unpack(bytes); await cars.keep(car.id, car.name || car.id, bytes); await app.garage(); app.choose(car.id); go('tune'); app.toast(`${car.name || car.id} is on this phone now.`); }
async function incoming() {
  if (!native) return; const r = said(native.incoming()); if (!r) return; const o = JSON.parse(r); if (o.text) { go('sound'); await use(app.lab, o.text); return; }
  await take(await Promise.all(o.files.map(async (x) => { const q = await fetch(x.url); if (!q.ok) throw new Error(`${x.name} could not be read.`); return new File([await q.blob()], x.name); })));
}
function pickCar() { const i = el('input'); i.type = 'file'; i.onchange = () => i.files[0] && app.guard(() => takeCar(i.files[0])); i.click(); }

// ---------------------------------------------------------------- what the window gets
let saved = '';
export const phone = {
  show: (k) => go(k),
  size(scene) {
    if (!$('nav')) build(); const v = $('view'), w = Math.max(2, v.clientWidth), h = Math.max(2, v.clientHeight), dpr = devicePixelRatio || 1, q = scene.quality, r = Math.min(dpr, { low: 1, medium: 1.5, high: 2, ultra: 3 }[q] || 1.5);
    // Upright the picture is narrow: a wider lens, so that the engine fits from side to side.
    const a = w / h; scene.cam.fov = a >= 1.5 ? 34 : Math.min(62, 2 * Math.atan(Math.tan(17 * Math.PI / 180) * 1.5 / a) * 180 / Math.PI); scene.shift([0, 0, 0]); scene.size(w, h, r * sharp.k);
    // Every shadow and every mirror draws the whole engine once more. A phone gets one shadow and no mirror, unless a high quality is asked for.
    const rich = q === 'high' || q === 'ultra'; if (scene.rim.castShadow !== rich) scene.rim.castShadow = rich; if (!scene.mirrors) { const all = scene.renderMirror; scene.mirrors = true; scene.renderMirror = function () { if (['high', 'ultra'].includes(this.quality)) all.call(this); }; }
  },
  // After every picture. True while there is still something to give up: then the quality itself stays.
  pace(scene, dt) {
    if (!scene.drew || document.hidden || dt >= 0.1) return sharp.k > 0.6; sharp.sum += dt; if (++sharp.n < 40) return sharp.k > 0.6; const t = sharp.sum / sharp.n; sharp.sum = sharp.n = 0; if (sharp.rest > 0) { sharp.rest--; return false; }
    const set = (k) => { sharp.k = k; this.size(scene); };
    if (sharp.was) { const helped = t < sharp.was * 0.95; sharp.was = 0; if (!helped) { set(Math.min(1, sharp.k / 0.82)); sharp.rest = 20; return false; } } // it isn't the picture that takes the time
    if (t > 0.021 && sharp.k > 0.6) { sharp.was = t; sharp.good = 0; set(sharp.k * 0.82); } else if (t < 0.0175 && sharp.k < 1) { if (++sharp.good > 12 + (sharp.tries || 0) * 20) { sharp.good = 0; sharp.tries = (sharp.tries || 0) + 1; set(Math.min(1, sharp.k / 0.82)); } } else sharp.good = 0;
    return sharp.k > 0.6;
  },
  async saveAs(name, bytes) {
    name = name.replace(/[\u0000-\u001f]/g, ' '); if (!native) { const a = el('a'); a.href = URL.createObjectURL(new Blob([bytes])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); return name; }
    said(native.begin(name)); try { for (let i = 0; i < bytes.length; i += 393216) { said(native.write(b64(bytes.subarray(i, i + 393216)))); await new Promise((r) => setTimeout(r)); } const where = said(native.finish()); saved = name; return where; } catch (e) { native.cancel(); throw e; }
  },
  get shareSaved() { return native ? (name) => { if (name === saved) said(native.shareSaved()); } : null; },
  async cars() { return { list: await cars.list(), left: [] }; },
  async car(id) { const b = await cars.read(id); if (!b) throw new Error('This engine was built for a car that is not on this phone. Bring the car over from your computer, or pick another.'); return unpack(b); },
  carHelp: (h, n) => [h('p', { cls: 'note' }, n ? 'Which car is this engine for? It stands around the engine, so you can fit both the engine and the exhaust to it.' : 'The cars come from the game on your computer. In Engine Lab there, open a car on the page Car, press Save this car for the phone, and send the file to this phone. Then open it here.'), h('button', { cls: 'btn' + (n ? '' : ' main'), id: 'car-file', onclick: pickCar }, 'Open a car file')],
  talk(box, { h, lab, guard, message }) {
    const input = h('input', { type: 'text', cls: 'field', placeholder: 'What should Claude do?', 'aria-label': 'What should Claude do?' }), send = () => guard(async () => { const ask = input.value.trim(), text = question(lab, ask); if (native) said(native.shareText(text)); else await navigator.clipboard.writeText(text); lab.say(ask || 'Look at this engine.', 'you'); input.value = ''; }), back = () => guard(async () => { await use(lab, native ? said(native.paste()) : await navigator.clipboard.readText()); });
    box.replaceChildren(h('div', { id: 'feed' }, ...(lab.feed.length ? lab.feed.map(message) : [h('p', { cls: 'note' }, 'Write what you want and press Send. Pick Claude in the list: it gets this engine with all its values. Copy its answer, come back and press Paste answer. The changes are marked in teal, and you can take them back.')])), h('div', { id: 'write' }, input, h('button', { cls: 'btn', onclick: send }, 'Send'), h('button', { cls: 'btn', id: 'paste', onclick: back }, 'Paste answer'))); $('feed').scrollTop = 1e6;
  },
  ready(a) {
    app = a; const { lab, sound } = a; let awake = null, hard = 0, told = '';
    setInterval(() => {
      const t = lab.live, on = t?.rpm > 60 && !document.hidden, n = $('rpm').firstChild, s = String(Math.round((t?.rpm || 0) / 10) * 10); if (n.textContent !== s) n.textContent = s; $('rpm').classList.toggle('red', t?.rpm > lab.spec.ecu.redline * 0.97); if (on !== awake) { awake = on; native?.awake(on); }
      if (on && lab.load_ > 0.88 && t.detail < 0.25) hard++; else hard = Math.max(0, hard - 1); if (hard > 40 && told !== lab.spec.name) { told = lab.spec.name; hard = 0; a.toast('This engine is nearly too much for this phone, so its sound may break up. One with fewer cylinders runs cleaner.'); }
    }, 100);
    // In the background it falls silent and uses nothing.
    const sleep = (on) => { const c = sound.ctx; if (!c) return; if (on) { if (!$('stay').checked) sound.send({ control: { pedal: 0 } }); c.suspend(); } else c.resume(); }; document.addEventListener('visibilitychange', () => sleep(document.hidden)); window.phoneSleep = sleep; // Android says it itself, too: its window isn't always told
    window.phoneBack = () => { const s = [...document.querySelectorAll('.sheet')].at(-1); if (s) { const b = s.querySelector('header button'); if (b) b.click(); else s.remove(); return true; } if (!page) { go(last || 'run'); return true; } return false; };
    window.phoneIncoming = () => a.guard(incoming); a.guard(incoming);
    const g = $('view'); g.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; }); g.addEventListener('webglcontextrestored', () => { if (lost) location.reload(); });
  },
};
