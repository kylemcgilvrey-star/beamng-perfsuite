// What an engine is: every value one can tune, its limits, and the ready-made engines.
// The interface, Claude's tools and the file format are all made from PARAMS, so a new value only has to be added here.
import { METALS } from './air.js';
import { EXITS } from './route.js';
import { DIESELS } from './diesels.js';
import { isTwo, chambered, pipeFor } from './two.js';

const n = (label, unit, min, max, step, def, help) => ({ label, unit, min, max, step, def, help });
const pick = (label, options, def, help) => ({ label, options, def, help });
const flag = (label, def, help) => ({ label, flag: true, def, help });

export const SECTIONS = {
  car: 'Car', block: 'Block and crank', head: 'Heads and cams', two: 'Two-stroke ports', intake: 'Intake', boost: 'Boost', fuel: 'Fuel', ignition: 'Ignition',
  ecu: 'Engine management', exhaust: 'Exhaust', chamber: 'Expansion chamber', air: 'Air and heat', cold: 'Cold start', sound: 'Sound',
};

const metals = Object.fromEntries(Object.entries(METALS).map(([k, m]) => [k, m.label]));
export const PARAMS = {
  'car.id': { ...flag('Car', '', 'The car this engine is built for, by its name in the game. Empty: the engine stands on its own.'), flag: false, text: true },
  'car.body': pick('Show the car', { open: 'Without the hood', whole: 'Whole', glass: 'See-through', none: 'Only its wheels' }, 'whole', 'How much of the car is in the way of the engine. The hood opens and shuts on the page Car, or with a click on it.'),
  'car.z': n('Forward or back', 'mm', -900, 900, 5, 0, 'Moves the engine towards the front (+) or the back (-) of the car. At 0 its back end is where the car\'s own engine ends.'),
  'car.y': n('Up or down', 'mm', -300, 500, 5, 0, 'At 0 the engine stands as low as the car\'s own.'),
  'car.x': n('To the side', 'mm', -400, 400, 5, 0, 'Towards the left (+) or the right (-) of the car.'),
  'car.turn': n('Turned by', '°', -180, 180, 5, 0, 'Seen from above. 90 puts an engine across the car, or a crosswise one along it.'),
  'car.tilt': n('Tilted back', '°', -10, 15, 0.5, 0, 'Many engines sit a little lower at the gearbox.'),
  'car.lean': n('Leant over', '°', -60, 60, 1, 0, 'Leans the engine to the side, which makes a tall one fit under a low hood.'),
  'car.style': pick('Exhaust for this car', { own: 'As I set it', factory: 'Like a factory one', sport: 'Sport', race: 'Race' }, 'sport', 'Works out the header, the pipes and the silencer for this engine in this car, from the room there is beside the engine and under the floor. Every value can be changed afterwards.'),
  'car.follow': flag('Pipe length follows the car', true, 'The exhaust is as long as its way through this car, and so is its sound. Off: the length you set, stretched to fit only in the picture.'),
  'block.strokes': pick('Works in', { four: 'Four strokes', two: 'Two strokes' }, 'four', 'A two-stroke fires on every turn and has ports instead of valves. The page Two-stroke ports then takes the place of Heads and cams, and the exhaust becomes an expansion chamber.'),
  'block.layout': pick('Layout', { I: 'Inline', V: 'V', F: 'Flat (boxer)' }, 'V', 'How the cylinders are arranged. Changes the firing spacing, and with it the note.'),
  'block.cylinders': n('Cylinders', '', 1, 16, 1, 8, 'More cylinders fire more often: a higher, smoother note.'),
  'block.bankAngle': n('Bank angle', '°', 15, 180, 1, 90, 'Angle between the banks of a V. With shared crank pins the wrong angle fires unevenly, and you hear it.'),
  'block.crank': pick('Crankshaft', { cross: 'Cross-plane', flat: 'Flat-plane (up-down-down-up)', alt: 'Flat-plane (up-down-up-down)' }, 'cross', 'V8 and four-cylinder engines. A cross-plane V8 burbles, a flat-plane V8 screams. Up-down-down-up is the usual flat crank, up-down-up-down the one in the Ford Voodoo.'),
  'block.splitPins': flag('Split crank pins', true, 'Gives a V6 or V10 even firing at any bank angle.'),
  'block.firing': { label: 'Firing order', text: true, def: '', help: 'Like 1-8-4-3-6-5-7-2. Empty: the usual one for this layout. In a V, odd cylinders are in one bank and even ones in the other.' },
  'block.firstBank': pick('Cylinder 1 is in the', { auto: 'Bank that fits the order', left: 'Left bank', right: 'Right bank' }, 'auto', 'Seen from the front of the engine turning clockwise. Some firing orders only run on one of the two: 1-2-3-4-5-6 needs the right bank.'),
  'block.bore': n('Bore', 'mm', 40, 160, 0.01, 92.2, 'Cylinder diameter. Bore and stroke together are the displacement.'),
  'block.stroke': n('Stroke', 'mm', 30, 180, 0.01, 92.7, 'How far the piston travels. Long strokes pull low down, short ones rev.'),
  'block.rod': n('Rod length', 'mm', 60, 300, 0.5, 150, 'Longer rods keep the piston at the top for longer.'),
  'block.compression': n('Compression ratio', ':1', 6, 22, 0.1, 11, 'More makes more power until the fuel knocks. In a two-stroke it counts from where the exhaust port shuts.'),
  'block.inertia': n('Flywheel inertia', 'kg·m²', 0.001, 6, 0.001, 0.14, 'Light ones rev up and fall faster, and idle less evenly.'),
  'block.friction': n('Friction', '×', 0.4, 2, 0.01, 1, 'Mechanical losses compared to a usual engine of this size.'),
  'block.clearance': n('Piston clearance', 'mm', 0.01, 0.3, 0.001, 0.04, 'Room between piston and bore. Worn or loose pistons slap against the wall.'),
  'block.spread': n('Cylinder differences', '%', 0, 15, 0.5, 3, 'No two cylinders of a real engine breathe and burn quite alike. Those differences are the tones between the firing notes: 0 sounds like a machine, 10 like a tired or race-worn engine.'),
  'block.oil': pick('Oil', { thin: '0W-20', mid: '5W-30', thick: '10W-40', race: '20W-50' }, 'mid', 'Thick oil costs a little power, and a lot of it while the engine is cold.'),
  'block.material': pick('Block material', { alu: 'Aluminium', iron: 'Cast iron' }, 'alu', 'Iron is heavier and its mechanical noise is duller.'),

  'head.train': pick('Valve train', { ohc: 'Overhead cams', push: 'Pushrods' }, 'ohc', 'Pushrods, lifters and rockers rattle lower and duller than overhead cams, and the short chain hums less.'),
  'head.intakeValves': n('Intake valves per cylinder', '', 1, 3, 1, 2),
  'head.exhaustValves': n('Exhaust valves per cylinder', '', 1, 2, 1, 2),
  'head.intakeValve': n('Intake valve', 'mm', 14, 70, 0.1, 37.3, 'Diameter of each intake valve.'),
  'head.exhaustValve': n('Exhaust valve', 'mm', 12, 60, 0.1, 31.8, 'Diameter of each exhaust valve.'),
  'head.flow': n('Port flow', '×', 0.4, 1.2, 0.01, 0.8, 'How well the ports flow. 0.6 is a rough old casting, 0.9 a ported race head.'),
  'head.intakeLift': n('Intake lift', 'mm', 4, 22, 0.01, 12, 'At the valve: lobe lift times the rocker ratio.'),
  'head.exhaustLift': n('Exhaust lift', 'mm', 4, 22, 0.01, 11, 'At the valve: lobe lift times the rocker ratio.'),
  'head.intakeDuration': n('Intake duration', '°', 180, 340, 1, 262, 'Crank degrees the intake valve is open. Long: strong high up, lumpy idle.'),
  'head.exhaustDuration': n('Exhaust duration', '°', 180, 340, 1, 264, 'Crank degrees the exhaust valve is open.'),
  'head.lobeSeparation': n('Lobe separation', '°', 95, 125, 0.5, 114, 'Angle between the cam lobes. Narrow means more overlap: that is the chop at idle.'),
  'head.camAdvance': n('Cam advance', '°', -20, 20, 0.5, 2, 'Turns both cams forward against the crank.'),
  'head.vvt': n('Variable valve timing', '°', 0, 40, 1, 20, 'How far the intake cam can turn while running: calm at idle, more torque low down. 0 is a fixed cam.'),
  'head.switchRpm': n('Cam switch', 'rpm', 0, 10000, 50, 0, 'Above this speed the engine changes to a bigger cam. 0 is off.'),
  'head.switchDuration': n('Switched duration', '+°', 0, 70, 1, 30, 'How many degrees longer the second cam is.'),
  'head.switchLift': n('Switched lift', '+mm', 0, 6, 0.1, 2.5),
  'head.lash': n('Valve train noise', '', 0, 1, 0.01, 0.35, 'Solid lifters and wide clearances tick louder.'),

  'two.exhaustDuration': n('Exhaust port open', '°', 120, 210, 0.5, 192, 'Crank degrees. High ports: long, strong at the top and weak below. Trials bikes have about 150, motocross 190, road racers 200.'),
  'two.exhaustWidth': n('Exhaust port width', '% bore', 35, 125, 1, 74, 'All exhaust ports together. Beyond about 70% a bridge or side ports are needed.'),
  'two.valve': flag('Power valve', true, 'A flap that lowers the exhaust port at low speed and lifts it as the engine revs up: torque below and power above.'),
  'two.valveDuration': n('With the valve shut', '°', 110, 205, 1, 170, 'How long the exhaust port is open while the power valve is down.'),
  'two.valveOpens': n('Valve starts to open', 'rpm', 1000, 15000, 50, 5800), 'two.valveFull': n('Valve is fully open', 'rpm', 1500, 16000, 50, 7800),
  'two.transferDuration': n('Transfer ports open', '°', 90, 155, 0.5, 128, 'The ports through which the crankcase fills the cylinder. They open after the exhaust: the time between the two is the blow-down.'),
  'two.transferWidth': n('Transfer port width', '% bore', 40, 300, 5, 200, 'All of them together: five or six ports in a modern cylinder.'),
  'two.scavenging': n('Aim of the transfers', '', 0, 1, 0.01, 0.7, 'How well the fresh charge pushes the burnt gas out in front of it. 0 only stirs it up and loses a lot of it into the exhaust; old deflector pistons are near 0.3, modern cylinders near 0.7.'),
  'two.scatter': n('Every turn differs', '×', 0, 2, 0.01, 1, 'In a two-stroke the old gas and the fresh charge swirl through each other, never twice the same way, so each bang comes out a little stronger, weaker, earlier or later. 0 makes every turn alike, which is smooth but sounds like a machine.'),
  'two.case': n('Crankcase compression', ':1', 1.15, 1.8, 0.01, 1.38, 'How hard the piston squeezes the charge below it. More fills harder low down, less lets the pipe do the work at high speed.'),
  'two.induction': pick('Comes in through', { reed: 'Reed valve', port: 'A port under the piston', disc: 'Rotary disc' }, 'reed', 'Reeds open whenever the crankcase sucks. A piston port is simple and spits back low down. A disc on the crank opens and shuts exactly when you say.'),
  'two.reedArea': n('Inlet opening', 'cm²', 1, 90, 0.5, 24, 'The windows of the reed block, or the port or cut of the disc.'),
  'two.reedThick': n('Reed thickness', 'mm', 0.15, 0.9, 0.01, 0.42, 'Thin ones open at the lightest pull and flutter at high speed, stiff ones are for the top.'),
  'two.reedLift': n('Reed stop', 'mm', 3, 18, 0.5, 10, 'How far the tips can open.'),
  'two.portDuration': n('Inlet port open', '°', 100, 210, 1, 150, 'Piston port only.'), 'two.discOpens': n('Disc opens', '° before top', 90, 180, 1, 138), 'two.discCloses': n('Disc shuts', '° after top', 35, 100, 1, 72),

  'intake.type': pick('Manifold', { plenum: 'Plenum', itb: 'Individual throttles', carb: 'Carburettor', slide: 'A carburettor for each cylinder' }, 'plenum', 'Individual throttles are open to the air: a hard bark from the intake.'),
  'intake.runnerLength': n('Runner length', 'mm', 40, 800, 5, 360, 'Long runners ram air in at low speed, short ones at high speed.'),
  'intake.runnerDia': n('Runner diameter', 'mm', 18, 90, 0.5, 47),
  'intake.plenum': n('Plenum volume', 'L', 0.3, 40, 0.1, 6),
  'intake.throttle': n('Throttle diameter', 'mm', 20, 160, 1, 85, 'One throttle for the whole engine. With individual throttles: each one.'),
  'intake.openness': n('Air box openness', '', 0, 1, 0.01, 0.4, '0 is a quiet standard box, 1 an open filter.'),

  'boost.type': pick('Boost', { none: 'None', turbo: 'Turbo', roots: 'Roots supercharger', screw: 'Twin-screw supercharger', centrifugal: 'Centrifugal supercharger', twin: 'Turbo and supercharger' }, 'none', 'A turbo lives off the exhaust: it needs a moment, and it whistles. A Roots blower pushes from idle and whines, a twin-screw does the same with less heat and a higher scream, a centrifugal one builds with the revs.'),
  'boost.psi': n('Boost pressure', 'psi', 1, 60, 0.5, 12, 'The most it gets. A turbo\'s wastegate or a supercharger\'s valve lets go above it.'),
  'boost.size': n('Compressor wheel', 'mm', 30, 120, 1, 62, 'Where the air goes in. Big ones flow more, wake up later and whistle lower. Too small and it runs out of air at high speed.'),
  'boost.count': n('Turbos', '', 1, 4, 1, 1, 'Several small ones wake up sooner than one big one. Two sing a little out of tune with each other.'),
  'boost.stages': pick('Arrangement', { single: 'Side by side', compound: 'Compound: a big one feeds the small one' }, 'single', 'Compound turbos multiply their pressure: high boost that still comes early.'),
  'boost.ar': n('Turbine housing A/R', '', 0.3, 1.6, 0.01, 0.8, 'A small housing spins it up sooner and chokes the engine at the top. A big one is the other way round.'),
  'boost.bearing': pick('Bearing', { journal: 'Journal', ball: 'Ball' }, 'journal', 'Ball bearings lose less, so it spools sooner and keeps spinning longer.'),
  'boost.blades': n('Compressor blades', '', 4, 14, 1, 6, 'How many blades pass per turn: the pitch of the whistle.'),
  'boost.gate': pick('Wastegate goes', { pipe: 'Back into the exhaust', air: 'Into the open (screamer)' }, 'pipe', 'A screamer pipe lets the gas straight out as soon as the boost is there. You will notice.'),
  'boost.case': n('Blower size', 'L per turn', 0, 14, 0.05, 0, 'Air it moves per turn of its rotors. 0 always fits the engine.'),
  'boost.lobes': n('Rotor lobes', '', 2, 5, 1, 3, 'Fewer lobes throb, more lobes whine higher.'),
  'boost.pulley': n('Drive ratio', ': 1', 0, 20, 0.05, 0, 'How much faster than the crank it turns. 0 picks the one that gives the boost pressure at the rev limit. Higher makes boost sooner and whines higher.'),
  'boost.intercooler': n('Intercooler', '%', 0, 95, 1, 70, 'How much of the added heat it takes out. A big one also takes a little longer to fill.'),
  'boost.valve': pick('Off the pedal', { bov: 'Blow-off valve', recirc: 'Recirculating', none: 'Nothing (flutter)' }, 'bov', 'Where the boost goes when you lift: into the air with a whoosh, quietly back to the intake, or back through the wheel, which flutters.'),
  'boost.whine': n('Whistle and whine', '', 0, 1, 0.01, 0.5, 'How much of the wheel and the gears gets through housings and hoses.'),

  'fuel.type': pick('Fuel', { p87: 'US regular 87', p95: 'Petrol 95', p98: 'Petrol 98', race: 'Race fuel 110', e85: 'E85', methanol: 'Methanol', diesel: 'Diesel' }, 'p98', 'Higher octane allows more compression, boost and timing before it knocks.'),
  'fuel.lambda': n('Lambda at full throttle', 'λ', 0.65, 1.3, 0.01, 0.88, 'Below 1 is rich. Best power is near 0.88. Rich also cools, and feeds the pops.'),
  'fuel.lambdaCruise': n('Lambda at part throttle', 'λ', 0.75, 1.25, 0.01, 1),

  'fuel.injection': pick('Injection', { port: 'Port injection', direct: 'Direct injection', dual: 'Port and direct', shower: 'Above the throttles', tbi: 'Throttle body (single point)', mech: 'Mechanical, constant flow' }, 'port', 'Where the fuel goes in. Direct cools the cylinder, so it stands more compression and boost, and it ticks. Fuel sprayed further from the valve wets the walls: richer when you lift, so it pops more.'),
  'fuel.fire': pick('Injectors fire', { seq: 'One by one', batch: 'All at once (batch)' }, 'seq', 'Port injection. Batch fire sprays once per turn whether the valve is open or not: wetter walls, less even cylinders.'),
  'fuel.injectorSize': n('Injector size', 'cc/min', 0, 6000, 10, 0, 'Per cylinder. 0 always fits the engine. Too small and it runs lean high up, loses power and knocks.'),
  'fuel.railPressure': n('Rail pressure', 'bar', 40, 400, 5, 200, 'Direct injection. More makes a finer spray that burns better at high speed, and a louder tick.'),
  'fuel.dieselSystem': pick('Diesel injection', { rail: 'Common rail', unit: 'Unit injectors', pump: 'Mechanical pump', chamber: 'Prechamber, mechanical pump' }, 'rail', 'Common rail is the quiet one. A prechamber, as in old Mercedes, burns softer and nails instead of knocks. A mechanical pump knocks and clatters like an old truck.'),
  'fuel.maxTorque': n('Torque limit', 'Nm', 0, 6000, 10, 0, 'Diesels. The pump or the computer holds the torque at this, whatever the boost would allow. 0 is no limit.'),
  'fuel.maxPower': n('Power limit', 'hp', 0, 2000, 5, 0, 'Diesels. Above the speed where it is reached, torque falls so that power stays the same. 0 is no limit.'),
  'fuel.pilot': n('Pilot injections', '', 0, 3, 1, 1, 'Common rail. Small shots before the main one, that take the clatter off.'),

  'ignition.mode': pick('Timing', { auto: 'Best torque', map: 'Own curve' }, 'auto', 'Best torque works out the ideal timing itself. With your own curve you set it.'),
  'ignition.trim': n('Timing trim', '°', -30, 20, 0.5, 0, 'Added to all of it. Late timing sends burning gas into the exhaust: louder, hotter, less torque.'),
  'ignition.idle': n('At idle', '° BTDC', -20, 60, 0.5, 14), 'ignition.low': n('At 25% of redline', '° BTDC', -20, 60, 0.5, 24),
  'ignition.mid': n('At 50% of redline', '° BTDC', -20, 60, 0.5, 28), 'ignition.high': n('At 75% of redline', '° BTDC', -20, 60, 0.5, 30), 'ignition.top': n('At the redline', '° BTDC', -20, 60, 0.5, 32),
  'ignition.knockControl': flag('Knock control', true, 'Takes timing out when the engine knocks.'),

  'ecu.idle': n('Idle speed', 'rpm', 400, 3000, 10, 750),
  'ecu.chop': n('Chop at idle', '', 0, 1, 0.01, 0.2, 'Tunes the idle to chop: more overlap from the cam timing, a held-back spark and weak cycles between strong ones. A big cam chops by itself, even at 0.'),
  'ecu.redline': n('Rev limit', 'rpm', 2000, 20000, 50, 7400),
  'ecu.limiter': pick('Limiter', { soft: 'Soft', fuel: 'Fuel cut', spark: 'Spark cut' }, 'fuel', 'A spark cut sends unburnt fuel into the exhaust, where it bangs.'),
  'ecu.cutTime': n('Limiter cut time', 'ms', 15, 400, 5, 70),
  'ecu.pops': n('Overrun fuel', '', 0, 1, 0.01, 0.08, 'Fuel left on when you lift off. It burns in the hot exhaust: pops and crackles.'),
  'ecu.launch': n('Launch control', 'rpm', 1500, 9000, 50, 4000, 'Speed held while the launch button is down.'),
  'ecu.jake': flag('Engine brake', false, 'Diesels. Opens the exhaust valves at the top of the stroke when you lift off: the bark of a truck slowing down, known as a Jake brake.'),
  'ecu.antilag': flag('Anti-lag', false, 'Keeps the turbo spinning off the pedal by burning fuel in the manifold.'),

  'exhaust.header': pick('Header', { merge: 'All into one', pairs: 'Pairs, then one (4-2-1)', log: 'Log manifold', open: 'Open stacks', chamber: 'Expansion chamber' }, 'merge', 'Expansion chambers are for two-strokes. Open stacks give every cylinder its own pipe straight to the air.'),
  'exhaust.primaryLength': n('Primary length', 'mm', 60, 1400, 5, 760, 'The pipe from each port. Its echo helps empty the cylinder at one engine speed: long low down, short high up.'),
  'exhaust.secondaryLength': n('Secondary length', 'mm', 0, 1200, 5, 0, 'Pairs only: the pipes between the two joints of a 4-2-1 header. 0 is 60% of the primaries.'),
  'exhaust.primaryDia': n('Primary diameter', 'mm', 18, 80, 0.5, 44.5),
  'exhaust.unequal': n('Unequal lengths', '%', 0, 60, 1, 4, 'How much the primaries differ. A lot of it is the boxer rumble.'),
  'exhaust.headerMetal': pick('Header material', metals, 's409', 'Light and thin metal rings and lets heat out, cast iron swallows both. Its roughness also slows the gas.'),
  'exhaust.headerWall': n('Header wall', 'mm', 0.6, 9, 0.1, 1.6, 'Thin walls warm up fast and let more of the sound through, thick ones are quiet. Cast manifolds have 4 to 6.'),
  'exhaust.headerWrap': pick('Header cover', { none: 'Bare', coat: 'Ceramic coating', wrap: 'Heat wrap' }, 'none', 'Keeps the heat in the gas. Hot gas is faster, so the header is tuned for a higher speed, and a turbo gets more to live on.'),
  'exhaust.collectorLength': n('Collector length', 'mm', 50, 1200, 10, 400),
  'exhaust.collectorDia': n('Collector diameter', 'mm', 25, 140, 1, 63),
  'exhaust.crossover': pick('Crossover', { none: 'None', h: 'H-pipe', x: 'X-pipe', y: 'Into one pipe' }, 'h', 'Joins the two banks. None: each side burbles on its own. H-pipe: takes the edge off the burble. X-pipe: both sides mix, smoother and higher. One pipe: the evenest.'),
  'exhaust.crossoverAt': n('Crossover position', '%', 5, 95, 1, 40, 'How far down the pipe it sits. Near the engine it evens out more of the note.'),
  'exhaust.crossoverDia': n('Crossover diameter', 'mm', 15, 120, 1, 54, 'The tube of an H-pipe, or the opening where an X-pipe meets. Wider mixes the banks more.'),
  'exhaust.bankOffset': n('Longer way for one bank', 'mm', 0, 2000, 10, 0, 'Extra pipe behind the second bank. A V6 across the car leads the front bank around the engine to the rear one: the two arrive out of step, which is its growl.'),
  'exhaust.pipeLength': n('Pipe length', 'mm', 100, 5000, 50, 2200, 'From the collector to the silencer.'),
  'exhaust.pipeDia': n('Pipe diameter', 'mm', 25, 160, 1, 63),
  'exhaust.metal': pick('Pipe material', metals, 's304', 'What the pipes behind the header and the silencer are made of. Titanium is light, so it moves more with every pulse: the tinny ring of a race exhaust.'),
  'exhaust.wall': n('Pipe wall', 'mm', 0.5, 6, 0.1, 1.5, 'Thinner walls let more sound out along the car and ring higher in the sound; thick ones only let it out at the tip. They also lose heat at another pace.'),
  'exhaust.bends': n('Bends', '× 90°', 0, 14, 1, 4, 'Every bend costs a little pressure.'),
  'exhaust.bend': pick('Bends are', { mandrel: 'Mandrel bent', crush: 'Crush bent' }, 'mandrel', 'Crush bending flattens the pipe, which chokes a strong engine.'),
  'exhaust.cat': pick('Catalyst', { none: 'None', sport: 'Sport', stock: 'Standard' }, 'sport'),
  'exhaust.catAt': pick('Catalyst sits', { bank: 'Behind each bank', joined: 'Behind the junction, one for all' }, 'bank'),
  'exhaust.resonator': n('Resonator tuned to', 'Hz', 0, 500, 5, 0, 'A closed side pipe that takes out one frequency, to cure drone. 0 is off.'),
  'exhaust.muffler': pick('Silencer', { none: 'None', straight: 'Straight-through', chambered: 'Chambered', turbo: 'Folded (turbo style)', stock: 'Standard' }, 'chambered'),
  'exhaust.mufflerLength': n('Silencer length', 'mm', 100, 1200, 10, 450),
  'exhaust.mufflerVolume': n('Silencer volume', 'L', 1, 80, 0.5, 11),
  'exhaust.mufflerShape': pick('Silencer shape', { round: 'Round', oval: 'Oval', box: 'Flat box' }, 'oval', 'Flat sides swing more easily than round ones, so they hum more.'),
  'exhaust.mufflerFlat': n('Silencer width', '× height', 1, 4, 0.05, 1.5, 'How much wider than tall it is. A flat one fits under a low floor.'),
  'exhaust.shell': n('Silencer shell', 'mm', 0.5, 5, 0.1, 1.2, 'The skin of the silencer. A thin one hums and lets the low notes through its sides.'),
  'exhaust.packing': n('Silencer packing', '', 0, 1, 0.01, 0.35, 'Sound-absorbing wool. Takes off the rasp.'),
  'exhaust.flap': n('Exhaust flap', '', 0, 1, 0.01, 0, 'A way around the silencer. 0 is closed, 1 is wide open.'),
  'exhaust.exit': pick('Comes out', EXITS, 'car', 'Where the exhaust leaves the car. The pipes go around what is in the way, and their length follows.'),
  'exhaust.tailLength': n('Tail pipe length', 'mm', 50, 3000, 10, 600),
  'exhaust.tipDia': n('Tip diameter', 'mm', 25, 205, 1, 76),

  'chamber.auto': flag('Sized for this engine', true, 'Works the pipe out from the ports, the bore and the speed it is tuned to. Changing one of its sizes turns this off.'),
  'chamber.tuned': n('Tuned to', 'rpm', 2500, 17000, 50, 8400, 'The speed at which the wave from the baffle comes back just before the exhaust port shuts. A longer pipe is tuned lower.'),
  'chamber.headerLength': n('Head pipe', 'mm', 50, 800, 5, 260, 'From the piston to the start of the diffuser.'), 'chamber.headerEnd': n('Head pipe ends at', 'mm', 14, 100, 0.5, 45, 'It starts with the diameter given under Exhaust.'),
  'chamber.diffuserLength': n('Diffuser', 'mm', 50, 1000, 5, 400, 'The cone that widens. It sends a pull back that empties the cylinder. Long and gentle: a broad band. Short and steep: strong and peaky.'),
  'chamber.bellyDia': n('Belly diameter', 'mm', 30, 250, 1, 114), 'chamber.bellyLength': n('Belly length', 'mm', 10, 600, 5, 90, 'Sets how long after the pull the push follows.'),
  'chamber.baffleLength': n('Baffle cone', 'mm', 30, 600, 5, 200, 'The cone that narrows. It throws the pressure back that pushes the charge into the cylinder again.'),
  'chamber.stingerDia': n('Stinger diameter', 'mm', 8, 60, 0.5, 26, 'The narrow way out. It holds pressure in the pipe: too narrow overheats the engine, too wide loses power.'), 'chamber.stingerLength': n('Stinger length', 'mm', 30, 700, 5, 260),

  'air.temp': n('Air temperature', '°C', -30, 50, 1, 20, 'Cold air is dense: more power, and slower waves in the intake.'),
  'air.altitude': n('Altitude', 'm', 0, 4500, 50, 0, 'Thin air makes less power and a quieter engine. A turbo makes up for some of it.'),
  'air.humidity': n('Humidity', '%', 0, 100, 5, 40, 'Water in the air takes the place of oxygen.'),
  'air.start': pick('Engine starts', { warm: 'Warmed up', cold: 'Cold' }, 'warm', 'A cold engine idles faster, rubs more, slaps its pistons and burns badly until it is warm.'),
  'air.warmup': n('Warm-up speed', '×', 1, 40, 1, 8, '1 is as slow as in real life: about ten minutes.'),
  'air.coolant': n('Coolant temperature', '°C', 50, 120, 1, 90, 'What the thermostat keeps. Hot engines rub less, cold ones stand more compression.'),

  'cold.hard': n('Cranks longer when cold', '×', 0, 3, 0.05, 1, 'How much longer the starter has to turn it in cold weather. The colder it is, the longer. At 0 the cold makes no difference.'),
  'cold.starter': n('Starter and battery', '%', 50, 160, 5, 100, 'A weak battery turns the engine slowly, and even slower in the cold.'),
  'cold.choke': n('Extra fuel when cold', '%', 0, 60, 1, 15, 'The choke. Cold fuel hardly turns to vapour, so a cold engine needs more. Below 12 it starves and misses, above 30 it runs wet and takes long to catch.'),
  'cold.idle': n('Fast idle', '%', 0, 150, 5, 50, 'How much higher a cold engine idles at 20 °C outside. In frost it is a quarter more. It comes down as the engine warms up and ends at 70 °C.'),
  'cold.rough': n('Rough running', '×', 0, 3, 0.05, 1, 'Misses and stumbles while it is cold, most right after the start.'),
  'cold.clear': n('Rough for', 's', 2, 120, 1, 15, 'How long after a cold start the worst of the stumbling lasts.'),
  'cold.stall': n('Dies on the first try', '%', 0, 100, 5, 15, 'The chance at -20 °C that it fires, runs a moment and dies. Less in milder weather.'),
};

// Two banks that stay apart up to the crossover. One turbo for both banks joins them before it, so there is nothing left to cross.
export const twinPipes = (s) => s.block.layout !== 'I' && s.exhaust.header !== 'open' && !((s.boost.type === 'turbo' || s.boost.type === 'twin') && s.boost.count === 1);

// The mixer: what is heard of each part of the engine. Shared by the live sound and the export, so both are the same.
export const CHANNELS = { exhaust: 'Exhaust', pipe: 'Pipe walls', intake: 'Intake', mech: 'Mechanical', boost: 'Boost', record: 'Recording' };
for (const [c, label] of Object.entries(CHANNELS)) {
  PARAMS[`sound.${c}.level`] = n(`${label} level`, 'dB', -40, 18, 0.5, 0);
  PARAMS[`sound.${c}.low`] = n(`${label} low`, 'dB', -18, 18, 0.5, 0);
  PARAMS[`sound.${c}.mid`] = n(`${label} mid`, 'dB', -18, 18, 0.5, 0);
  PARAMS[`sound.${c}.midHz`] = n(`${label} mid at`, 'Hz', 100, 5000, 10, 700);
  PARAMS[`sound.${c}.high`] = n(`${label} high`, 'dB', -18, 18, 0.5, 0);
  PARAMS[`sound.${c}.drive`] = n(`${label} drive`, '', 0, 1, 0.01, 0);
}
PARAMS['sound.blend'] = n('Recording instead of physics', '%', 0, 100, 1, 0, 'How much of the exhaust comes from an imported recording.');
PARAMS['sound.depth'] = n('Depth of the exhaust', 'dB', 0, 15, 0.5, 6, 'The weight below 150 Hz. 6 is what the ground next to the tail pipe adds in real life.');
PARAMS['sound.throat'] = n('Throat', '%', 0, 100, 1, 55, 'How hard the growl rides on each pulse. In recordings of real engines at full throttle it tears and flutters with the beat. 0 is the smooth sound of the pipes alone.');
PARAMS['sound.range'] = n('Loudness range', '%', 0, 100, 1, 34, '100 is as loud as it really is: idle is far quieter than full throttle. Less plays low revs louder, always by the same amount at the same speed. Nothing else ever changes the volume.');
PARAMS['sound.rasp'] = n('Shock waves', '×', 0.1, 3, 0.01, 1.4, 'Loud pulses steepen into shock waves on their way down the pipe. This is how much of that sharp edge is left once the stream has torn it up: the rasp at full throttle.');
PARAMS['sound.air'] = n('Rush of gas', '×', 0, 3, 0.01, 1, 'Noise of the gas in the valves and at the tip.');
PARAMS['sound.punch'] = n('Punch in the game', '', 0, 1, 0.01, 0.6, 'BeamNG only. How far the sound falls when you lift, and how hard it hits when you step on it. 0 keeps it even.');
PARAMS['sound.starter'] = pick('Starter', { auto: 'The one that suits the engine', four_new: 'Small modern four', four_old: 'Old four', six: 'Straight six', v6: 'V6', v8_new: 'Sports car V8', v8_truck: 'Pushrod V8', v8_big: 'Hot rod big block', v8_old: 'Flathead V8', diesel: 'Cold diesel', truck: 'Big truck', kick: 'Kick starter' }, 'auto', 'Recordings of real engines being cranked. It goes into the game with the engine.');
PARAMS['sound.starterLevel'] = n('Starter level', 'dB', -20, 12, 0.5, 0);
PARAMS['sound.crank'] = n('Cranking when warm', 's', 0, 6, 0.1, 0, '0 picks a time that suits the engine: longer with a carburettor or a diesel. What the cold adds is under Cold start.');

export const FUELS = { // US pumps show the mean of two ways to measure octane: 87 there is 91 here
  // energy J/kg, air needed per fuel, octane, how much it cools the charge in kelvin, speed of burning
  p87: { lhv: 43.5e6, afr: 14.6, ron: 91, cool: 14, burn: 1, jbeam: 'gasoline' },
  p95: { lhv: 43.5e6, afr: 14.6, ron: 95, cool: 14, burn: 1, jbeam: 'gasoline' },
  p98: { lhv: 43.5e6, afr: 14.6, ron: 98, cool: 14, burn: 1, jbeam: 'gasoline' },
  race: { lhv: 43.8e6, afr: 14.7, ron: 113, cool: 17, burn: 1.05, jbeam: 'gasoline' },
  e85: { lhv: 29.2e6, afr: 9.8, ron: 108, cool: 34, burn: 1.12, jbeam: 'gasoline' },
  methanol: { lhv: 19.9e6, afr: 6.45, ron: 114, cool: 62, burn: 1.2, jbeam: 'gasoline' },
  diesel: { lhv: 42.8e6, afr: 14.5, ron: 0, cool: 0, burn: 1, jbeam: 'diesel' },
};

// How each way of getting fuel in behaves.
// cool: share of the fuel's cooling that reaches the air before the valve. inside: the same, in the cylinder. inCyl: share injected there.
// film: fuel that lags behind on wet walls. spread: how unevenly the cylinders are fed. time: share of a cycle there is to inject in. tick: noise.
export const INJECTION = {
  port: { cool: 1, inside: 0, inCyl: 0, film: 0.04, spread: 0.006, time: 0.9, tick: 0.12 },
  batch: { cool: 0.92, inside: 0, inCyl: 0, film: 0.075, spread: 0.014, time: 0.95, tick: 0.12 },
  direct: { cool: 0, inside: 1.75, inCyl: 1, film: 0, spread: 0.004, time: 0.34, tick: 1 },
  dual: { cool: 0.5, inside: 0.9, inCyl: 0.5, film: 0.02, spread: 0.004, time: 1.24, tick: 0.55 },
  shower: { cool: 1.45, inside: 0, inCyl: 0, film: 0.16, spread: 0.02, time: 0.95, tick: 0.1 },
  tbi: { cool: 0.8, inside: 0, inCyl: 0, film: 0.3, spread: 0.055, time: 0.95, tick: 0.05 },
  mech: { cool: 1.25, inside: 0, inCyl: 0, film: 0.18, spread: 0.03, time: 1, tick: 0 },
  carb: { cool: 1.15, inside: 0, inCyl: 0, film: 0.26, spread: 0.04, time: 1, tick: 0 },
};
export const injectionOf = (s) => INJECTION[['carb', 'slide'].includes(s.intake.type) && s.fuel.injection !== 'mech' ? 'carb' : s.fuel.injection === 'port' && s.fuel.fire === 'batch' ? 'batch' : s.fuel.injection];
// premix: how much burns at once, which is the clatter. slow: how long the rest takes.
export const DIESEL = { rail: { quick: 0.75, premix: 1, slow: 0.92, tick: 0.5, gears: 0.15 }, unit: { quick: 0.8, premix: 1.25, slow: 0.95, tick: 1.1, gears: 0.4 }, pump: { quick: 0.9, premix: 1.45, slow: 1.15, tick: 0.7, gears: 1 }, chamber: { quick: 0.8, premix: 0.8, slow: 1.25, tick: 0.5, gears: 0.9 } };

export const get = (o, path) => path.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
export function set(o, path, v) {
  const keys = path.split('.'), last = keys.pop();
  let at = o;
  for (const k of keys) at = at[k] && typeof at[k] === 'object' ? at[k] : (at[k] = {});
  at[last] = v;
  return o;
}
export const clone = (o) => JSON.parse(JSON.stringify(o));

// A value as it may be used, or an error that says what is wrong with it.
export function check(path, v) {
  const p = Object.hasOwn(PARAMS, path) ? PARAMS[path] : null;
  if (!p) throw new Error(`There is no value called ${path}`);
  if (p.options) { if (!Object.hasOwn(p.options, v)) throw new Error(`${path} must be one of ${Object.keys(p.options).join(', ')}`); return v; }
  if (p.flag) return v === true || v === 'true' || v === 1;
  if (p.text) return String(v ?? '').slice(0, 80);
  const x = Number(v);
  if (v === null || v === '' || !Number.isFinite(x)) throw new Error(`${path} must be a number`);
  const y = Math.max(p.min, Math.min(p.max, x));
  return p.step >= 1 ? Math.round(y) : Math.round(y * 1000) / 1000;
}

// Any file or half a spec becomes a whole one that the physics can run.
export function clean(raw) {
  const s = { name: String(raw?.name || 'My engine').replace(/[\u0000-\u001f"\\]/g, ' ').trim().slice(0, 40) || 'My engine', about: String(raw?.about || '').slice(0, 300) };
  for (const [path, p] of Object.entries(PARAMS)) {
    let v = get(raw, path);
    try { v = v === undefined ? p.def : check(path, v); } catch { v = p.def; }
    set(s, path, v);
  }
  // Engines from before there were cold starts, and ready-made ones: a diesel hardly idles higher, a carburettor on its choke does, and coughs.
  if (!raw?.cold) Object.assign(s.cold, s.fuel.type === 'diesel' ? { idle: 18, rough: 1.2, stall: 5 } : ['carb', 'slide'].includes(s.intake.type) || ['mech', 'shower', 'tbi'].includes(s.fuel.injection) ? { idle: 85, rough: 1.4, clear: 25, stall: 35, choke: 20 } : {});
  const b = s.block, two = isTwo(s);
  if (two) {
    if (s.fuel.type === 'diesel') s.fuel.type = 'p98'; b.cylinders = Math.min(8, b.cylinders);
    const T = s.two; T.valveDuration = Math.min(T.valveDuration, T.exhaustDuration); T.transferDuration = Math.min(T.transferDuration, (T.valve ? T.valveDuration : T.exhaustDuration) - 10); T.valveFull = Math.max(T.valveFull, T.valveOpens + 100);
    if (['carb', 'plenum'].includes(s.intake.type)) s.intake.type = s.fuel.injection === 'port' ? 'slide' : 'itb'; s.head.vvt = 0; s.head.switchRpm = 0; s.ecu.chop = 0;
    if (hasTurbine(s) && s.exhaust.header === 'chamber') s.exhaust.header = 'merge';
    if (chambered(s) && s.chamber.auto) for (const [k, v] of Object.entries(pipeFor(s))) set(s, k, check(k, v));
    const C = s.chamber; C.headerEnd = Math.max(C.headerEnd, s.exhaust.primaryDia); C.bellyDia = Math.max(C.bellyDia, C.headerEnd + 2); C.stingerDia = Math.min(C.stingerDia, C.bellyDia - 2);
  } else if (s.exhaust.header === 'chamber') s.exhaust.header = 'merge';
  if (b.layout !== 'I' && b.cylinders % 2) b.cylinders = Math.min(16, b.cylinders + 1);
  if (b.layout === 'I') b.cylinders = Math.min(8, b.cylinders);
  if (s.fuel.type === 'diesel') b.compression = Math.max(14, b.compression);
  b.rod = Math.max(b.rod, b.stroke * 1.25);
  // Valves that fit the bore.
  const fit = (count, d, share) => Math.min(d, Math.round(b.bore * share / Math.sqrt(count) * 10) / 10);
  s.head.intakeValve = fit(s.head.intakeValves, s.head.intakeValve, 0.6);
  s.head.exhaustValve = fit(s.head.exhaustValves, s.head.exhaustValve, 0.52);
  if (s.fuel.injection === 'shower' && s.intake.type !== 'itb') s.fuel.injection = 'port'; // needs throttles to spray into
  s.ecu.idle = Math.min(s.ecu.idle, s.ecu.redline * 0.5);
  s.ecu.launch = Math.min(s.ecu.launch, s.ecu.redline);
  return s;
}

const hasTurbine = (s) => s.boost.type === 'turbo' || s.boost.type === 'twin';
export const displacement = (s) => Math.PI / 4 * (s.block.bore / 1000) ** 2 * (s.block.stroke / 1000) * s.block.cylinders; // m³

// ---------------------------------------------------------------- crank and firing order

const mod = (a, b) => ((a % b) + b) % b;
const USUAL = {
  I1: '1', I2: '1-2', I3: '1-3-2', I4: '1-3-4-2', I5: '1-2-4-5-3', I6: '1-5-3-6-2-4', I7: '1-3-5-7-2-4-6', I8: '1-6-2-5-8-3-7-4',
  V2: '1-2', V4: '1-3-4-2', V6: '1-4-3-6-5-2', V8cross: '1-8-4-3-6-5-7-2', V8flat: '1-6-3-8-7-4-5-2', V8alt: '1-2-7-8-5-6-3-4', V10: '1-10-9-4-3-6-5-8-7-2', V12: '1-4-9-8-5-2-11-10-3-6-7-12',
  F2: '1-2', F4: '1-3-2-4', F6: '1-6-2-4-3-5',
};

// Where every cylinder sits and when it fires, in crank degrees from 0 to 720.
export function layout(s) {
  if (isTwo(s)) return everyTurn(s);
  const at = s.block.firstBank, first = arrange(s, at === 'right');
  if (at !== 'auto' || s.block.layout !== 'V' || !first.refused) return first;
  const other = arrange(s, true); return other.refused ? first : other;
}

// A two-stroke fires each time a piston gets to the top, so its crank alone sets the order.
function everyTurn(s) {
  const a = arrange({ ...s, block: { ...s.block, firing: '' } }, s.block.firstBank === 'right'), cyl = a.cyl; for (const c of cyl) c.fire = Math.round(c.tdc * 1e6) / 1e6 % 360;
  const first = cyl[0].fire, order = cyl.map((c, i) => [mod(Math.round((c.fire - first) * 1e4) / 1e4, 360), i + 1]).sort((x, y) => x[0] - y[0] || x[1] - y[1]), N = cyl.length, gaps = order.map((x, i) => (i < N - 1 ? order[i + 1][0] - x[0] : 360 - x[0])).map((g) => Math.round(g * 10) / 10), beats = gaps.filter((g) => g > 0.5);
  return { ...a, order: order.map((x) => x[1]), gaps, even: Math.max(...beats) - Math.min(...beats) < 1, note: '', refused: false };
}

function arrange(s, right) {
  const { layout: L, cylinders: N, crank, firing } = s.block;
  const angle = L === 'V' ? s.block.bankAngle : 180, rows = L === 'I' ? N : N / 2;
  const cyl = Array.from({ length: N }, (_, i) => ({ bank: L === 'I' ? 0 : i % 2, row: L === 'I' ? i : i >> 1 }));
  // Crank pins along the crank.
  const throwsOf = () => {
    if (L === 'I') return { 1: [0], 2: [0, crank !== 'cross' || isTwo(s) ? 180 : 0], 3: [0, 240, 120], 4: crank === 'alt' ? [0, 180, 0, 180] : crank === 'flat' ? [0, 180, 180, 0] : [0, 90, 270, 180], 5: [0, 144, 216, 288, 72], 6: isTwo(s) && crank === 'cross' ? [0, 240, 120, 180, 60, 300] : [0, 240, 120, 120, 240, 0], 7: Array.from({ length: 7 }, (_, i) => i * 360 / 7), 8: [0, 270, 90, 180, 180, 90, 270, 0] }[N];
    if (rows === 4) return crank === 'alt' ? [0, 180, 0, 180] : crank === 'flat' ? [0, 180, 180, 0] : [0, 90, 270, 180];
    if (rows === 6) return [0, 240, 120, 120, 240, 0];
    if (rows === 5) return [0, 72, 288, 144, 216];
    if (rows === 3) return [0, 120, 240];
    if (rows === 2) return [0, 180];
    if (rows === 8) return [0, 270, 90, 180, 180, 90, 270, 0];
    return Array.from({ length: rows }, (_, i) => i * 360 / rows);
  };
  // An in-line four with a cross-plane crank is only for those who ask for it; the usual one is flat.
  const pins = throwsOf();
  cyl.forEach((c, i) => {
    const side = (c.bank ? -angle / 2 : angle / 2) * (right ? -1 : 1);
    let pin = pins[c.row];
    if (L === 'F') { pin += c.bank ? 180 : 0; c.tilt = c.bank ? -90 : 90; } // a boxer: every piston has a pin of its own
    else if (L === 'V') {
      c.tilt = side;
      // Split pins turn the second bank's pin so that the bank follows evenly.
      if (s.block.splitPins && (N === 6 || N === 10 || N === 2)) pin += c.bank ? (720 / N - angle) * (right ? -1 : 1) : 0;
    } else c.tilt = 0;
    c.pin = mod(pin, 360);
    c.tdc = mod(c.tilt - c.pin, 360); // the crank angle where this piston is at the top
  });
  const wanted = String(firing || '').split(/[^0-9]+/).filter(Boolean).map(Number);
  const ok = (o) => o.length === N && new Set(o).size === N && o.every((c) => c >= 1 && c <= N);
  const usual = (USUAL[L + N + (L === 'V' && N === 8 ? crank : '')] || '').split('-').map(Number);
  // Fires in this order: every next cylinder at its next top after the one before.
  const place = (order) => {
    const at = []; let now = cyl[order[0] - 1].tdc;
    at[order[0] - 1] = now;
    for (let k = 1; k < N; k++) { const step = mod(cyl[order[k] - 1].tdc - now, 360); now += step; at[order[k] - 1] = now; }
    return now - cyl[order[0] - 1].tdc < 720 && now - cyl[order[0] - 1].tdc + 1e-6 < 720 ? at : null;
  };
  const uneven = (at) => { const a = at.map((x) => mod(x, 720)).sort((x, y) => x - y); return a.reduce((w, x, i) => Math.max(w, Math.abs(mod(a[(i + 1) % N] - x, 720) - 720 / N)), 0); };
  let order = ok(wanted) ? wanted : null, at = order && place(order), note = ''; const refused = !!order && !at;
  if (order && !at) { note = 'This firing order can\'t run on this crank, so the engine picked one that does.'; order = null; }
  else if (!order && wanted.length) note = `The firing order has to name each of the ${N} cylinders once.`;
  if (!at && ok(usual)) { order = usual; at = place(order); }
  if (!at || (!ok(wanted) && uneven(at) > 1)) {
    // Nothing usual fits: give each piston the one of its two tops that spaces them best.
    let best = null;
    const tries = Math.min(1 << (N - 1), 4096);
    for (let bits = 0; bits < tries; bits++) {
      const t = cyl.map((c, i) => c.tdc + (i && (bits >> (i - 1)) & 1 ? 360 : 0)), u = uneven(t);
      if (!best || u < best.u - 1e-6) best = { u, t };
      if (u < 0.01) break;
    }
    if (!at || best.u < uneven(at) - 0.5) at = best.t;
  }
  cyl.forEach((c, i) => { c.fire = mod(at[i], 720); });
  const first = cyl[0].fire;
  order = cyl.map((c, i) => [mod(c.fire - first, 720), i + 1]).sort((a, b) => a[0] - b[0]);
  const gaps = order.map((x, i) => Math.round(mod(order[(i + 1) % N][0] - x[0], 720) * 10) / 10 || 720);
  return { cyl, order: order.map((x) => x[1]), gaps, even: Math.max(...gaps) - Math.min(...gaps) < 1, note, right: right && L === 'V', refused };
}

// ---------------------------------------------------------------- ready-made engines

// The 2008 Corvette's engine, after the owner's data sheet. GM counts the cylinders as we do: odd ones on the left.
const LS3 = {
  'block.firing': '1-8-7-2-6-5-4-3', 'block.bore': 103.25, 'block.stroke': 92, 'block.rod': 154.9, 'block.compression': 10.7, 'block.inertia': 0.2, 'block.friction': 1.05, 'block.clearance': 0.03,
  'head.train': 'push', 'head.intakeValves': 1, 'head.exhaustValves': 1, 'head.intakeValve': 55, 'head.exhaustValve': 40.4, 'head.flow': 0.72, 'head.intakeLift': 14, 'head.exhaustLift': 13.25, 'head.intakeDuration': 267, 'head.exhaustDuration': 275, 'head.lobeSeparation': 117.5, 'head.camAdvance': -2.5, 'head.vvt': 0, 'head.lash': 0.3,
  'intake.runnerLength': 272, 'intake.runnerDia': 50, 'intake.plenum': 8, 'intake.throttle': 90, 'intake.openness': 0.45, 'fuel.type': 'p95', 'fuel.injectorSize': 440, 'ecu.idle': 650, 'ecu.chop': 0, 'ecu.redline': 6600, 'ecu.pops': 0.05, 'air.coolant': 86,
  'exhaust.header': 'log', 'exhaust.primaryLength': 180, 'exhaust.primaryDia': 43, 'exhaust.unequal': 20, 'exhaust.headerMetal': 'iron', 'exhaust.headerWall': 5, 'exhaust.collectorLength': 250, 'exhaust.collectorDia': 64, 'exhaust.crossover': 'x', 'exhaust.crossoverDia': 50, 'exhaust.pipeLength': 2600, 'exhaust.pipeDia': 64, 'exhaust.metal': 's409', 'exhaust.bends': 5, 'exhaust.cat': 'stock',
  'exhaust.muffler': 'chambered', 'exhaust.mufflerLength': 480, 'exhaust.mufflerVolume': 14, 'exhaust.packing': 0, 'exhaust.exit': 'both', 'exhaust.tailLength': 300 };
const P = (name, about, o) => { const s = { name, about }; for (const [k, v] of Object.entries(o)) set(s, k, v); return clean(s); };
export const PRESETS = [
  P('Coyote-style V8 5.0', 'Modern four-valve cross-plane V8 with a chopping idle tune.', { 'ecu.chop': 0.7 }),
  P('Big block V8 7.4', 'Two valves, a big cam and a carburettor. Chops at idle, done by 6000.', {
    'exhaust.metal': 'aluminised', 'exhaust.headerMetal': 'mild', 'exhaust.wall': 1.6,
    'block.bore': 108, 'block.stroke': 101.6, 'block.rod': 156, 'block.compression': 10.2, 'block.inertia': 0.28, 'block.material': 'iron', 'head.intakeValves': 1, 'head.exhaustValves': 1, 'head.intakeValve': 55.6, 'head.exhaustValve': 47.7, 'head.flow': 0.72,
    'head.intakeLift': 14.5, 'head.exhaustLift': 14.5, 'head.intakeDuration': 296, 'head.exhaustDuration': 302, 'head.lobeSeparation': 107, 'head.camAdvance': 4, 'head.vvt': 0, 'head.lash': 0.7, 'head.train': 'push', 'intake.type': 'carb', 'intake.runnerLength': 180, 'intake.runnerDia': 52, 'intake.plenum': 2.5, 'intake.throttle': 95, 'intake.openness': 0.85,
    'ecu.chop': 0.21, 'ecu.idle': 850, 'ecu.redline': 6200, 'exhaust.primaryDia': 50.8, 'exhaust.primaryLength': 860, 'exhaust.collectorDia': 82, 'exhaust.pipeDia': 76, 'exhaust.crossover': 'h', 'exhaust.cat': 'none', 'exhaust.pipeLength': 1500, 'exhaust.tipDia': 76, 'exhaust.muffler': 'chambered', 'fuel.lambda': 0.86, 'fuel.lambdaCruise': 0.95 }),
  P('Flat-plane V8 4.5', 'Italian-style: short stroke, flat crank, 9000 rpm.', {
    'exhaust.headerMetal': 'inconel', 'exhaust.headerWall': 1,
    'fuel.injection': 'direct', 'block.crank': 'flat', 'block.bore': 94, 'block.stroke': 81, 'block.rod': 137, 'block.compression': 12.5, 'block.inertia': 0.07, 'head.intakeValve': 38, 'head.exhaustValve': 32, 'head.flow': 0.92, 'head.intakeLift': 13.5, 'head.exhaustLift': 12, 'head.intakeDuration': 276, 'head.exhaustDuration': 270, 'head.vvt': 30, 'head.lobeSeparation': 111,
    'intake.runnerLength': 230, 'intake.runnerDia': 50, 'intake.plenum': 9, 'intake.throttle': 100, 'intake.openness': 0.7, 'ecu.chop': 0.21, 'ecu.idle': 1000, 'ecu.redline': 9000, 'exhaust.primaryLength': 620, 'exhaust.primaryDia': 46, 'exhaust.crossover': 'x', 'exhaust.pipeLength': 900, 'exhaust.muffler': 'straight', 'exhaust.packing': 0.3, 'exhaust.tailLength': 350, 'exhaust.unequal': 2 }),
  // Ford counts 1 to 4 on the right and 5 to 8 on the left, so its 1-5-4-8-3-7-2-6 is 1-2-7-8-5-6-3-4 here.
  P('Ford 5.2 Voodoo (GT350R)', 'The 2016 Mustang GT350R: flat-plane V8, 526 hp at 7500, no resonators, flaps open as in Sport. Ports, cam timing, runners and header sizes are estimates, set so that power and torque meet the factory figures and the sound comes as close as it gets to recordings of the car.', {
    'block.crank': 'alt', 'block.firstBank': 'right', 'block.bore': 94, 'block.stroke': 93, 'block.rod': 150.7, 'block.compression': 12, 'block.inertia': 0.12, 'block.clearance': 0.035, 'head.intakeValve': 38.3, 'head.exhaustValve': 32.5, 'head.flow': 0.84, 'head.intakeLift': 14, 'head.exhaustLift': 14, 'head.intakeDuration': 262, 'head.exhaustDuration': 270, 'head.lobeSeparation': 113.5, 'head.camAdvance': 0.5, 'head.vvt': 24, 'head.lash': 0.3,
    'intake.runnerLength': 268, 'intake.runnerDia': 50.5, 'intake.plenum': 8, 'intake.throttle': 87, 'intake.openness': 0.7, 'fuel.injectorSize': 363, 'ecu.idle': 900, 'ecu.chop': 0, 'ecu.redline': 8250, 'ecu.cutTime': 60, 'ecu.pops': 0.2,
    'block.spread': 5, 'block.friction': 0.88, 'sound.rasp': 0.9, 'sound.air': 3, 'exhaust.header': 'pairs', 'exhaust.secondaryLength': 560, 'exhaust.bankOffset': 50, 'exhaust.headerMetal': 's304', 'exhaust.primaryLength': 480, 'exhaust.primaryDia': 48, 'exhaust.unequal': 45, 'exhaust.collectorLength': 150, 'exhaust.collectorDia': 60, 'exhaust.crossover': 'x', 'exhaust.crossoverAt': 15, 'exhaust.crossoverDia': 34, 'exhaust.pipeLength': 2550, 'exhaust.pipeDia': 70, 'exhaust.cat': 'sport', 'exhaust.muffler': 'straight', 'exhaust.mufflerLength': 365, 'exhaust.mufflerVolume': 20, 'exhaust.packing': 0.21, 'exhaust.flap': 0.95, 'exhaust.tailLength': 750, 'exhaust.tipDia': 75 }),
  P('Chevrolet LS3 6.2 (2008 Corvette)', 'The pushrod V8 of the 2008 Corvette with the standard exhaust: 430 hp at 5900, 424 lb-ft at 4600. Port flow, runners, friction, manifold and silencer sizes are estimates, set so that power and torque meet the factory figures.', LS3),
  P('Chevrolet LS3 6.2 NPP (2008 Corvette)', 'The same engine with the optional NPP exhaust and its valves open. Set Exhaust flap to 0 and the valves are shut, as when cruising.', { ...LS3, 'exhaust.flap': 1, 'exhaust.tipDia': 102 }),
  P('GM 3.1 V6 (LH0)', 'The 1990s front-wheel-drive V6: iron block, pushrods, 140 hp. One muffled pipe. Cam timing, ports and exhaust sizes are estimates, set so that power and torque meet the factory figures.', {
    'exhaust.headerMetal': 'iron', 'exhaust.headerWall': 5, 'exhaust.metal': 'aluminised', 'exhaust.wall': 1.4, 'exhaust.bend': 'crush', 'exhaust.bends': 7,
    'block.cylinders': 6, 'block.bankAngle': 60, 'block.firing': '1-2-3-4-5-6', 'block.firstBank': 'right', 'block.bore': 89.02, 'block.stroke': 84, 'block.rod': 144.8, 'block.compression': 8.8, 'block.inertia': 0.17, 'block.material': 'iron', 'block.clearance': 0.04, 'block.friction': 1.65,
    'head.train': 'push', 'head.intakeValves': 1, 'head.exhaustValves': 1, 'head.intakeValve': 43.7, 'head.exhaustValve': 36.1, 'head.flow': 0.63, 'head.intakeLift': 10.02, 'head.exhaustLift': 10.4, 'head.intakeDuration': 270, 'head.exhaustDuration': 276, 'head.lobeSeparation': 113, 'head.camAdvance': -5, 'head.vvt': 0, 'head.lash': 0.3,
    'intake.runnerLength': 470, 'intake.runnerDia': 38.5, 'intake.plenum': 5, 'intake.throttle': 52, 'intake.openness': 0.15, 'fuel.type': 'p87', 'fuel.fire': 'batch', 'fuel.lambda': 0.88, 'ecu.chop': 0.0, 'ecu.idle': 700, 'ecu.redline': 6000, 'ecu.pops': 0.05,
    'exhaust.header': 'log', 'exhaust.primaryLength': 100, 'exhaust.primaryDia': 34, 'exhaust.collectorLength': 250, 'exhaust.collectorDia': 45, 'exhaust.crossover': 'y', 'exhaust.crossoverAt': 10, 'exhaust.bankOffset': 600, 'exhaust.pipeLength': 2600, 'exhaust.pipeDia': 53, 'exhaust.cat': 'stock', 'exhaust.catAt': 'joined', 'exhaust.muffler': 'stock', 'exhaust.mufflerLength': 500, 'exhaust.mufflerVolume': 10, 'exhaust.tailLength': 700, 'exhaust.tipDia': 50 }),
  P('Tuner straight six 3.0', 'Iron block and a big single turbo.', {
    'block.layout': 'I', 'block.cylinders': 6, 'block.bore': 86, 'block.stroke': 86, 'block.rod': 142, 'block.compression': 9, 'block.inertia': 0.16, 'block.material': 'iron', 'head.intakeValve': 33.6, 'head.exhaustValve': 29, 'head.intakeLift': 10, 'head.exhaustLift': 10, 'head.intakeDuration': 264, 'head.exhaustDuration': 264, 'head.lobeSeparation': 111,
    'intake.runnerLength': 300, 'intake.runnerDia': 46, 'intake.plenum': 5, 'intake.throttle': 80, 'intake.openness': 0.9, 'boost.type': 'turbo', 'boost.psi': 21, 'boost.size': 69, 'boost.ar': 0.8, 'boost.valve': 'bov', 'boost.whine': 0.6, 'fuel.lambda': 0.82, 'ecu.redline': 7600, 'ecu.chop': 0.35, 'ecu.idle': 850, 'ecu.limiter': 'spark', 'ecu.pops': 0.2,
    'exhaust.primaryLength': 420, 'exhaust.primaryDia': 42, 'exhaust.collectorDia': 60, 'exhaust.pipeDia': 89, 'exhaust.pipeLength': 2600, 'exhaust.cat': 'none', 'exhaust.muffler': 'straight', 'exhaust.packing': 0.35, 'exhaust.tipDia': 110 }),
  P('Rally boxer four 2.5', 'Unequal headers and a turbo: the off-beat rumble.', {
    'exhaust.headerMetal': 'iron', 'exhaust.headerWall': 4.5,
    'block.layout': 'F', 'block.cylinders': 4, 'block.crank': 'flat', 'block.bore': 99.5, 'block.stroke': 79, 'block.rod': 131, 'block.compression': 8.6, 'block.inertia': 0.12, 'head.intakeValve': 36, 'head.exhaustValve': 32, 'head.intakeLift': 10, 'head.exhaustLift': 10, 'head.intakeDuration': 256, 'head.exhaustDuration': 256, 'head.lobeSeparation': 111,
    'intake.runnerLength': 280, 'intake.runnerDia': 45, 'intake.plenum': 3.5, 'intake.throttle': 70, 'boost.type': 'turbo', 'boost.psi': 16, 'boost.size': 52, 'boost.ar': 0.8, 'boost.valve': 'recirc', 'fuel.lambda': 0.8, 'ecu.chop': 0.44, 'ecu.idle': 800, 'ecu.redline': 6900, 'ecu.pops': 0.25, 'exhaust.header': 'pairs', 'exhaust.unequal': 50, 'exhaust.primaryLength': 480, 'exhaust.primaryDia': 42, 'exhaust.collectorDia': 54, 'exhaust.crossover': 'y',
    'exhaust.pipeDia': 76, 'exhaust.cat': 'none', 'exhaust.muffler': 'straight', 'exhaust.packing': 0.3, 'exhaust.pipeLength': 2400, 'exhaust.tipDia': 100 }),
  P('High-rev four 2.0', 'Cam switch at 5800, 8600 rpm, no boost.', {
    'block.layout': 'I', 'block.cylinders': 4, 'block.crank': 'flat', 'block.bore': 87, 'block.stroke': 84, 'block.rod': 153, 'block.compression': 11.7, 'block.inertia': 0.07, 'head.intakeValve': 36, 'head.exhaustValve': 31, 'head.flow': 0.88, 'head.intakeLift': 9.5, 'head.exhaustLift': 9, 'head.intakeDuration': 240, 'head.exhaustDuration': 240, 'head.lobeSeparation': 108, 'head.switchRpm': 5800, 'head.switchDuration': 48, 'head.switchLift': 3.2,
    'intake.runnerLength': 270, 'intake.runnerDia': 47, 'intake.plenum': 3, 'intake.throttle': 70, 'intake.openness': 0.9, 'ecu.chop': 0.18, 'ecu.idle': 850, 'ecu.redline': 8600, 'exhaust.header': 'merge', 'exhaust.primaryLength': 720, 'exhaust.primaryDia': 45, 'exhaust.collectorDia': 60, 'exhaust.pipeDia': 63, 'exhaust.muffler': 'straight', 'exhaust.pipeLength': 2200, 'exhaust.cat': 'sport', 'exhaust.tipDia': 90 }),
  P('Supercar V10 5.2', 'Even-firing V10 that climbs to 8700.', {
    'exhaust.metal': 'titanium', 'exhaust.wall': 1.2, 'exhaust.headerMetal': 'inconel', 'exhaust.headerWall': 1,
    'fuel.injection': 'dual', 'block.cylinders': 10, 'block.bore': 84.5, 'block.stroke': 92.8, 'block.rod': 154, 'block.compression': 12.7, 'block.inertia': 0.11, 'head.intakeValve': 35, 'head.exhaustValve': 30, 'head.flow': 0.9, 'head.intakeLift': 12, 'head.exhaustLift': 11, 'head.intakeDuration': 282, 'head.exhaustDuration': 268, 'head.vvt': 30, 'head.lobeSeparation': 111, 'intake.runnerLength': 260, 'intake.runnerDia': 46, 'intake.plenum': 9, 'intake.throttle': 105, 'intake.openness': 0.6,
    'ecu.chop': 0.21, 'ecu.idle': 900, 'ecu.redline': 8700, 'ecu.pops': 0.15, 'exhaust.primaryLength': 560, 'exhaust.primaryDia': 43, 'exhaust.collectorDia': 65, 'exhaust.pipeLength': 700, 'exhaust.tailLength': 300, 'exhaust.muffler': 'straight', 'exhaust.packing': 0.25, 'exhaust.crossover': 'x' }),
  P('Grand tourer V12 6.5', 'Smooth from idle, a wail at the top.', {
    'block.cylinders': 12, 'block.bankAngle': 60, 'block.bore': 94, 'block.stroke': 78, 'block.rod': 137, 'block.compression': 13, 'block.inertia': 0.13, 'head.intakeValve': 38, 'head.exhaustValve': 32, 'head.flow': 0.92, 'head.intakeLift': 12.5, 'head.exhaustLift': 11.5, 'head.intakeDuration': 284, 'head.exhaustDuration': 270, 'head.vvt': 30, 'head.lobeSeparation': 111, 'intake.runnerLength': 240, 'intake.runnerDia': 48, 'intake.plenum': 12, 'intake.throttle': 120, 'intake.openness': 0.6,
    'ecu.chop': 0.0, 'ecu.idle': 950, 'ecu.redline': 8900, 'exhaust.primaryLength': 600, 'exhaust.primaryDia': 45, 'exhaust.collectorDia': 72, 'exhaust.pipeLength': 1300, 'exhaust.pipeDia': 70, 'exhaust.muffler': 'straight', 'exhaust.packing': 0.35, 'exhaust.crossover': 'x' }),
  P('Drag V8 8.2 supercharged', 'Roots blower, methanol and open stacks.', {
    'exhaust.headerMetal': 'mild', 'exhaust.headerWall': 1.6,
    'block.bore': 112, 'block.stroke': 104, 'block.rod': 168, 'block.compression': 9, 'block.inertia': 0.2, 'block.material': 'alu', 'head.intakeValves': 1, 'head.exhaustValves': 1, 'head.intakeValve': 60, 'head.exhaustValve': 49, 'head.flow': 0.95, 'head.intakeLift': 19, 'head.exhaustLift': 18, 'head.intakeDuration': 314, 'head.exhaustDuration': 322, 'head.lobeSeparation': 112, 'head.vvt': 0, 'head.lash': 1, 'head.train': 'push', 'intake.runnerLength': 120, 'intake.runnerDia': 58, 'intake.plenum': 7, 'intake.throttle': 150, 'intake.openness': 1,
    'boost.type': 'roots', 'boost.psi': 26, 'boost.intercooler': 0, 'boost.whine': 0.8, 'fuel.type': 'methanol', 'fuel.injection': 'mech', 'fuel.lambda': 0.75, 'fuel.lambdaCruise': 0.8, 'ecu.chop': 0.18, 'ecu.idle': 1200, 'ecu.redline': 7800, 'ecu.limiter': 'spark', 'ecu.pops': 0.2, 'exhaust.header': 'open', 'exhaust.primaryLength': 520, 'exhaust.primaryDia': 57 }),
  P('V-twin 1.7', 'Forty-five degrees on one crank pin: potato, potato.', {
    'exhaust.headerMetal': 'mild', 'exhaust.headerWall': 1.8, 'exhaust.metal': 'mild',
    'block.cylinders': 2, 'block.bankAngle': 45, 'block.splitPins': false, 'block.bore': 98.4, 'block.stroke': 111.1, 'block.rod': 190, 'block.compression': 9.5, 'block.inertia': 0.12, 'head.intakeValves': 1, 'head.exhaustValves': 1, 'head.intakeValve': 48, 'head.exhaustValve': 40, 'head.flow': 0.7, 'head.intakeLift': 12, 'head.exhaustLift': 12, 'head.intakeDuration': 262, 'head.exhaustDuration': 268, 'head.lobeSeparation': 107, 'head.vvt': 0, 'head.lash': 0.7, 'head.train': 'push',
    'intake.type': 'carb', 'intake.runnerLength': 120, 'intake.runnerDia': 44, 'intake.plenum': 0.4, 'intake.throttle': 46, 'intake.openness': 0.9, 'ecu.chop': 0.18, 'ecu.idle': 850, 'ecu.redline': 5600, 'exhaust.header': 'open', 'exhaust.primaryLength': 1100, 'exhaust.primaryDia': 44 }),
  P('Motocross two-stroke 250', 'Liquid-cooled single with reeds, a power valve and an expansion chamber, like a YZ250. Bore, stroke, compression and carburettor are the factory ones; port timing, reeds and pipe are estimates, set so that the compression with the valve open and shut and the power meet published figures.', {
    'block.strokes': 'two', 'block.layout': 'I', 'block.cylinders': 1, 'block.bore': 66.4, 'block.stroke': 72, 'block.rod': 130, 'block.compression': 8.9, 'block.inertia': 0.006, 'block.friction': 0.8, 'block.clearance': 0.055, 'block.spread': 3, 'block.oil': 'thick',
    'two.exhaustDuration': 193.5, 'two.exhaustWidth': 84, 'two.valveDuration': 166, 'two.valveOpens': 5500, 'two.valveFull': 7800, 'two.transferDuration': 126.5, 'two.transferWidth': 220, 'two.scavenging': 0.65, 'two.case': 1.35, 'ignition.mode': 'map', 'ignition.idle': 12, 'ignition.low': 18, 'ignition.mid': 24, 'ignition.high': 18, 'ignition.top': 12, 'two.reedArea': 24,
    'intake.type': 'slide', 'intake.runnerLength': 90, 'intake.runnerDia': 40, 'intake.throttle': 38, 'intake.openness': 0.6, 'fuel.type': 'p98', 'fuel.lambdaCruise': 0.85, 'ecu.idle': 1700, 'ecu.redline': 9800, 'ecu.limiter': 'spark', 'ecu.chop': 0, 'ecu.pops': 0, 'ecu.cutTime': 30, 'sound.starter': 'auto',
    'exhaust.header': 'chamber', 'exhaust.headerMetal': 'mild', 'exhaust.headerWall': 1, 'exhaust.metal': 's304', 'exhaust.wall': 1.2, 'exhaust.cat': 'none', 'exhaust.muffler': 'straight', 'exhaust.mufflerLength': 330, 'exhaust.mufflerVolume': 2, 'exhaust.mufflerShape': 'oval', 'exhaust.packing': 0.5, 'exhaust.tailLength': 50, 'exhaust.tipDia': 30, 'chamber.tuned': 8700, 'sound.exhaust.mid': 12, 'sound.exhaust.midHz': 230, 'sound.exhaust.high': 7, 'sound.depth': 9, 'sound.pipe.level': 8 }),
  P('Turbo diesel six 3.0', 'A modern car diesel with common rail: 228 hp at 4000, 500 Nm from 1750.', {
    'sound.boost.level': -8, 'boost.intercooler': 78, 'block.inertia': 0.25, 'block.spread': 4, 'fuel.maxTorque': 500, 'fuel.maxPower': 228, 'ecu.limiter': 'soft',
    'exhaust.headerMetal': 'iron', 'exhaust.headerWall': 6, 'exhaust.metal': 'aluminised',
    'block.layout': 'I', 'block.cylinders': 6, 'block.bore': 84, 'block.stroke': 90, 'block.rod': 138, 'block.compression': 16.5, 'block.material': 'iron', 'head.intakeValve': 28, 'head.exhaustValve': 26, 'head.intakeLift': 8.5, 'head.exhaustLift': 8.5, 'head.intakeDuration': 226, 'head.exhaustDuration': 238, 'head.vvt': 0, 'head.lobeSeparation': 110, 'intake.runnerLength': 200, 'intake.runnerDia': 38, 'intake.plenum': 4, 'intake.throttle': 80,
    'boost.type': 'turbo', 'boost.psi': 22, 'boost.size': 50, 'boost.ar': 0.5, 'boost.valve': 'recirc', 'boost.whine': 0.8, 'fuel.type': 'diesel', 'fuel.lambda': 1.25, 'ecu.chop': 0.0, 'ecu.idle': 700, 'ecu.redline': 4900, 'ecu.pops': 0, 'exhaust.header': 'log', 'exhaust.primaryLength': 120, 'exhaust.primaryDia': 36, 'exhaust.collectorDia': 50, 'exhaust.pipeDia': 70, 'exhaust.muffler': 'turbo', 'exhaust.cat': 'stock' }),
  P('Cammed muscle V8 6.2', 'Pushrods, long headers, no catalysts and a race cam: chop, chop, chop.', {
    'exhaust.metal': 'aluminised', 'exhaust.headerWrap': 'coat',
    'block.bore': 103.25, 'block.stroke': 92, 'block.rod': 154, 'block.compression': 11.3, 'block.inertia': 0.19, 'head.train': 'push', 'head.intakeValves': 1, 'head.exhaustValves': 1, 'head.intakeValve': 55, 'head.exhaustValve': 40.4, 'head.flow': 0.84, 'head.intakeLift': 15.6, 'head.exhaustLift': 15.6, 'head.intakeDuration': 292, 'head.exhaustDuration': 304, 'head.lobeSeparation': 110, 'head.camAdvance': 3, 'head.vvt': 0, 'head.lash': 0.55,
    'block.firing': '1-8-7-2-6-5-4-3', 'intake.runnerLength': 250, 'intake.runnerDia': 48, 'intake.plenum': 7, 'intake.throttle': 90, 'intake.openness': 0.8, 'ecu.chop': 0.53, 'ecu.idle': 880, 'ecu.redline': 7000, 'exhaust.primaryLength': 860, 'exhaust.primaryDia': 47.6, 'exhaust.collectorDia': 76, 'exhaust.pipeDia': 76, 'exhaust.cat': 'none', 'exhaust.crossover': 'none', 'exhaust.muffler': 'chambered', 'exhaust.mufflerLength': 330, 'exhaust.mufflerVolume': 8, 'exhaust.packing': 0, 'exhaust.pipeLength': 1900, 'exhaust.tailLength': 350, 'exhaust.tipDia': 90 }),
  P('Group B five 2.1 turbo', 'Five cylinders, one very big turbo that wakes up late, and a screamer pipe.', {
    'exhaust.headerMetal': 'inconel', 'exhaust.headerWall': 1.2, 'exhaust.headerWrap': 'wrap', 'exhaust.metal': 'inconel', 'exhaust.wall': 1,
    'block.layout': 'I', 'block.cylinders': 5, 'block.bore': 81, 'block.stroke': 83.6, 'block.rod': 144, 'block.compression': 7.8, 'block.inertia': 0.11, 'block.material': 'iron', 'head.intakeValve': 34, 'head.exhaustValve': 30, 'head.flow': 0.85, 'head.intakeLift': 11, 'head.exhaustLift': 11, 'head.intakeDuration': 268, 'head.exhaustDuration': 268, 'head.lobeSeparation': 111, 'head.vvt': 0, 'head.lash': 0.5, 'intake.runnerLength': 220, 'intake.runnerDia': 44, 'intake.plenum': 4, 'intake.throttle': 75, 'intake.openness': 1,
    'boost.type': 'turbo', 'boost.psi': 27, 'boost.size': 63, 'boost.ar': 0.7, 'boost.gate': 'air', 'boost.valve': 'none', 'boost.whine': 0.75, 'fuel.type': 'race', 'fuel.lambda': 0.8, 'ecu.chop': 0.26, 'ecu.idle': 1100, 'ecu.redline': 8200, 'ecu.pops': 0.3, 'exhaust.primaryLength': 380, 'exhaust.primaryDia': 42, 'exhaust.collectorDia': 62, 'exhaust.unequal': 12, 'exhaust.pipeDia': 76, 'exhaust.pipeLength': 1100, 'exhaust.cat': 'none', 'exhaust.muffler': 'none', 'exhaust.tailLength': 300, 'exhaust.tipDia': 90 }),
  P('Supercharged V8 6.2 (twin-screw)', 'Whine from the first touch of the pedal. Cross-plane rumble under it.', {
    'block.bore': 103.9, 'block.stroke': 90.9, 'block.rod': 157, 'block.compression': 9.5, 'block.inertia': 0.22, 'block.material': 'iron', 'head.train': 'push', 'head.intakeValves': 1, 'head.exhaustValves': 1, 'head.intakeValve': 54.3, 'head.exhaustValve': 42, 'head.flow': 0.82, 'head.intakeLift': 14, 'head.exhaustLift': 13.6, 'head.intakeDuration': 276, 'head.exhaustDuration': 292, 'head.lobeSeparation': 115, 'head.vvt': 0, 'intake.runnerLength': 160, 'intake.runnerDia': 50, 'intake.plenum': 5, 'intake.throttle': 92, 'intake.openness': 0.7,
    'boost.type': 'screw', 'boost.psi': 11.5, 'boost.lobes': 4, 'boost.intercooler': 75, 'boost.whine': 0.85, 'ecu.chop': 0.09, 'ecu.idle': 750, 'ecu.redline': 6300, 'ecu.pops': 0.2, 'exhaust.primaryLength': 500, 'exhaust.primaryDia': 47, 'exhaust.collectorDia': 70, 'exhaust.pipeDia': 70, 'exhaust.crossover': 'x', 'exhaust.muffler': 'straight', 'exhaust.packing': 0.2, 'exhaust.tipDia': 100 }),
  ...DIESELS.map((d) => P(...d)),
];
