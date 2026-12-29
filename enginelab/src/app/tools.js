import { ROOMS } from '../core/rooms.js';
// What Claude can do in the app. The same list feeds the MCP server, the live folder and the checks on what comes in.
const obj = (properties = {}, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const str = (description, e) => ({ type: 'string', description, ...(e ? { enum: e } : {}) }), num = (description) => ({ type: 'number', description }), bool = (description) => ({ type: 'boolean', description });

export const TOOLS = [
  { name: 'get_engine', description: 'The engine that is open now: every value, displacement, firing order and gaps, the last dyno run, and what the running engine is doing. Start here.', schema: obj({ only: str('Only this section, such as exhaust or sound. Leave out for everything.') }) },
  { name: 'list_values', description: 'Every value that can be set, with unit, limits and what it does to the engine and its sound.', schema: obj({ section: str('block, head, intake, boost, fuel, ignition, ecu, exhaust or sound. Leave out for all.') }) },
  { name: 'set_values', description: 'Changes values on the open engine. The person sees and hears it at once, marked as yours, and can undo it. Change a few things at a time and say why.', schema: obj({ changes: { type: 'object', description: 'Path to value, such as {"exhaust.primaryLength": 520, "exhaust.crossover": "x"}. Paths come from list_values.' }, why: str('One short sentence for the person: what this is meant to do.') }, ['changes']) },
  { name: 'dyno', description: 'Runs the engine at full throttle over its whole speed range and returns torque, power, knock, exhaust temperature and more. Also returns the difference to the run before.', schema: obj({ points: num('How many engine speeds, 8 to 40. Usually 16.') }) },
  { name: 'listen', description: 'Measures the sound at one speed and throttle, since you cannot hear it: loudness, brightness, level per octave, strongest engine orders, and how rough it is, for the whole mix and each part.', schema: obj({ rpm: num('Engine speed'), throttle: num('0 to 1. 1 is full.') }, ['rpm']) },
  { name: 'run', description: 'Works the live engine, so that the person hears and sees it.', schema: obj({ action: str('start, cold_start (at the air temperature that is set, whatever it was before), stop, rev (a blip), throttle (stay at value), hold (keep a speed: value in rpm), free (no load), drive (in a car), shift_up, shift_down, pull (full-throttle dyno run you can hear), slow (speed of time, value 0.01 to 1)', ['start', 'cold_start', 'stop', 'rev', 'throttle', 'hold', 'free', 'drive', 'shift_up', 'shift_down', 'pull', 'slow']), value: num('For throttle 0 to 1, for hold rpm, for slow 0.01 to 1') }, ['action']) },
  { name: 'view', description: 'Moves the camera, opens the engine up, or changes the room or the microphone.', schema: obj({ camera: str('Where to look from. place shows the surroundings too. With a car: bay looks into its engine bay, exhaust shows the whole exhaust through the car, under lifts it and looks at the pipes from below, car shows all of it', ['front', 'headers', 'top', 'exhaust', 'tail', 'intake', 'whole', 'place', 'bay', 'under', 'car']), part: str('Look at one part: block, head, valves, ignition, crank, pistons, rods, front, intake, fuel, header, exhaust or boost'), mode: str('How the engine is shown', ['solid', 'cut', 'xray', 'inside']), room: str('Room, seen and heard', Object.keys(ROOMS)), mic: str('Where one listens from', ['camera', 'tail', 'bay', 'cabin', 'pass']), open: str('With a car: open something on it. A closed hood muffles the engine', ['hood', 'trunk', 'doors', 'all']), close: str('Close it again', ['hood', 'trunk', 'doors', 'all']) }) },
  { name: 'pick_car', description: 'Builds the engine into a car from the person\'s game: the car stands in the room with the engine in its bay, and an exhaust is worked out for it: header, pipes and silencer from the room there is. car.style says what kind (factory, sport, race, or own to keep the values as they are). Without id it lists the cars. Move the engine with the car.* values and choose where the exhaust comes out with exhaust.exit. An empty id takes the car away.', schema: obj({ id: str('Name of the car from the list, such as pickup') }) },
  { name: 'screenshot', description: 'A picture of the 3D view, or of the whole window.', schema: obj({ window: bool('true for the whole window with all panels') }) },
  { name: 'open_engine', description: 'Opens a ready-made engine or one that the person saved. Without a name it lists them. The open engine can be brought back with undo.', schema: obj({ name: str('Name from the list') }) },
  { name: 'save_engine', description: 'Saves the open engine in the person\'s library.', schema: obj({ name: str('New name. Leave out to keep the name.') }) },
  { name: 'import_recording', description: 'Loads a recording of a real engine from a file or folder on this computer: a rev-up, loops with the speed in their name, or a BeamNG mod with engine sounds. It is then mixed in with sound.blend.', schema: obj({ path: str('Full path of the file or folder'), cylinders: num('Cylinders of the recorded engine') , bank: str('For a mod with several engine sounds: which one') }, ['path']) },
  { name: 'export_beamng', description: 'Makes a BeamNG mod from the open engine: power, torque and sound. Without install it is saved as a file. Installing changes the person\'s game, so only do that when they ask for it.', schema: obj({ cars: { type: 'array', items: { type: 'string' }, description: 'Game names of the cars, such as pickup. Leave out to list the cars that it fits.' }, install: bool('true puts it into the game') }) },
  { name: 'undo', description: 'Takes back the last change, whoever made it.', schema: obj({}) },
  { name: 'redo', description: 'Brings back what undo took away.', schema: obj({}) },
  { name: 'say', description: 'Writes a message to the person inside the app.', schema: obj({ text: str('The message') }, ['text']) },
  { name: 'read_messages', description: 'What the person wrote to you in the app, and what they changed since you last looked.', schema: obj({}) },
];

export function checkArgs(name, args = {}) {
  const t = TOOLS.find((x) => x.name === name); if (!t) throw new Error(`There is no tool called ${name}`);
  if (typeof args !== 'object' || args === null || Array.isArray(args)) throw new Error('Arguments must be an object');
  for (const k of t.schema.required) if (args[k] === undefined) throw new Error(`${name} needs ${k}`);
  for (const [k, v] of Object.entries(args)) {
    const p = Object.hasOwn(t.schema.properties, k) ? t.schema.properties[k] : null; if (!p) throw new Error(`${name} has no ${k}`);
    const type = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v; if (type !== p.type || (type === 'number' && !Number.isFinite(v))) throw new Error(`${k} must be ${p.type === 'object' ? 'an object' : 'of type ' + p.type}`);
    if (p.enum && !p.enum.includes(v)) throw new Error(`${k} must be one of ${p.enum.join(', ')}`);
  }
  return args;
}
