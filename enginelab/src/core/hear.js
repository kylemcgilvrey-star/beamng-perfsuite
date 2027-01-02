// What reaches the ears from each part of the engine, by where one stands. Metres; the engine's front is towards +z, the exhaust leaves towards -z.
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

// places: { exhaustL, exhaustR, intake, mech, boost, pipe } as [x, y, z]. Gives per part: gain (1 at 1.6 m), cut (Hz above which it is muffled) and send:
// how loud the part is one metre away from it, for the room to answer to. That doesn't depend on where one stands: up close one hears the engine, far off the room.
// shut: 1 with the hood of a car closed over the engine, 0 with it open or without a car.
export function hear(places, ear, shut = 0) {
  const out = {};
  for (const [name, at] of Object.entries(places)) {
    const v = ear.map((x, i) => x - at[i]), far = Math.hypot(...v);
    const loudPart = name.startsWith('exhaust'), much = loudPart ? 1.9 : name === 'pipe' ? 1.5 : name === 'mech' ? 1.8 : 3, body = name === 'mech' ? 0.3 : name === 'pipe' ? 0.8 : 0; // the whole block or pipe makes that noise, so one is near it sooner
    let gain = (1.6 / Math.hypot(Math.max(0, far - body), 0.3)) ** (loudPart ? 0.85 : 1.15), cut = 20000;
    if (loudPart) {
      // The high tones leave a pipe straight ahead. From the front the car is in between as well. Stacks on the engine itself have no such shadow.
      const pipe = clamp(-at[2] - 0.8, 0, 1), away = pipe * (1 + v[2] / Math.max(far, 0.01)) / 2; // 0 right behind the tip, 1 in front of the car
      gain *= much * (1 - 0.25 * away); cut *= 0.11 ** (away ** 1.3);
    } else if (name === 'pipe') {
      // Under the floor along the whole car. The body above it takes the edge off when one looks down on it.
      gain *= much; cut *= 0.35 ** clamp((ear[1] - at[1]) / 3, 0, 1);
    } else {
      // Intake, valve gear and turbo are heard from the front and from above; behind it, the engine and the bulkhead are in the way.
      const back = clamp(-(ear[2] - at[2]) / 2.5, 0, 1); gain *= much * (1 - 0.55 * back); cut *= 0.2 ** back;
      gain *= 1 - 0.6 * shut; cut *= 0.12 ** shut; // sheet metal and its lining: 8 dB, and most of the high tones
    }
    out[name] = { gain, cut: Math.max(900, cut), send: much * 1.6 * (loudPart || name === 'pipe' ? 1 : 1 - 0.6 * shut) };
  }
  return out;
}

// The volume of the whole, by where one stands and nothing else, as with a knob that is set once for a spot. Right at the tips it is still louder than anywhere
// else, but not by the 20 dB it would really be: no loudspeaker has those. now: what hear() gave.
export function knob(now) { const loud = Math.max(now.exhaustL.gain, now.exhaustR.gain, now.intake.gain * 0.6, now.mech.gain * 0.5); return loud > 1.2 ? (1.2 / loud) ** 0.72 : 1; }
