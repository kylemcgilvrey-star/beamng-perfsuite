// The page "Car": which car the engine is built for, where it sits in it, and how much room is left.
import { get } from '../core/spec.js';
import { packCar } from '../app/carfile.js';

// parts: what the window lends it { h, field, lab, scene, desk, guard, look, cars(), findCars(), chosen(id), placed(), refresh() }.
export function carPage(parts) {
  const { h, field, lab, scene, desk, phone, guard, look } = parts; let filter = '', busy = null, asked = '', wrong = '';
  const nameOf = (id) => { const c = parts.cars(); return (c?.list || []).find((x) => x.id === id)?.name || id; };
  const say = () => { const e = document.getElementById('car-busy'); if (e && busy) e.textContent = busy; };
  desk?.onStep?.((t) => { if (busy) { busy = t; say(); } });

  // Brings the car that the engine names. Called after every change, does nothing when it is there already.
  let turn = 0, waiting = Promise.resolve();
  function bring(again) {
    const id = lab.spec.car.id; if (id === asked && !again) return waiting; asked = id; wrong = ''; const mine = ++turn;
    waiting = (async () => {
      if (!id) { busy = null; await scene.setCar(null); parts.placed(); parts.refresh(); return; }
      if (!desk) { wrong = 'Cars can only be read in the Windows app.'; parts.refresh(); return; }
      busy = 'Opening the car'; parts.refresh();
      try { const car = await desk.car(id); if (mine !== turn) return; busy = 'Bringing it in'; say(); await scene.setCar(car); if (mine !== turn) return; const b = scene.bounds; if (b && car.box.max[2] - car.box.min[2] > b[2] * 2 - 3.6) look({ room: 'garage' }); parts.placed(); look({ camera: 'bay' }); } catch (e) { if (mine !== turn) return; wrong = e.message; await scene.setCar(null); parts.placed(); } finally { if (mine === turn) { busy = null; parts.refresh(); } }
    })(); return waiting;
  }
  const choose = (id) => guard(() => { lab.change({ 'car.id': id, 'car.x': 0, 'car.y': 0, 'car.z': 0, 'car.turn': 0, 'car.tilt': 0, 'car.lean': 0 }, { why: id ? 'Into the ' + nameOf(id) : 'Out of the car' }); parts.chosen(id); });

  const length = (m) => (parts.metric() ? `${(m * 100).toFixed(0)} cm` : `${(m * 39.37).toFixed(1)} in`);
  function room() {
    const s = scene.space, f = scene.fit; if (!s) return ''; const out = [];
    if (s.over !== null) out.push(s.over < 0 ? `It sticks out ${length(-s.over)} through the hood. Move it down, lean it over, or cut a hole.` : `${length(s.over)} of room under the hood.`); if (s.front < 0) out.push(`It reaches ${length(-s.front)} out of the front of the car.`);
    out.push(s.under < 0.03 ? 'Something touches the road.' : `The lowest point is ${length(s.under)} above the road${s.under < 0.08 ? ', which is very low' : ''}.`); if (f?.ways) out.push(`The exhaust runs ${f.ways.map((w) => (parts.metric() ? w.length.toFixed(2) + ' m' : (w.length * 3.281).toFixed(1) + ' ft')).join(' and ')} from the header to where it comes out.`); if (!scene.car.data.route.own) out.push('This car has no exhaust to follow, so the way under it is a guess.'); if (scene.car.data.bay.guess) out.push('Where its engine sits is a guess, too.'); return out.join(' ');
  }
  // What opens on this car.
  const doors = () => { const l = scene.car?.hinges ? [...scene.car.hinges.values()] : []; return l.length ? h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin:8px 0', id: 'car-doors' }, ...l.map((x) => h('button', { cls: 'btn small', 'data-open': x.what, 'aria-pressed': String(!!x.to), onclick: () => { scene.open(x.id, !x.to); parts.refresh(); } }, `${x.to ? 'Close' : 'Open'} ${x.name.toLowerCase()}`))) : null; };
  function view() {
    const id = get(lab.spec, 'car.id'), cars = parts.cars();
    if (busy) return [h('p', {}, nameOf(id)), h('p', { cls: 'note', id: 'car-busy' }, busy), h('progress')];
    if (id && scene.fit) return [h('div', { cls: 'row', style: 'display:flex;gap:6px;align-items:center' }, h('b', { style: 'flex:1', id: 'car-name' }, nameOf(id)), h('button', { cls: 'btn small', id: 'car-other', onclick: () => choose('') }, 'Another car')),
      !phone && h('button', { cls: 'btn small', id: 'car-phone', style: 'margin-top:8px', title: 'Makes a file of this car that Engine Lab on your phone can open. Keep it to yourself: the car belongs to the game.', onclick: () => guard(async () => { await parts.give(nameOf(id) + '.enginecar', await packCar(scene.car.data, nameOf(id), scene.r)); }) }, 'Save this car for the phone'),
      h('div', { style: 'display:flex;gap:6px;flex-wrap:wrap;margin:8px 0' }, ...[['bay', 'Engine bay'], ['exhaust', 'Exhaust'], ['under', 'From below'], ['tail', 'Tips'], ['car', 'Whole car']].map(([k, t]) => h('button', { cls: 'btn small', 'data-look': k, onclick: () => look({ camera: k }) }, t))),
      field('car.body'), doors(), h('p', { cls: 'note', id: 'car-room' }, room()), h('h3', {}, 'Where the engine sits'), ...['z', 'y', 'x', 'turn', 'tilt', 'lean'].map((k) => field('car.' + k)), h('button', { cls: 'btn small', onclick: () => guard(() => lab.change({ 'car.x': 0, 'car.y': 0, 'car.z': 0, 'car.turn': 0, 'car.tilt': 0, 'car.lean': 0 })) }, 'Back to where the car\'s own engine sits'),
      ...(lab.spec.exhaust.header === 'open' ? [h('p', { cls: 'note' }, 'Open stacks blow straight out of the engine bay. Pick another header to lead the exhaust under the car.')] : [h('h3', {}, 'Exhaust'), field('car.style'), field('exhaust.exit'), ...parts.reasons().map((t) => h('p', { cls: 'note', 'data-why': '1' }, t)), lab.spec.car.style !== 'own' && h('button', { cls: 'btn small', id: 'exhaust-again', onclick: () => guard(() => parts.again()) }, 'Work it out again for this engine'), field('car.follow'), h('p', { cls: 'note' }, 'Every length and size it chose is under Exhaust, and you can change them there.')]),
      !phone && h('p', { cls: 'note' }, 'In the game the engine makes this power and sound, but under the hood there you still see the car\'s own.')];
    if (!desk) return [h('p', { cls: 'note' }, 'The Windows app shows the cars from your BeamNG here, with the engine in their bay.')];
    if (!cars || cars === 'busy') { if (!cars) setTimeout(parts.findCars); return [h('p', {}, 'Looking through the cars in your game'), h('progress')]; }
    if (cars.error) return [h('p', { cls: 'note bad' }, cars.error), h('button', { cls: 'btn', onclick: () => parts.findCars(true) }, 'Look again')];
    const list = h('div', { cls: 'cars tall', id: 'car-list' }), fill = () => list.replaceChildren(...cars.list.filter((c) => (c.name + c.id).toLowerCase().includes(filter)).map((c) => h('button', { cls: 'pick', 'data-car': c.id, onclick: () => (c.id === id ? bring(true) : choose(c.id)) }, c.name, h('small', {}, c.off ? 'mod is off' : c.mod ? 'mod' : '')))); fill();
    if (phone) return [...phone.carHelp(h, cars.list.length), wrong && h('p', { cls: 'note bad', id: 'car-wrong' }, wrong), list];
    return [h('p', { cls: 'note' }, 'Which car is this engine for? It is taken from your game and put around the engine, so you can fit both the engine and the exhaust to it.'), wrong && h('p', { cls: 'note bad', id: 'car-wrong' }, wrong), h('input', { type: 'text', cls: 'field', style: 'width:100%', placeholder: 'Find a car', 'aria-label': 'Find a car', value: filter, oninput: (e) => { filter = e.target.value.toLowerCase(); fill(); } }), list];
  }
  return { bring, choose, view, room, get state() { return [busy ? 'busy' : '', scene.fit ? scene.car.data.id : '', wrong, parts.cars() === 'busy' ? 'b' : parts.cars()?.error || (parts.cars()?.list?.length ?? 'none'), lab.spec.car.id, lab.spec.exhaust.header === 'open', lab.spec.car.style, parts.reasons().length, [...(scene.car?.hinges?.values() || [])].map((x) => x.to)].join('|'); }, get wrong() { return wrong; } };
}
