# Engine Lab

Build an engine, tune it, hear it, and drive it in BeamNG.drive.

- **Physics, not samples.** Every cylinder is worked out 48,000 times a second: piston and crank, valves, the flame, knock. Every pipe is cut into
  slices of a centimetre or so, and the gas in each has its own pressure, speed and heat: waves, shocks, friction and hot spots come out by themselves. What leaves the tailpipe is the sound. A longer header, a flat crank or late timing change it because they
  change the engine.
- **Everything can be tuned:** four strokes or two (ports, reeds, power valve, expansion chamber), layout, bore, stroke, firing order, heads, cams, intake, turbo and superchargers, fuel, injection, timing, rev limit, pops,
  headers, H-pipe, X-pipe or Y-pipe with its position and size, silencers, tips, and a mixer for exhaust, intake, mechanical noise and boost.
- **Injection:** port, direct, both together, shower, throttle body and constant-flow mechanical; common rail, unit injectors and an inline pump on
  diesels. Each cools, mixes, ticks and runs out of fuel in its own way.
- **Turbos and superchargers from their own physics:** a compressor map with surge and choke, a turbine on the exhaust pulses, a shaft with inertia
  and bearing. Up to four turbos, compound stages, housing A/R, blades, a screamer pipe, blow-off, recirculating or flutter; Roots, twin-screw,
  centrifugal, or a turbo and a supercharger together. The whistle, the flutter and the whine come out of the same numbers.
  In the game the exhaust is heard from the tailpipes, and the intake and turbo from under the hood.
- **An idle that chops:** a big cam lopes by itself, and *Chop at idle* tunes any engine to do it. The loops for the game are made of an engine
  that really idles, so the chop is in there too.
- **Real engines by their data sheet:** bore and stroke to 0.01 mm, valve lift, the bank of cylinder 1, pushrods, batch-fire injection, US octane,
  piston clearance, and the longer way of one bank in a front-wheel-drive car. The GM 3.1 V6 (LH0), the Ford 5.2 Voodoo
  and the Chevrolet LS3 of the 2008 Corvette (standard and NPP exhaust) are ready-made and meet their factory figures. So do eleven
  diesels, from the VW 1.9 TDI to the semi engines of Caterpillar, Cummins, Detroit, Volvo and Scania, with an engine brake.
- **Where you stand is what you hear:** valves and intake at the front, a very loud exhaust behind the tailpipe, muffled from the other end.
- **A silencer only silences the exhaust.** Intake and engine stay as loud as they are.
- **Heat, pressure and weather:** pipes of mild, aluminised, 409 or 304 steel, Inconel, titanium or iron, as thick as you like, bare, coated or wrapped.
  The gas cools on its way out, which moves the tuning; walls ring and let sound out under the car; bends and narrow pipes push back. Air temperature,
  altitude, humidity, coolant, oil and cold starts count as well, and the page Cold start sets how it cranks, idles and stumbles in winter, in the app and in the game. Gauges show back pressure, coolant and the heat at the tip.
- **No two cylinders are alike:** *Cylinder differences* and unequal pipes give the uneven growl that recordings of real engines have.
- **Recordings of real engines:** a rev-up, loops with the speed in their names, or a BeamNG mod. The app finds the engine speed and blends them in.
- **An exhaust for this car:** the app measures the room beside the engine and under the floor, and works out the header, the pipes, the crossover and the
  silencer with its size, shape and place: like a factory one, sport or race. It says why it chose what it did, and every value can be changed.
- **Hood, trunk and doors** open and close. A closed hood muffles the engine.
- **Inside your car:** pick a car from your game, mods included. It stands around the engine, with the engine in its bay and the exhaust led under it the way
  the car's own runs, or out at both sides, one side, the middle, in front of the rear wheels or under the floor. Pipe length and sound follow. The app says
  how much room is left under the hood and above the road, and lifts the car so you see it from below. The car is read from your game and kept nowhere.
- **In 3D:** closed, cut open, x-ray or only the moving parts, in 15 places that one sees and hears, from a dyno cell to a canyon. How each answers follows from its size and what
  its walls are made of.
- **Starters:** nine recorded ones, picked by cylinder count or by hand, stretched to the engine at hand. They also crank it in the game.
- **Boost that is really made:** the turbine only gets what the exhaust gives it. If the turbo can't reach the pressure you set, the app says why, and
  one button finds one that does.
- **To the game:** pick cars, press Install in BeamNG, choose the engine in the parts selector. Power, boost, inertia, weight, rev limit and
  sound are the engine's own. *Update all* renews engines that an older version installed.

Keys: S starts and stops, Space revs, L launch control, arrows shift, Ctrl+Z and Ctrl+Y, H hides the panels, F11 full screen.

## Claude in the app

Claude works on the same open engine: it reads and changes values, runs the dyno, measures the sound, moves the camera and takes pictures. Its
changes are marked in teal and can be undone. In the app: Claude, then Connect Claude.

1. **Claude desktop app or Claude Code**, through MCP. The tools are in `src/app/tools.js`.
2. **A folder**, `Documents/Engine Lab/Claude`: edit `engine.json`, or put a call into `inbox/`. Its README.txt explains it.

Only programs on the same computer that can read the key in the user's own folder get in. Claude can make a mod ready, but only the person installs it.

## On a phone

`mobile/` is Engine Lab for Android 10 and newer: the same physics, sound, 3D and pages, laid out for a finger. It leaves out only what needs the
game: installing engines, and reading cars from it. *Car, Save this car for the phone* on the computer makes a file that the phone opens. Claude gets the engine as text
through the share menu, and its answer is pasted back. The app asks for no permissions and never goes online.

Speed: `src/ui/pack3d.js` joins what is drawn, `src/ui/ship3d.js` builds engines in a worker, `pace` in `mobile/src/shell.js` lowers the sharpness.
`mobile/src/shell.js` is what the window borrows from the phone (`window.phone`), `mobile/android` the Android side. `npm run phone:apk` needs only
an Android SDK and Java. Its version is in `mobile/version.json`; `code` has to rise with every build that people get. The key that signs it is not in this repository.

## Working on it

```
npm ci
npm start            # build and open
npm test             # physics, recordings, export, control
npm run test:app     # the whole app; needs playwright, and xvfb-run on Linux
npm run dist         # Windows installer, on Windows
npm run test:phone   # the phone's window in a browser; needs playwright
npm run phone:apk    # the Android app, in mobile/out
```

`src/core` has no browser parts: `spec.js` (all values), `sim.js` (the engine), `gas.js` (the gas in the pipes; its sums are in `src/gas/gas.c`, and
`node tools/gas.mjs` compiles them with clang into `gas.wasm.js`), `design.js` (the exhaust for a car), `render.js` (dyno and loops), `recording.js`, `beamng.js`, `rooms.js` (how
each place sounds; how it looks is in `src/ui/rooms.js`).
`electron/car.js` reads a car (`collada.js` its shapes, `jbeam.js` its parts, `route.js` the way of its exhaust), `src/ui/fit3d.js` puts the engine into it.
`src/audio` plays it, `src/ui` shows it, `src/app` is what the buttons and Claude share, `electron` is the Windows side.
