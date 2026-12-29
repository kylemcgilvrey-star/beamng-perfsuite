// The air around the engine, and what engines and exhausts are made of.

// Pressure in pascals and temperature in kelvin outside. Every engine sets them before it takes a step, so all equations use the same air.
export let P0 = 101325, T0 = 293;
export const SIGMA = 5.67e-8;
export function breathe(p, t) { P0 = p; T0 = t; }

// The standard atmosphere, and the share of the air that is water and does not burn.
export function outside({ temp = 20, altitude = 0, humidity = 40 } = {}) {
  const p = 101325 * (1 - 2.25577e-5 * altitude) ** 5.2559, vapour = humidity / 100 * 611 * Math.exp(17.27 * temp / (temp + 237.3));
  return { p, t: temp + 273.15, dry: 1 - Math.min(0.12, vapour / p) };
}

// rho: kg/m³. E: stiffness when hot, Pa. c: heat it holds, J/kg/K. glow: how well it gives off heat as radiation. rough: roughness inside, mm.
// ring: how much of a vibration it swallows by itself.
export const METALS = {
  mild: { label: 'Mild steel', rho: 7850, E: 175e9, c: 540, glow: 0.8, rough: 0.05, ring: 0.012 },
  aluminised: { label: 'Aluminised steel', rho: 7800, E: 175e9, c: 540, glow: 0.35, rough: 0.045, ring: 0.014 },
  s409: { label: 'Stainless 409', rho: 7700, E: 175e9, c: 540, glow: 0.65, rough: 0.03, ring: 0.01 },
  s304: { label: 'Stainless 304', rho: 8000, E: 165e9, c: 550, glow: 0.45, rough: 0.015, ring: 0.007 },
  inconel: { label: 'Inconel 625', rho: 8440, E: 185e9, c: 500, glow: 0.4, rough: 0.012, ring: 0.006 },
  titanium: { label: 'Titanium', rho: 4510, E: 85e9, c: 600, glow: 0.45, rough: 0.015, ring: 0.004 },
  iron: { label: 'Cast iron', rho: 7200, E: 110e9, c: 560, glow: 0.85, rough: 0.26, ring: 0.05 },
};
// What is left of the heat a pipe loses to the outside.
export const WRAP = { none: 1, coat: 0.6, wrap: 0.3 };

// How a pipe or a silencer skin moves when the gas inside pulses. A thin wall of light metal moves more, and its lowest tone is where it stops being a
// circle and becomes an oval. hz: that tone. still: what the wall weighs, kg/m². q: how long it rings; hangers, gaskets and heat take most of it.
export function wall(metal, thick, dia) {
  const m = METALS[metal], t = thick / 1000, a = dia / 2;
  return { hz: 2.683 / (2 * Math.PI) * t / (a * a) * Math.sqrt(m.E / (12 * m.rho * 0.91)), mass: m.rho * t, q: 1 / (0.09 + 2 * m.ring) };
}
