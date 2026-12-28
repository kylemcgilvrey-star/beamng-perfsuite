# Status, December 25, 2026

Measured on the target PC: RTX 5070, driver 621.47, 2560x1440, BeamNG 0.41, D3D12, Zip's DLSS 5 mod installed.

## The problems this version was built for

| Problem | Result |
| --- | --- |
| Frame gen made no frames | **Fixed.** The cause was BeamNG's HDR output. HDR on: 0 generated frames. HDR off: 6x works. The menu names the cause and has a button for it. |
| Frame Warp must lower latency | **Yes**, see the table below. |
| Edges smear with the mouse | The warp follows the game's own camera for every input device. Needs a look by eye. |
| Edges smear at 6x | Every generated picture moves by the same share towards the newest camera, with a limit on the uncovered edge. Needs a look by eye. |
| Key clashes | F3 menu, F4 Frame Warp. F6 was the first choice, but Zip's mod uses F6, Shift+F6 and Ctrl+F6. |
| Chrome flags the exe | Ready for signing, needs a certificate. See `SIGNING.md`. |

### Delay on screen

Time from the game's camera being somewhere to the screen showing it, while turning 60 degrees a second. Medians of about
60 to 120 screen captures each. The error of the differences is about 2 ms; the clock adds up to about 10 ms to all rows alike.

| | Frame Warp off | 50% (default) | 100% |
| --- | --- | --- | --- |
| 6x frame gen | 81 ms | 67 ms | 53 ms |
| Frame gen off (45 fps limit) | 77 ms | 62 ms | 56 ms |

It shortens looking around. Steering and the car's own movement aren't sooner on screen.

### Checked in the game

- F3 opens the menu in the main menu, on a map, and after going back to the main menu. F4 switches Frame Warp. Both with real key presses.
- 6x: 195 to 250 fps shown from 32 to 45 rendered.
- The HUD didn't move by a pixel in 160 captures while the picture was warped, with frame gen on and off.
- Turning the chase camera with the mouse at 6x: a soft strip of about 20 pixels at the leading edge, the car and HUD clean.
- Every DLSS 5 control changed 23 to 43 % of the picture live and went back exactly.
- Install over the older versions, update, uninstall and a fresh install, on the real game folder. Uninstall removed only the
  suite's own files and put ReShade.ini back byte for byte.

## Found on the way

- **BeamNG's floating tool windows** have their own picture chain, which used to stop the HUD separation. They are ignored now.

- **BeamNG screenshots stop frame gen.** Each one leaves a frame in the queue of Zip's mod; the sixth in a session stops frame
  generation. The menu shows this and has a button that starts it again. Zip's files are left alone.
- **Reflex and frame gen.** Zip's mod only runs Reflex while frame gen is on. Without it the suite times the frames itself.
- **Terrain detail** (`$pref::Terrain::lodScale`) no longer changes anything in 0.41, so there is no slider for it. Object detail,
  grass distance, grass density and draw distance were each seen to change the picture.
- **A rare GPU hang** when frame gen was switched from off to 6x with Frame Warp on: twice in about 40 switches. Not
  reproduced on purpose, cause not proven. Windows' log has the same driver resets from before this version (December 15, 17
  and 19). As a precaution Frame Warp now pauses for two seconds around every switch.

## Engine sounds, new in 1.10.0

- The hub's Sounds page computes loops for idle to redline, on and off the pedal, for the engine and the exhaust (`installer/Sound.cs`), packs them as `mods/hub_engine_sound.zip` (`installer/SoundMod.cs`) and installs that like any other mod.
- `installer/data/pfsSound.lua` runs in the car and swaps the sound through the functions the game's combustion engine has for that (`initEngineSound`, `initExhaustSound`, `setEngineSoundParameterList`). No car file is changed. If one of them is different in the installed BeamNG, the car keeps its own sound and the log has a line with `pfsSound`.
- Checked against the Lua of BeamNG 0.41.0.0 on the user's PC: the names and arguments of those functions, the names of the gains, that nothing plays above 0 dB, and that a list of loops has those off the pedal first.
- The first version played in the game on the user's PC, with an idle that never went away: a sound replaced under the same number seems to play on. Each sound now has a number of its own (`powertrain.getEngineSoundID`) and the replaced one is silenced. That, the smoother loops, the chop at idle and the lower bangs have only been measured and tested with a stand-in, not heard in the game.
- Idle, up to about 2,000 rpm, is made apart (`SoundMaker.Idle`), in three styles: Deep, Big cam and Open pipe. Its loops are 24 engine cycles long and share the same cycles, so neighbours fade into each other in step.
- The idle was fitted to measurements of real, openly licensed tailpipe recordings (1982 Z28, 1968 Galaxie, 1975 Firebird, two rally cars): nearly all energy at 50 to 250 Hz, 1 kHz 30 to 40 dB lower, neighbouring cycles 97 % alike in a smooth engine and their level within 3 to 6 %. The recordings are not in the mod or the repository.
- A car keeps its own sound unless its model was switched on in the F3 menu (`sound.cars`), or all petrol cars were (`sound.every`). Before December 25 every petrol car got the sound. Without saved settings the script leaves all cars alone, so a sound mod that outlives the hub's page does nothing.
- To check in the game: loudness next to the cars' own sounds (`engineGain` and `exhaustGain` in `sound.json`, in dB), muffling inside the car, and how the bangs sit in the mix.

## Engines, new in 1.10.0

- The hub's Engines page makes `mods/hub_engines.zip` from the installed game's own cars (`installer/Engines.cs`; `installer/JBeam.cs` reads their loosely written files). For every engine bay it copies the car's own petrol engine that is most like the new one, so nodes, mounts, looks and gearbox fit, and puts in its own torque, weight, limits and upgrade slots. Nothing of the game is in this repository or in the installer. After a game update the engines should be made again; the page says so.
- An engine names its sound (`mainEngine.pfsSound`) and how much it pops (`pfsPops`, from its ECU). `pfsSound.lua` plays that sound unless "Engines from the hub play their own" is off in F3.
- Checked with the Lua of BeamNG 0.41.0.0 outside the game: every engine, as it comes and with every intake on top of the race parts, was loaded in all 34 cars by the game's own part loader without a message the car doesn't give by itself, and the power was read from the game's own engine, turbo and supercharger code.
- Looks are the car's: a V10 in a car that never had one looks like its V8. The car's own exhaust stays, and costs some power.
- To check in the game: that it starts, idles, shifts and launches well with the automatic gearboxes, engine temperature under long full throttle, and how long a stock block holds with too much boost.

## Engine starts, new in 1.10.0

- `mod/lua/vehicle/extensions/auto/pfsCold.lua` runs in every combustion car a player sits in. It sets the starter's torque and speed, holds the engine off until a model of the start says it catches, and then raises the idle, thickens the oil and drops ignitions until it is warm. It works through fields and functions of the game's `combustionEngine`; no car file is changed. After an error in it, that engine gets the game's own start back, and the log has a line with `pfsCold`.
- The fuel system, size and cylinders come from the names of the car's parts, its starter sound and its engine data. An unknown engine is estimated from its friction.
- `mod/lua/ge/extensions/pfs/cold.lua` remembers how warm each car was left (`settings/perfsuite/cars.json`, 60 cars) and has the F3 tab's buttons.
- A mod with `art/sound/pfscold/starter.json` can bring recorded starters: loops at several speeds, with the hub engine they are for (`engine`, the name of its sound), `cylinders`, `inline` and `litres`. A hub engine gets the one with its name. Other petrol engines get the one with as many cylinders in the same layout that is closest in size, and the game's own starter sound if there is none, pitched by the cranking speed. There is no recording in this repository.
- Checked with the Lua of BeamNG 0.41.0.0 outside the game: 1,080 starts of five of the game's engines at 25, 0 and -25 degrees and 30, 60 and 144 frames a second. All started, and none stalled except the first tries that are meant to die. The times are chosen to be plausible, not measured on real cars.
- Has run in the game on the user's PC: a warm 3.0L six caught after 0.8 s, a 1.2L four that had stood for 12 hours at -19 degrees after 2.8 s, without an error in the log.
- To check in the game: the arcade gearbox's own starting, BeamMP, and whether races and missions really start with the engine on.

## Tires, new in 1.13.0, tested automatically only

- `mod/lua/ge/extensions/pfs/tiremodel.lua` turns rubber, sidewall, tread and air into the numbers of the game's `pressureWheels`. It guesses what the car's own tire is made of and changes the game's numbers only by the difference, so a tire nobody changed stays the game's own to the last digit.
- `mod/lua/ge/extensions/pfs/tires.lua` applies them in the game's hook `onJbeamLoadingPhase1`, just before the wheels are built. No car file is changed. What was picked is kept for each model in `settings/perfsuite/tires.json`. On multiplayer servers it does nothing.
- `mod/lua/vehicle/extensions/auto/pfsTires.lua` runs in the car: two layers of heat, pressure with temperature, wear, aquaplaning (NASA's formula), snow and ice. Grip, stiffness and pressure change at once; tread, sizes and how grip falls with load need *Fit the tires*, which loads the car again.
- Limits for steadiness: the sum of the springs and dampers on each node stays below what three quarters of the game's 868 tires have for their weight, or below the car's own tire if that has more. Checked with the game's own `pressureWheels.lua` and 12 of its tires in a small simulation outside the game: over 15 ready-made tires and 8 extreme ones the highest eigenvalue stays within 3% of the game's own stiffest tires.
- Grip, stiffness, best temperatures and wear next to the car's own tire are estimates. Measured sources exist for the effect of tread depth, rubber modulus against Shore hardness (Gent) and aquaplaning speed; wear, compound grip and heat are fitted to typical values.
- A tread pattern changes the numbers, not the look. The game has no per-block tread.
- To check in the game: that an untouched car feels the same, that *Fit the tires* keeps the car in place, *Drag* and *Rock crawling* standing still and at speed (shaking), a slick cold and after some laps, a wider tire's look, a reset with Ctrl+R, and traffic.

## Force feedback, new in 1.12.0, tested automatically only

- `mod/lua/ge/extensions/pfs/wheel.lua` changes the game's own settings on the wheel's steering axis through `core_input_bindings.saveBindingsToDisk`, the way the game's Options do. How the axis was before the first change is kept in `settings/perfsuite/wheel.json`.
- Saving makes the game send its settings to the car again, and the force then fades in over a few seconds. So strength, smoothing, lock, side acceleration and parking go straight to the car while driving, and are saved once it stands, another car is taken or the game ends. Everything else is saved when the slider is let go.
- "Smallest force" is a response curve of three points (`{0,0}, {x,0.001}, {1,1}`). A curve measured for the wheel is left alone.
- `mod/lua/vehicle/extensions/auto/pfsWheel.lua` scales the fields of the game's `hydros` module (`wheelPowerSteeringCoef`, `wheelFFBForceCoefLowSpeed`, `ffbSpeedFast`, `wheelFFBForceLimit`, `wheelFFBForceCompressionCoef`) and adds vibrations with `hydros.setExternalForce`. The game's smoothing would swallow most of a vibration (at 28 Hz about four fifths with smoothing 150), so they are raised by as much. At the standard settings it changes nothing. After an error the game's own values are back.
- Checked against the Lua and the options pages of BeamNG 0.41.0.0 on the user's PC: names, ranges and defaults. `pfsWheel.lua` was also run outside the game against the game's own `hydros.lua`, with a stand-in for the car. The user's wheel is a Logitech G920.
- With "Weaker while parked" off, the game keeps a strength of 100 below 5 km/h after a car is loaded, whatever the strength is. "Set the strength while parked" on the Feel page overrides that.
- To check in the game: which way bumps pull, how strong the vibrations feel, and the fading after a change.

## New in 1.9.1 to 1.11.1, tested automatically only

- 1.14.0, BeamRT 0.4.7: the user found ray tracing very noisy and fuzzy inside the cockpit. Reproduced in the self-test (part 17): the grain of a
  single frame on the dashboard went from 0.243 to 0.057. All 17 parts pass. Not seen in the game, and the cost on the RTX card isn't measured.
- 1.14.0, hub: cards for Engine Lab and the Baja Kart, and a link to Soundstage 3D. Reading the lists is tested automatically; the workflow installs
- 1.15.0, BeamRT 0.4.8: the user and a second player found interiors still bad and the newer version slower. Interiors keep the game's surface detail (self-test part 17: 96% of a cloth pattern, and the check fails without the change). Fewer rays, work spread over frames, and lighter Lua in both mods. **Tested automatically only; the speed on an RTX card isn't measured.** BeamRT's log now has a line per minute with frame rate, stutters and ray cost, to be read after the next drive.
- 1.15.0, hub: searching and opening My mods no longer decodes every icon again, long lists fill in while the window stays usable, and zips are read four at a time. It stands still behind the running game, and the updater downloads with background priority. Installing an app is now tested with a made-up installer, and each build installs the published karts and apps from GitHub for real. Engine Lab isn't published yet, so its card doesn't show until this is on main.
  Engine Lab like the hub does. The hub's own download can only be tried once the release `apps` exists.
- BeamRT 0.4.6 (1.11.1, and in every version from 1.13.1; 1.12.0 and 1.13.0 don't have it): the user called 1.11.0 almost perfect but saw random brightness changes and flickering while driving. One cause was reproduced (self-test part 16): every restart of the picture threw away the sky and the scenery. Late camera packets are handled as well. Whether these are what the user saw isn't known; `beamrt.log` now says when and why the picture restarts.
- 1.11.0 is 1.10.0 from the engine sound sessions (pull requests 1 to 3) plus the ray tracing work of 1.9.3 and BeamRT 0.4.5.
- BeamRT 0.4.5: the user saw "LOD effects" with ray tracing. Shadows and light faded in at 15 to 30 m and 80 to 160 m; measured in the self-test (part 15) and moved out. Not confirmed in the game, and the cost isn't known.
- BeamRT 0.4.4: the black rectangle on the ground around the car, reported from 1.9.2, was reproduced with an open-wheeled car (self-test part 14) and fixed. Which car the user drove isn't known.
- BeamRT 0.4.3: sun shadows no longer darken the game's own shadows in patches. The user saw flickering and unrealistic shadows in 1.9.0; one cause was reproduced in the self-test (part 13). Traced sun shadows are now contact and detail up to `sunShadowReach` (2 m), not whole shadows. Not confirmed in the game.
- Split screen, frame generation: made without a report from the game, for the likeliest causes. (1) When nobody announces frames to Streamline for 1.5 s, the add-on does it (`own_frame` in `split.cpp`), with Reflex on. (2) When the game's split screen script has other functions, the views are found by name (`splitscreen0`...) and placed by their `compositeRect`. (3) "Runs" is only said when Streamline shows generated pictures.
- Still possible causes: NVIDIA's part takes one view only, the views don't run DLSS, or their buffers can't be read. Each is named in the report.
- The report is kept in `settings/perfsuite/split_report.json` after 20 seconds in split screen, and the hub's Play page copies it.

## New in 1.9.0, tested automatically only

- The karts (below) are cards on this page now, no longer under New mods. The page's switch counts for them too.
- Hub, From the maker: every public GitHub project of the maker with the topic `beamng-mod`, or a name starting with `beamng-`, and its releases. See `docs/PUBLISHING.md`.
- There is no push service. The open hub asks github.com every minute which release is the newest, and GitHub's API (60 questions an hour for each connection) for the full list and the karts every 3 minutes, or less often with many mods. So a new release of a project shows within about a minute, a new project or kart within about 3 minutes or more, and with the hub closed at its next start.
- Installed ones update while the game is closed: by the hub while it's open, else by the updater that starts with the game. Both can be switched off.
- Not tried against real releases yet: the maker had no mod releases that qualify when this was written.

## New in 1.8.1, tested automatically only

- BeamRT 0.4.2: no flickering shadows on plants. The user saw it in 1.8.0; it was reproduced in the self-test. See `beamrt/CHANGELOG.md`.
- **Frame generation in split screen did not work in the game** in 1.8.0 (user's report, cause not known yet). F3, DLSS now names more causes and has a button that copies a report with what the add-on saw.

## New in 1.8.0, tested automatically only

- Split screen, upscaling: the game copies the upscaler to the players' views only when it builds them. The F3 mod keeps them in step with the main view (`mod/lua/ge/extensions/pfs/split.lua`), on every renderer.
- Split screen, frame generation: Streamline gets one viewport per player on the same back buffer, each with the depth and motion of its own DLSS call, its own camera and its place in the window (`native/framewarp/src/split.cpp`). The viewport of Zip's mod rests meanwhile and gets its options back afterwards. It feeds the frame generation that is loaded and adds none. Which DLSS call draws which player is found by comparing small pictures.
- Not known until it runs in the game: whether Zip's mod still announces frames to Streamline while the main view isn't drawn, how many views NVIDIA's part takes, whether the game lets each view run DLSS, and how the HUD looks in generated frames (no HUD-less picture is handed over in split screen). `ReShade.log` has a line for each, starting with "split screen".
- The names of the game's functions come from a copy of its split screen script from 0.40. 0.41 may differ.
- Frame Warp and BeamRT (0.4.1) rest in split screen: both follow one camera.
- Vulkan: upscaling in split screen follows as above. Frame generation doesn't exist there: Zip's mod and ReShade as installed here are DirectX only. NVIDIA's part supports Vulkan, but has to be there before the game creates its Vulkan device, which means changing how the game starts. Not attempted without a PC to try it on.

## Karts, new in 1.7.1

- One release, `karts`, holds the karts' zips; its text says which version is out. `installer/Karts.cs` reads them. Publishing needs no new version of the hub.
- To change a kart: `tools/publish_kart.py add <zip> <version> --notes <text>` and a pull request. Merging it publishes it (`karts.yml`), and every hub with that kart updates it.
- The release must stay a pre-release: the suite's own update and hubs up to 1.7.0 look for the newest normal release.
- An installed kart with a lower number in its `mod_info` is updated by the updater that starts with the game, or when the hub opens. Unpacked karts, and zips without a number, are left alone until the user presses Update.

## New in 1.7.0, tested automatically only

- The setup is a mods hub: play, my mods, new mods, settings, multiplayer, setup. It stays in the user folder and the Start menu.
- Mods are switched by changing `active` in the game's `mods/db.json`, which isn't documented. Every other byte stays, the result is checked before it's written, and a list that looks different isn't touched. A mod the game hasn't seen yet can't be switched off before its first start.
- `hub/catalog.json` on `main` lists GitHub projects everyone sees under New mods. It's empty so far.
- BeamNG's mod site has no feed we know of, so its new mods aren't listed. The hub opens the site and picks up what is downloaded.
- Not tried on a real PC: the hub with a real mods folder, the start of a BeamMP server, Steam's news feed.

## New in 1.6.0, tested automatically only

- Updates by itself: the add-on starts setup's copy in the user folder with the game, the new version installs after the game closes. 1.5.0 and older only find it when setup is opened.
- All RTX generations: workstation, TITAN and laptop cards are recognised, ray tracing picks its first preset by card, DLSS 4 instead of 4.5 is the default model on RTX 20 and 30. No card other than the RTX 5070 has been tried.
- BeamRT 0.4.0: see `beamrt/CHANGELOG.md`.

## New in 1.5.0, tested automatically only

- BeamMP: the setup starts the game through BeamMP's launcher and puts the two mods on the user's own server. Ray tracing and the F3 menu work on servers that hand them out and stay off on others. BeamRT 0.3.4.

## New in 1.4.3, tested automatically only

- BeamRT 0.3.3: no whitish film on tyres and black body parts. The user reported it with a picture of a rock crawler; the cause was reproduced in the self-test. See `beamrt/CHANGELOG.md`.

## New in 1.4.2, tested automatically only

- BeamRT's part of setup stopped on the user's PC, because Steam's library list names a drive F: that isn't there. Drives that are gone are now passed over. This was the cause of the report under 1.4.1.

## New in 1.4.1, tested automatically only

- Files, next to BeamRT in the setup: shows which copy of the game and which Ray Reconstruction file (`nvngx_dlssd.dll`) is used, lists the others on the PC, and takes one the user picks, also out of a zip. The picks stay for the next time. The user reported that the right file wasn't found; which file and why isn't known, their log wasn't seen.
- The search for that file covers more places and no longer gives up after 25 seconds without saying so.

## New in 1.4.0, tested automatically only

- One setup for everything: it now installs, updates, repairs and removes BeamRT (0.3.0) as well. A BeamRT that was installed on its own is updated and keeps its settings.
- The old ReShade ray tracing option is called the screen-space fallback, which is what it is.
- BeamRT 0.3.0: fewer rays, less grain, a time limit for the rays, and it recovers after errors. See `beamrt/CHANGELOG.md`.

## New in 1.3.0, tested automatically only

- `beamctl`, a command on the PC that controls the game for testing: maps, cars, driving, cameras, time of day, settings, fps, pictures and logs. A fixed list, single player only, through files in the user folder and never the network. It is installed as `beamctl\beamctl.cmd` in BeamNG's user folder; run it without arguments for the list. The game functions it calls have only been tried against stand-ins.

## New in 1.2.1, tested automatically only

- Ray tracing tab with every setting of BeamRT, and a switch between DLSS 5 and DLSS 4.5 on the DLSS tab (both need BeamRT 0.2.0).
- Frame Warp's advanced settings, under the button at the end of its tab.

## Not tested

- The Steam sign-in by QR code (needs the owner's phone).
- Zip's real download, about 350 MB. Version 1.0.0 would have refused it, because it now holds an unpacked mod. 1.1.0 is tested with
  a stand-in made after the file list on Nexus Mods.
- RTX 20, 30 and 40 cards, workstation cards, the choice of preset for them, a PC without Microsoft's C++ runtime, and Windows 10.
- A BeamMP server. How it treats mods was read from BeamMP's source (December 2026) and is covered by automatic tests with stand-ins only.
- Which DLSS 5 style is which was worked out by comparing pictures: 0 Default, 1 Natural, 2 Cinematic. NVIDIA's labels aren't in the files.
## To judge by eye

Free roam on West Coast USA, 6x, Frame Warp on, latency reduction 50%, chase camera.

1. **Mouse:** hold the right mouse button and swing the camera left and right for ten seconds. Look at the left and right 2 cm of
   the screen. Good: a thin soft strip on fast swings. Bad: long streaks, or the car leaving a trail.
2. **Controller:** the same with the right stick. It should look like the mouse.
3. **Feel:** keep swinging and press F4 a few times. With Frame Warp on, the view should stick closer to your hand.
4. **HUD:** watch the speedometer while swinging. It must not sway.

If the edges bother you, lower Latency reduction or raise Edge blur on the Frame Warp tab.

## Engine Lab 1.5.1, December 28, 2026

The owner drove 1.5.0 (the V10) in the game: cold engines should idle high until they are warm, the sound was still very processed, and there was static while
driving. Their mod and the game's log were read: all scripts ran.

- **Static:** with little throttle the intake makes next to no tone, only hiss, and the export turned it up like any other quiet part. Now the hiss is a quarter,
  such an intake is not turned up that far, and hiss between the engine's own tones is taken out of every loop (`src/core/loops.js`).
- **Processed sound:** the game plays two neighbouring speeds at once. In ours the tones between 250 and 800 Hz stood against each other, by up to 6 dB below
  what two strangers would give and at another frequency for each speed, which sounds like a flanger. Every loop now starts where it runs in step with
  its neighbour. The step that added distortion for more midrange is a plain equaliser now. The mix no longer follows every tremble of the game's load.
- **Fast idle:** every cold engine idles high, also on a mild day (half more at 20 °C, more in frost), races for a moment after the start, loses half of it in the
  first minutes and the rest until the coolant has 70 °C. A stumble no longer drops it. *Fast idle* on the page *Cold start* sets how much.

Tested automatically and by measuring the loops. **Not heard, and not run in the real game.** Whether the game starts two loops of one sound at the same moment is
not known; if it does not, running in step gains nothing.

## Engine Lab 1.5.0, December 28, 2026

Kyle: static on the gas on some engines, an exhaust of about 120 °F after minutes of driving, and a wish for cold starts that depend on the weather and can be tuned in the app.

- **Static.** It was the hiss of the gas leaving the tip: white noise that grew with the square of the gas speed, far too loud for engines with narrow pipes. It is now soft wind that grows with the cube, lower the wider and slower the jet. The noise of the valves and of the intake is halved and duller as well. Noise above 1500 Hz at full throttle and 60 % of the redline, against the whole sound: GM 3.1 V6 from -5 to -12 dB, turbo diesel -5 to -19, big block -6 to -19, straight six -7 to -16, Coyote -10 to -27. A test holds every engine below -10. The Voodoo is a little further from the recordings it was fitted to than in 1.4.0, because part of their hiss is gone (about 4 dB off on average over the bands instead of 2.8).
  Under the hiss was a faint click of the idle control in the intake, 187 times a second, up to 15 times as strong as the rest at that moment. It is gone too.
- **Temperatures.** The mods never told the game what share of the fuel becomes work, so the game took all of it, and no heat was left. Each engine now has that table from its own dyno run. The game's exhaust is one lump of steel, which hardly passes 350 °C, so a script brings it to the header temperature that the app measured. In a stand-in with the game's own equations a V8 on a fast road goes from 20 °C before to about 490 °C (910 °F), 680 °C (1250 °F) flat out, and the coolant stays at its thermostat. As long as nothing leaks, the engine brings the cooling it needs, so that a small car's radiator doesn't boil. The game also counts more fuel now.
- **Cold starts.** A new page, Cold start: how much longer it cranks, starter and battery, choke, fast idle, roughness and for how long, and the chance that it fires and dies once. "Start it cold" tries them at the air temperature that is set. The game uses the same numbers with its own weather and the warmth of the block, in `src/game/start.js`. It no longer needs the hub's engine starts, and takes its engines over from an older hub that still has them.
- **Older engine mods blocked the new script.** All mods had a script under one name, and the game loads only one of them. So the mix with four places and four loads from 1.4.0 never ran on Kyle's PC. The scripts now carry their version in their name and only look after the engines that came with them.
- Fixed on the way: the app cut the fuel of a cold engine at its own raised idle, so it hunted.

Measured and tested automatically, the scripts with a stand-in for the game (`tests/enginelab_tests.lua`, `tests/enginelab_start_tests.lua`). **Nothing of 1.5.0 has been heard or driven in the real game yet.** Engines have to be installed again.

## Engine Lab 1.4.0, December 28, 2026

The owner pointed to a sound mod of the GT350R as the sound the Voodoo should have, and asked for exhaust material and wall thickness, back pressure,
engine temperature and a better mix in the game.

- **Voodoo against recordings:** the mod's loops were measured at every engine speed: tone in eight bands, uneven orders and noise, on and off the throttle.
  The real engine is far less even than ours was. Cylinder spread, unequal pipes, gas hiss at the tip and the header sizes were then fitted. On average it was
  8 dB off before; now it is 1.5 dB off at the engine speeds it was fitted to and 2.4 dB at others in between. It is not the same sound. Nothing from the mod is in the app or here.
- **New physics:** wall material and thickness, wraps, heat loss along the pipes, wall noise as a sound of its own, bends, back pressure, coolant and oil
  temperature, cold starts, air temperature, altitude and humidity.
- **Idle:** engines with a big cam no longer surge to 2000 rpm over and over. Ten recordings of other engines were compared for depth and chop.
- **Game mix:** sounds at the tips, under the floor, at the intake and in the engine, with four loads instead of two at the tips and the intake. Lifting off
  drops the sound further, a stab at the pedal hits harder (*Punch in the game*). If the script fails, the game's two sounds play on.

Tested automatically, the script with a stand-in for the game. **Nobody has heard 1.4.0, and the new mix has not run in the real game.**

## Engine Lab 1.4.1, December 28, 2026

The owner missed cars under the BeamNG tab. The app only read the game's own cars, and only those with a petrol engine and an intake part of their own.

- Cars from mods are listed, zipped or unpacked. Those whose mod is switched off in the game come last and say so.
- The D-Series, Roamer, ETK 800, K-Series, Bastion, Pigeon and Wigeon share their engines. They stood there together as one entry called "common"; now each is a car of its own.
- Trucks and buses with diesel engines are listed. A new engine then runs on the diesel in their tank.
- Engines in one piece, as in most car mods, can be swapped. The intake with the turbo gets a slot of its own.
- Cars have the names they have in the game. *Look for new cars* reads the mods again.

The list was checked on the owner's computer against their own game and mods: 63 cars, 16 of them switched off. How the parts are made was tested with made-up cars. **No engine has been driven in a modded car or a truck yet.**

## Engine Lab 1.3.2, December 28, 2026

- **Ford 5.2 Voodoo (GT350R)** as a ready-made engine, from the owner's data sheet and Ford's spec sheet. 526 hp at 7500 and 429 lb-ft at 4750 rpm are met
  within 2 %. Cam timing, port flow, runners and header sizes are estimates. Its sound was not compared with a recording.
- **Crankshaft:** the up-down-up-down flat crank it has, next to the usual up-down-down-up one.

Tested automatically. The same engine, still with the usual flat crank, was built in the owner's running 1.3.1.

## Engine Lab 1.3.1, December 28, 2026

The owner sent two recordings from the app: a boxer that buzzes at idle and a flat-plane V8 that pulses while boost builds. Both were reproduced with
the same settings.

- **Buzz at idle:** direct injectors struck the metal within one step, a crack with all tones in it, about 40 times a second. Blows on metal now take
  as long as they do in reality and injectors are much quieter. The front of an exhaust pulse could also be up to ten times sharper than in recordings
  of idling engines; it now stays in their range (at most about as high as the exhaust is loud).
- **Pulsing boost:** a turbo that reached its top speed had its wastegate thrown fully open and shut about 20 times a second, which made the loudness
  swing by up to 35 dB. The gate now eases open and holds the wheel there. The limiter lets a light engine fall by 7 % at most before fuel is back.
- **Idle:** a chopping idle left out up to four fires in a row, which could stall a light engine. Now two at most.

Measured and tested automatically. **Nobody has heard 1.3.1 yet.** Engines already in the game keep their old sound until they are installed again.

## Engine Lab 1.3.0, December 28, 2026

The owner ran 1.2.0 and drove an engine from it: in the game it was weaker than in the app and buzzed, the boost was back to the factory's, and the
starting sounds were poor. The engine and the car were read from the owner's PC. What was behind it:

- **Boost:** the simulated turbine was far too weak. With 60 psi set, the engine made 12, and the game got those 12. The turbine is now a nozzle that
  can choke, and the same engine makes 33 psi with its stock silencer and 55 without. The app says when a turbo can't reach the boost that is set, and
  *Fit a turbo that reaches it* finds one (`src/core/fit.js`). A car also keeps old slider values under the slider's name, so the names now change
  with the engine.
- **Weak in the game:** the car's own silencer muffled the loops a second time, and the game never plays an engine above 0 dB, so *Engine Volume*
  could not make it louder. Each mod now brings a small script (`src/game/script.js`) that takes the car's muffling off engines from Engine Lab only.
  Loops are levelled about 3 dB higher and have the 250 to 1500 Hz they lacked.
- **Buzzing:** valve and injector ticks were turned up far too much in the engine-bay loops, and the speed on the idle loops was rounded, so two of
  them drifted against each other. Both fixed.
- **Starters:** nine recordings from Freesound (CC0 and CC BY 4.0, listed in `src/starters/credits.txt`) in place of the made-up whine.

All of this was measured and tested automatically, the script with a stand-in for the game (`tests/enginelab_tests.lua`). **Nobody has heard 1.3.0 yet,
and it was not tried in the real game.** Engines installed from 1.2.0 have to be installed again.

## Engine Lab 1.2.0, December 28, 2026

The owner ran 1.1.0 and put an engine into the game: the app froze, the sound popped and buzzed, all engines sounded alike and weak at idle, and in
the game they were weaker still. What was behind it:

- **Frozen app:** an error while the sound was starting stopped the picture for good. Fixed in 1.1.1. The test now also runs the app the way a
  person does: real clicks, camera drags, places, and every engine opened while it runs.
- **Popping:** leftover fuel went off in the exhaust all the time, about six times a second at idle. Now only after a cut or a lift-off.
- **Buzzing:** the throttle moved in steps 187 times a second, which put a buzzer at 187 Hz and its multiples into the intake. It glides now. Metal
  parts, intake runners and light knock rang at one pitch and are damped.
- **Alike and weak:** where the camera starts, engine-bay noise was as loud as the exhaust, and all of it was very quiet (idle at -37 dBFS, about -20
  now for a V8). Silencers took off too much of the high tones.
- **Weak in the game:** the loops were 10 to 20 dB below full scale and played at -4 and -7 dB. They are levelled now and play at 0 and -4 dB: 15 to
  20 dB more at idle. The idle loops come from an engine that is free to swing.
- **New:** `src/core/boost.js`, the turbos and superchargers described in the README; *Chop at idle*; three ready-made engines.

All of this was measured and tested automatically. **Nobody has heard 1.2.0 yet, and it was not tried in the real game.** To check there: how loud it
is next to the game's own cars (*Engine Volume* in the car's tuning menu goes 12 dB both ways), and the volume of the game's own turbo whistle.

## Engine Lab 1.1.0, December 28, 2026

The owner ran 1.0.0 and found that H-pipe and X-pipe changed nothing and that a silencer muffled everything. Both were true.

- **Crossover:** left and right exhaust were added up at the far microphone and in the game's loops, which cancelled exactly what a crossover
  changes. They are now added without cancelling. An X-pipe takes most of the uneven V8 burble away, an H-pipe a little. Position and size count.
  With one turbo on both banks there is nothing to cross over, so the setting is hidden.
- **Silencer:** the automatic volume followed the whole sound and turned everything up or down with the exhaust. It now follows the engine
  without its exhaust. Intake and mechanical noise are louder.
- **New:** six kinds of petrol injection, three of diesel, ten more places (15 in all), and the values the GM 3.1 needed.
- **Sound by position:** the owner found it changed too little. Nothing got louder within 1.6 m, the room answered the same everywhere, and the
  microphone "Behind the tailpipe" stood in front of it. Now each part gets louder all the way up to it, the exhaust is muffled from the front, and
  the room follows. Measured at the app's output at 3000 rpm: about 30 dB louder right behind the tailpipe than in front of the engine.
- The standard silencer let too little through at full throttle, and loudness follows the real one more closely (72 instead of 55 %).
- **GM 3.1 V6 (LH0)** from the owner's data sheet: 1-2-3-4-5-6, 138 hp at about 4200 to 4600 rpm and 190 lb-ft at about 3300. The factory says 140 hp
  at 4200 and 185 lb-ft at 3200. Cam timing, valve and port sizes, runners and the whole exhaust were not on the sheet: they are estimates, fitted
  to those two figures. **Not compared with a recording of a real one.**
- Firing orders that start in the right bank, such as 1-2-3-4-5-6 on a 60 degree V6, were refused. They run now.
- Only tested automatically, by measuring the sound and with pictures. **Nobody has heard 1.1.0 yet, and nothing of it was seen in the game.**

## Engine Lab 1.0.0, December 27, 2026

Only tested automatically, on Linux and on a Windows build machine. **Nobody has heard it yet, and nothing of it was seen in the game.**

- Tested: firing orders, power and torque of the ready-made engines, what tuning does to torque, heat, knock and the engine orders in the
  sound, starting, idling, limiter, 14 random builds, recordings to loops, the control door for Claude, the export into a made-up car, and the
  whole app from its window to the installed mod.
- The export copies the engine bay of the game's own cars like the hub's engines do. The made-up car stands in for them: the first real
  check is to install one engine into a car and drive it.
- Finding the engine speed in a recording: rev-ups are found within 4 %. Quick lift-offs of V8 and V12 engines are often wrong; the app lets one
  click on the line and type the real speed.
- Turbo engines use the game's own turbo, set up so that boost and torque meet the app's curve. How fast it spools in the game is a guess.
- Diesel engines burn the car's petrol in the game.
- The hub's sound menu leaves engines from Engine Lab alone. That part goes out with the hub's next release.
