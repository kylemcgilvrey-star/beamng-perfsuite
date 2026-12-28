// The places an engine can run in: how each one answers to sound. How it looks is in ui/rooms.js.
// size: metres between the walls, across, along and up (0 is no roof). rt: seconds until the sound has died away. bright: how much of the high tones the
// walls give back. wet and early: how loud the tail and the first echoes are. echo: single far echoes, [metres to the wall, strength].
const room = (kind, name, size, rt, bright, wet, early, echo = []) => ({ kind, name, size, rt, bright, wet, early, echo });

export const ROOMS = {
  dyno: room('Indoors', 'Dyno cell', [9, 7, 4], 0.45, 0.45, 0.35, 0.5),
  garage: room('Indoors', 'Workshop', [18, 14, 6], 1.3, 0.6, 0.45, 0.55),
  showroom: room('Indoors', 'Showroom', [22, 18, 5], 1.7, 0.75, 0.42, 0.6),
  hangar: room('Indoors', 'Aircraft hangar', [60, 80, 18], 5.2, 0.42, 0.6, 0.4, [[36, 0.3]]),
  studio: room('Indoors', 'Dead quiet', [8, 8, 4], 0.05, 0.2, 0, 0),
  parking: room('Concrete', 'Parking garage', [40, 70, 2.9], 2.6, 0.7, 0.8, 0.85, [[24, 0.35], [38, 0.25]]),
  tunnel: room('Concrete', 'Tunnel', [160, 9, 6], 3.4, 0.55, 0.8, 0.8),
  bridge: room('Concrete', 'Under the bridge', [60, 24, 9], 1.5, 0.5, 0.45, 0.8, [[14, 0.45]]),
  city: room('Outdoors', 'City street at night', [18, 160, 0], 1.5, 0.6, 0.42, 0.7, [[17, 0.35], [44, 0.3], [71, 0.18]]),
  pit: room('Outdoors', 'Race pit lane', [14, 120, 0], 0.9, 0.55, 0.3, 0.6, [[26, 0.35]]),
  track: room('Outdoors', 'Race track at dusk', [220, 160, 0], 0.9, 0.25, 0.12, 0.25),
  forest: room('Outdoors', 'Forest road', [50, 60, 0], 1.7, 0.2, 0.26, 0.2),
  canyon: room('Outdoors', 'Desert canyon', [90, 240, 0], 2.8, 0.4, 0.36, 0.4, [[47, 0.6], [88, 0.4], [140, 0.28]]),
  salt: room('Outdoors', 'Salt flats', [4000, 4000, 0], 0.12, 0.2, 0.05, 0.05),
  snow: room('Outdoors', 'Snowy mountain pass', [160, 200, 0], 0.5, 0.08, 0.1, 0.1, [[210, 0.12]]),
};
