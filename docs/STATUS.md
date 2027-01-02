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

## Updates when the hub opens, new in 1.21.0, tested automatically only

- The owner asked for it. The hub already looked for a newer release when it opened, but only showed a button. Now it downloads it, checks it, replaces itself, installs the parts like the updater does (`Install(true)`: no settings, no questions from Windows) and opens again. `MainWindow.UpdateAtStart`.
- Not while the game runs or was just started, while the updater that starts with the game is at work, without write access to the game folder, or with *Automatic updates* off. Then the button is there as before. It tries once each time the hub opens.
- When GitHub's API refuses because of its hourly limit, the newest release is read from the address of its page instead.
- `tools/test_installer.ps1` opens the real window in a made-up game folder with a made-up release: switched off, with a wrong checksum, and the whole way.
- Not seen on a player's PC yet. 1.18.0 and older still get 1.21.0 the old way: after the game, or with the button.

## Cars on From the maker, tested automatically only

- `tools/publish_kart.py` takes mods whose zip is not named after the folder in `vehicles/`. Hubs that are already installed show and update them; no new version of the hub is needed.
- Tried outside the repository with the owner's Cobra 427, Desmosedici GP25 and GT350R: the packed zips hold the same files as the originals, plus the version. The owner released the Cobra and the Desmosedici, both 1.0. The GT350R isn't in the repository: whether its model may be passed on is open.
- Not seen in the hub or the game yet.

## Engine Lab in place of sounds and engine starts, new in 1.16.0, tested automatically only

- The owner asked for it. Gone: the hub's Sounds page, `mods/hub_engine_sound.zip` with `pfsSound.lua`, *Sound* and *Engine start* in F3, `pfsCold.lua`. They are in the history up to 1.15.0.
- The hub's *Engine Lab* page installs, updates and opens the app (`installer/MainWindow.Apps.cs`). What it offers is in the release `apps`, which the *Engine Lab* workflow updates from `main`. When GitHub can't be reached, an Engine Lab that is already installed still opens from there.
- Every install and update moves the old sound mod and `settings/perfsuite/cars.json` to `PerfSuiteBackup`. A mod of that name without the hub's sounds in it stays. Sounds that a user saved as a mod of their own stay too, but do nothing without the F3 page.
- Only engines from Engine Lab have a sound of their own now, and their mods bring cold starts from Engine Lab 1.5.0 on. All other cars have the game's own sound and starter. The map's temperature can no longer be changed in F3.
- To check in the game: that a car without an Engine Lab engine starts and sounds as the game made it after the update.

## Engines, new in 1.10.0

- The hub's Engines page makes `mods/hub_engines.zip` from the installed game's own cars (`installer/Engines.cs`; `installer/JBeam.cs` reads their loosely written files). For every engine bay it copies the car's own petrol engine that is most like the new one, so nodes, mounts, looks and gearbox fit, and puts in its own torque, weight, limits and upgrade slots. Nothing of the game is in this repository or in the installer. After a game update the engines should be made again; the page says so.
- Since 1.16.0 they sound like the car's own engine. Those made before name a sound (`mainEngine.pfsSound`) that nothing reads any more.
- Checked with the Lua of BeamNG 0.41.0.0 outside the game: every engine, as it comes and with every intake on top of the race parts, was loaded in all 34 cars by the game's own part loader without a message the car doesn't give by itself, and the power was read from the game's own engine, turbo and supercharger code.
- Looks are the car's: a V10 in a car that never had one looks like its V8. The car's own exhaust stays, and costs some power.
- To check in the game: that it starts, idles, shifts and launches well with the automatic gearboxes, engine temperature under long full throttle, and how long a stock block holds with too much boost.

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

## New in 1.23.0, tested automatically only

- 1.23.0, BeamRT 0.8.0: the user's video of 1.22.1 on an RTX 2080 Ti shows ray tracing **running in the real game** there, which confirms that fix, but at 26 rendered frames a second with a constant 38 ms, and with smeared leaves, road texture wiped off in patches in the shade, and a dark patch beside a bike's rear wheel. New: a built-in clean-up instead of Ray Reconstruction on RTX 20 and 30. Self-test parts 21 and 22, in software: behind a moving car the grain on paint falls from 0.054 to 0.013 and on road and walls from 0.015 to 0.003, brightness within 0.1% of a long average; on the jungle road from 0.0052 to 0.0005. **Not seen in the game, and the time it takes on a real card is not measured.** Whether the dark patch beside the bike came from the stand-in floor is a guess. Without ray tracing the same PC showed 73 frames a second at 99% GPU use on Jungle Rock Island; why is open. The *Measure* button in F3, Stats and the graphics card readout are there to find out.

## New in 1.22.1, tested automatically only

- Found in the logs of a PC with an RTX 2080 Ti, the first report from a card other than the RTX 5070: `NGX could not be hooked: MH_ERROR_UNSUPPORTED_FUNCTION`, and F3 stayed on "Starting". On the same PC Frame Warp found both NGX functions behind `WINMM.dll` (Zip's download for RTX 20 to 40) and hooked behind it. BeamRT now does the same. DLSS, frame generation and Frame Warp did run there.
- Frame Warp failed in the same way at `slDLSSGSetOptions` (frame generation in split screen) and follows the jump there, too.
- `hooktest` puts such a jump in front of NGX before BeamRT hooks it. The real `winmm.dll` isn't part of the test.
- The game ended with 0xC0000409 after quitting in three sessions. Read from the code, not reproduced: destroying a thread object that is still joinable ends a process that way, and BeamRT and Frame Warp both left one when the game quit without closing its device.
- Not explained: one crash in the game's own code while a map was being closed (`deleteAllObjects`).

## New in 1.22.0, tested automatically only

- Found by reading the code after a report that the game runs at almost half its speed with every extra off. That PC wasn't measured, so how much of it these were isn't known.
- `BNGFrameWarp` and `BeamRT` listened to every draw, pipeline bind and barrier all the time. Now only while they need it (`native/common/live_event.hpp`). ReShade skips an event nobody listens to. ReShade's own "Generic Depth" add-on (also per draw) is switched off in `ReShade.ini` unless effects are installed.
- Frame Warp without `nvngx_latewarp.dll` copied every picture and started NGX again every 3 s. It rests after three refusals.
- The F3 mod sends no camera and BeamRT's mod no scene while those are off. GPU use, memory and latency are only asked for while the overlay or the menu is open.
- Reflex *Automatic*: only while Frame Warp runs. A saved *On* becomes *Automatic* once, because it was the default and can't be told from a choice.
- The hub's *Add-ons* switch renames `dxgi.dll` to `dxgi.dll.off`. Updates keep it that way. The F3 mod still loads.
- `tools/test_speed.ps1` runs in every build: a made-up game (`native/cost`) records 6,000 draws a frame through the real ReShade, and the suite with everything off may not cost more than ReShade alone. It times the recording on the processor only: not the graphics card, and not the game.
- Measured, ns per draw: game alone 297, ReShade alone 325, 1.22.0 with everything off 320, with Frame Warp and ray tracing on 397; 1.21.0 off 466, 1.9.0 off 471. So this cost was there in 1.9.0, too, and doesn't explain by itself why a later version felt slower.

## New in 1.21.0, tested automatically only

- Ray tracing and Frame Warp go off in split screen by themselves and come back a second after it ends. No setting is changed for it, so a crash can't leave them off. Frame Warp gets it twice: from the F3 mod's request and from the add-on seeing the views.
- Frame generation in split screen has a second way (`Whole` in `split.cpp`): the depth and motion of all views are put together like the window, for one viewport. It is used when Streamline takes fewer views than there are, refuses them, calls their camera values invalid, or shows no generated picture for 5 s. The way that worked is kept until the game closes. No camera fits the whole window, so the motion vectors alone say what moves; edges between the views may look less clean than with one viewport each.
- Views are also recognized when Windows scales the window, and taken in the order they are drawn when their pictures can't be compared for 8 s.
- Not known: whether any of this runs in the real game, and what DLSS 5 does in split screen. The report now counts NVIDIA's other passes a second and names the way in use.

## The crash of self-test part 15 on GitHub, found and avoided

- `0xc0000005 in d3d10warp.dll + 0x302fb8`, now and then, is a bug in Microsoft's software renderer (WARP 1.0.23), not a broken Direct3D 12 rule in BeamRT. By the symbols in its package, the place is `CopyElement<DXR::InstanceMetaData>`, part of building the top-level structure. WARP skips instances without a structure when it fills its list in the scratch memory (`Task_LoadInstancesArray`), but reads their places all the same (`Task_RearrangeInstances`) and writes to an address made from what it finds there. The DXR specification calls such instances "legal but inactive" and the contents of scratch memory before a build "irrelevant".
- BeamRT passed one empty entry for every car that isn't there. It stayed unnoticed because new memory is nearly always zero. Part 15 makes 13 renderers one after another, and in both crashes caught in the trial the new scratch memory held old data.
- Measured on GitHub's Windows runners, part 15: scratch filled with FF, 5 of 5 crash at that address; filled with zeros, 0 of 2; left alone, 2 of 40. Without the empty entries: 0 of 4 filled with FF, 0 of 30 left alone, with the same numbers in the checks.
- So `Renderer::build` now lists only what is there. The tests check the same as before. The earlier lost device with shared scratch memory was the same bug: parts 13, 15 and 17 lose the device with the empty entries and pass without them.
- The final code, merged with BeamRT 0.7.0: part 15 passed 24 of 24 times, and the whole self-test in both builds.
- The debug layer names no broken rule in parts 13, 15, 17 and 18, only a warning about two barriers for one texture in one call, which is allowed. GPU validation reports four to six of BeamRT's textures in part 15 (message 1358, "layout COMMON"), and none in parts 13 and 18. BeamRT creates them for writing and writes to them first, and which ones are named differs between runs of the same code, so this looks like the validation's own bookkeeping. That isn't proven.
- Tested automatically only. For an RTX card nothing should change; it was not seen in the game.

## New in 1.9.1 to 1.11.1, tested automatically only

- 1.14.0, BeamRT 0.4.7: the user found ray tracing very noisy and fuzzy inside the cockpit. Reproduced in the self-test (part 17): the grain of a
  single frame on the dashboard went from 0.243 to 0.057. All 17 parts pass. Not seen in the game, and the cost on the RTX card isn't measured.
- 1.14.0, hub: cards for Engine Lab and the Baja Kart, and a link to Soundstage 3D. Reading the lists is tested automatically; the workflow installs
- 1.20.0, BeamRT 0.7.0: the user saw 1.18.0 in the game (a bike on a jungle road, 44 fps rendered, 10.0 of 11.9 GB video memory) and still found noise, instability and odd shadows under vehicles. The screenshot showed smeared leaves and a wide dark strip behind the bike; a new self-test scene (part 20) reproduced a false sun shadow, flickering leaves and white dots, and they are gone there. **Tested automatically only.** To check in the game: leaves in the wind, shadows under cars and bikes in shade and in full sun, and whether road and leaves look alike where Ray Reconstruction takes over.
- 1.18.0, BeamRT 0.6.0: the user saw 1.17.0 in the game and found ray tracing very noisy, above all far away and on foliage. Reproduced in a new self-test scene with trees and hills (part 19); noise there went from 0.17 to 0.005 on leaves and from 0.04 to 0.005 far away. **Tested automatically only.** To check in the game: trees and grass in the wind, far hills while driving, the edge between leaves and the wall or road behind them, contact shadows in grass (left out now), and the speed against 1.17.0.
- 1.17.0, BeamRT 0.5.0: the user confirmed in the game that 1.15.0 runs better, but still saw fuzz and static, and wanted less video memory and more speed. Light is gathered over time and from neighbours instead of traced on a checkerboard; memory for ray tracing went from 747 to 460 MB at 2560x1440 in the software renderer. A first version left the road dark behind a moving car, found and fixed with self-test part 18. **Tested automatically only.** To check in the game: grain and speed against 1.15.0 (the log has a line per minute), light lagging behind when driving into a tunnel or switching on lamps, and the video memory line in the log.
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

## Engine Lab 1.15.0, tested automatically only

The user, on diesels: "your first one, the 3-liter, sounds really bad. Go search up and use a ton of diesel engines, including semi-trucks, and make the
engine lab reproduce them perfectly." Nobody has listened to this version yet, in the app or in the game.

- **Cause:** 20 recordings of idling diesels (pickups, cars, buses, semis; Freesound, only measured, none of them ships except the starter) have their
  strongest tones around 1100 Hz: 5 to 10 dB below the whole sound, 9 to 16 dB at 2 kHz. The old 3.0 had 25 dB at both. It had no knock, only a low hum and
  a whistle.
- **Combustion:** fuel now waits for its ignition delay (Watson's formula, from the pressure and heat in the cylinder). What has gone in by then burns at
  once. So cold engines, old pumps and engines without pilot shots knock harder by themselves. 1100 Hz is now 5 to 10 dB below the whole sound, 2 kHz 9 to 17 dB.
- **Torque and power limits** in the injection, as real pumps and computers have, and a governor at the top speed in place of a limiter.
- **Engine brake** ("Jake brake"): the exhaust valves open at the top of the stroke. The simulated 3406E brakes with 379 hp at 1800 rpm. In BeamNG the
  game's own compression brake does the work, with the measured torque: by the lever in trucks that have one, by itself in other cars. Its sound is a third
  set of loops. Tested with a stand-in for the game's engine, not in the game.
- **Eleven engines**, within 5% of the makers' power and 7% of their torque (test/diesel.test.mjs): Cummins 5.9 12-valve and 6.7 High Output, Power Stroke
  7.3, Duramax LBZ, VW 1.9 TDI PD130, Mercedes OM606, Caterpillar 3406E, Cummins ISX15, Detroit Series 60 14.0, Volvo D13K, Scania V8 730 hp. Bore, stroke,
  compression, firing order, valves and injection are from dieselhub.com, mymotorlist.com, dieselpro.com, Volvo's fact sheets and Wikipedia. Valve sizes,
  cam timing, turbo sizes, pipes and boost are estimates.
- **Starter:** a recorded Scania (CC0) for diesels above 5 litres.
- No real recording of an engine brake, a 3406E or an OM606 alone was found, so those are judged by physics and by engines like them.

The user, on 1.14.0: "there is some sort of adaptive volume or something where the engine gets louder when idling and quieter after a pop, please get rid of all of
that. Also the turbos still sound really weak and wrong, go find a bunch of real turbo whistle and get Engine Lab to sound real, especially once it's in the game,
also the engines sound choppy and they kinda cut out once I'm revving them out, inside BeamNG." Causes were found in the user's own last install (the straight six
with 60 psi) and with the game's own engine code; the result was only measured, nobody has heard it yet.

- **No automatic volume:** the app had two. One followed the loudness of the engine: after a rev the idle crept up 9 dB over five seconds, and full throttle was
  turned down by 10. The other turned everything down after a pop and brought it back over two seconds. Both are gone. An engine has one volume, worked out when
  it is loaded (`Loudness` in `core/dsp.js`). Low revs are played up to about 10 dB louder than they really are against full throttle, always by the same amount at the same
  speed; "Loudness range" at 100 takes that out too. Peaks over full scale are rounded off one by one. Near the tail pipe the whole is turned down by where
  the camera is, and by nothing else (`knob` in `core/hear.js`). An imported recording keeps its own ups and downs.
- **Cutting out at the rev limit in the game:** the game's limiter took the fuel away for 70 ms, the free engine shot 500 rpm over and fell for up to half a second,
  and during all of that the game played the off-throttle recording, 13 dB quieter. In the game's own code the load was near 0 for nearly the whole time at the limit. Now the
  engine bounces off the limit 12 times a second within about 100 rpm, and the sound stays at full load with short dips (`limiter` in `game/start.js`).
- **Choppy:** (1) recordings of a turbo engine at low revs were made while boost was still building: up to 9 dB louder at the end than at the beginning, so they pulsed
  each time they came round. They are made once the wheel has arrived now. (2) The tearing of the exhaust note wandered by 1 to 1.9 dB over tenths of a second on a held engine;
  recordings of real ones have 0.4 to 1.1. Now 0.4 to 1.2.
- **Turbo:** measured again on the Supra (496171), and newly on a 1,598 hp big block on the dyno (144322), a Leopard 2 tank (161890), a locomotive (784910) and the
  spool and blow-off of 659544. Our whistle was one clean note at 10 to 15 kHz, which hardly anybody hears. On the Supra at full boost the octave around the note has -5 dB of the whole, and
  1.4 to 2.8 kHz -9 dB: rushing air, which after a lift is half of all there is. The app had nothing there. Now the straight six gives -7.5 and -11 dB. The wheel also runs
  down for seconds after a lift, in the game too, where it stopped at once.
- **Old against new**, the user's engine driven by the game's own code, mixed from the recordings as we assume the game does: at the limit -26.0 dB before, -14.7 now; on a full pull the worst dip
  within a few tenths of a second 4 dB before, 2.5 now.
- A hard setting (60 psi in two stages) could make the exhaust calculation fail for a moment; fixed.

## Engine Lab 1.14.0, tested automatically only

The user wants turbos and superchargers as in real recordings, and every sound in the game to come from where it does on a real car. Nobody has heard it in
the real game yet, and the sounds were compared by measurement, not by ear.

- **Measured on recordings from Freesound** (none of them is in the app): a Supra on a dyno (496171), a WRX (273334), an Audi (181165), a Volvo (95838), an
  F350 diesel (443319 to 443322), a Ram (610771), a Saab (325104), blow-off valves (659544), a Vortech on a GT86 (191194), a Ford GT (19338), two blown big
  V8s (144456, 750729) and some more. Under boost a turbo is one clear note, the blades passing. After a lift it runs down for seconds with the octave on
  top. Flutter is noise around that note, chopped 13 to 55 times a second. A blow-off is broad, full for a quarter of a second, and gone after another 0.6.
- **Before**, the app gave each turbo strong side tones and a hum at shaft speed, the boost and the whistle swung about 4 times a second while building, and
  after a lift there was next to nothing. All of that is changed in `core/boost.js`. A supercharger's whine now carries the engine's gulps of air, gets
  sharper with boost, and has its timing gears on top.
- **The wastegate holds still:** the speed of the wheel swings by 0.2% at full boost on the rally engine (3% before). Two stages at 30 and 35 psi ran away or swung against
  each other; they have a bypass flap around the small one now, as real ones do.
- **Blow-off and flutter in the game** are this engine's own, recorded in the simulator, in place of the game's stock sounds. The game starts a sound like
  this again when it is over, so a minute of silence follows it.
- **Where sounds come from:** the script in the mod asks the game 20 times a second where the camera is. In front of the car and over its hood the exhaust
  is up to 7 dB quieter and duller, the engine with its intake 5 dB louder and the turbo 6. Behind the car everything is as before. This comes on top of the
  game's own distance. A car that names no exhaust end got its exhaust sound from the engine; now it comes from the back of the car, low down.
- **Ringing at idle:** the user heard "a really bad ringing when idling and stuff" on 1.13.0 and sent a recording of the LS3 NPP. One bare note of 2,340 Hz stood
  far above the engine. Pipe joints were computed with the pressure of the step before, which gives fast waves a little more back than they bring, and joints
  close together (the X-pipe, the exhaust flap) rang by themselves as soon as little gas flowed. Fixed in `gas.c` for all joints; no engine gained or lost power by it. `test/ring.test.mjs` lets every
  four-stroke idle and listens for such a note; it finds it in 1.13.0. The phone app 1.2.0 still has the fault.
- Not known: how strongly the game itself fades a sound with distance. If front and back differ too much or too little, those three numbers in
  `game/script.js` (`stand`) are the place. Engines must be installed again to get all of this.

## Engine Lab 1.13.0, tested automatically only

- The owner: "also add the ls3 in as an option in the app". Two new ready-made engines, **Chevrolet LS3 6.2 (2008 Corvette)** and **the same with the NPP exhaust**, from the owner's data sheet. Simulated: 429 hp and 422 lb-ft with the standard exhaust (factory 430 and 424), 433 hp and 425 lb-ft with NPP (factory 436 and 428).
- NPP is a chambered silencer with *Exhaust flap* wide open, which works since 1.11.1. Shut, it is the standard exhaust; open, it is about 6 to 12 dB louder to the ear at full throttle and hardly more in the bass.
- Estimates, as the sheet doesn't say: port flow, runners, plenum, friction, manifold and silencer sizes. The 3D model is the general pushrod V8, without the LS3's own intake and covers.
- On pushrod engines with a cast manifold and a coil for each cylinder, the plug wires went through the manifold. They now leave below the ports and pass over it.

## Engine Lab 1.12.1, tested automatically only

- The owner: "when i make a custom engine and put it in my ducati it has almost no hp". The Ducati's script holds the engine's torque (`maxTorqueLimit`) at what the rear tyre can take, worked out for its own V4 with next to no friction and flywheel. In first gear that is about 75 Nm, and the supercharged 8.2 V8 lost more than that in itself. Its clutch also works by engine speeds that a V8 never reaches.
- Cars whose own scripts set `maxTorqueLimit` (so far the Ducati GP25 and the Yamaha YZ250) now get the engine through a primary gear, so that its red line meets that of the old engine (`throughGear` in `beamng.js`). The power is the same. The gauge shows the speed of the crankshaft. The sounds are the same recordings, filed under the geared speeds.
- `held` in `start.js` adds to their limit what the new engine needs for its friction and for turning itself faster, compared with the old one. Traction control and anti-wheelie work as before, so the tyre still sets how much power can be used at low speed.
- Calculated ride with the Ducati's limits and gears, 260 kg: the installed V8 brought 20 hp to the wheel, now 770 hp, 0 to 300 km/h in 9.9 s (its own V4: 317 hp, 10.1 s). Nobody has ridden it in the game yet.
- The engine idles higher there than in the app (about 1,800 rpm for the drag V8), because the bike's script opens the throttle below its old idle speed.
- All other cars get the same files as before. Installed engines have to be installed again.

## Engine Lab 1.12.0, tested automatically only

The owner on 1.11.0, in the app and in the game: "the engines still don't have the throaty sound and pops, and there just weak and not dynamic. And they're also sounding compressed." Compared with about 30 recordings of real V8s and race engines by numbers. Nobody here has heard the result, neither in the app nor in the game.

- The volume limiter let go between two beats and flattened each blip by 11 to 14 dB. `Desk` in `dsp.js` turns the whole take down instead and brings it back over seconds. Peaks now stand 9 to 15 dB above the mean (recordings: 10 to 12), before 5 to 9.
- The air intake honked on one note at full throttle, up to 25 dB louder than the exhaust for somebody near the engine (V12 at 2200 rpm, straight six at 4500). The air box now soaks up part of what swings (`SOAK` in `sim.js`), not the stream, so power is the same. Single throttles have no box and stay as they were.
- Idle was as loud as full throttle on the cammed V8, the big block and the V-twin. It is 3 to 20 dB below now, and full throttle always leads.
- Throat (`sound.throat`, 0 to 100 %, new slider): the growl tears with each pulse, and a bare resonating note turns raspy. At 0 it is off.
- Pops: fuel gathers and goes off as single bangs, five to ten a second in bursts. Pops in the game are louder too.
- Game loops: peaks up to 12.5 dB above the mean, off the throttle at most 14 dB below the loudest. "Punch in the game" had stopped doing anything and sets the difference between on and off again.
- Older bug: a slice of pipe that ran nearly empty got an absurd speed, and the sound of extreme builds (20 mm headers, 25 psi and more) broke off for good. `gas.c` limits it at 2200 m/s.
- Known: an engine with more than 160 pipes (only with extreme settings) can't be built and throws an error.
- Mods installed in the game keep the old sound until the engine is installed again. Contains 1.11.1.

## Engine Lab 1.11.1, tested automatically only

- An open exhaust flap (`exhaust.flap`) with a chambered, stock or turbo silencer made the pipes howl by themselves, about 25 times too loud near 400 to 600 Hz. Found while building an LS3 for the phone app. The silencer and the way around it form a ring, and the joints gave gas that sped up its push for free, so the ring fed itself.
- Now the silencer ends in a tube of its own, and in the two joints of the ring (`strict` in `sim.js`) gas pays for its speed. All other joints work as before, so engines without an open flap sound the same. Those with one (Voodoo) can sound slightly different; full power of the Rally boxer with the flap open went from 364 to 362 hp.
- `test/flap.test.mjs` compares four silencers at three openings and three speeds, on three engines, with the same exhaust without a silencer.
- Mods installed in the game keep the old sound until the engine is installed again.

## Engine Lab 1.11.0, tested automatically only

- The owner asked for better graphics, "alot more detailed and accurate" engine models, "and make sure that parts of the engine don't go through other parts".
- The 3D engine is written anew, from the same numbers that make the sound: hollow crankcase with bulkheads, bearings and caps, cylinder liners, heads with ports, hollow covers, valves with springs and buckets or rockers and pushrods, timing chains, belt drive, starter, clutch, throttle, airbox, fuel rails, turbos with volutes, headers with one lane per pipe. Files `bottom3d.js`, `top3d.js`, `drive3d.js`, `air3d.js`, `pipes3d.js`, tools in `kit3d.js`. The two-stroke (`two3d.js`) has gearbox, clutch, reeds, slide carburettor and a welded pipe.
- Pipes, wires and turbos look for free room (`Room` in `kit3d.js`); so does the stand with its brake (`stand3d.js`).
- `test/parts.test.mjs` builds every ready-made engine and 18 variations and looks for parts that are inside each other, at two crank angles, also against the stand. What it lets pass: spots under 6 cm2, and parts that are joined on purpose (list in `test/lib/clash.mjs`). It does not know the car's own parts: with a car, the engine can still touch something in the bay.
- Brighter reflections with light strips to mirror, relief on the foam walls, calmer floor. The picture was looked at in the cloud without a graphics card: speed on a real one is not measured. A V8 has about 770,000 triangles in 460 draws.
- Building an engine takes 0.2 to 2 s in the cloud, so the picture follows a slider when it rests. Changes to two-stroke ports and the expansion chamber now show in the picture at once.

## Engine Lab 1.10.2, tested automatically only

1.10.1 was merged but never published: on a slow build machine the engine did not start, and the check stopped the release. The check also gave the picture 30 s to go on after another engine is opened. A build machine without a graphics card takes about 9 s and once took longer, so it now gets 120 s. A window that really freezes still fails.
- **Fixed:** a computer that can't keep up leaves pieces of the simulation out, but the starter was timed by the sound card's clock, so it let go before the engine could fire. It now goes by the
  time the engine has lived through. Seen by making the simulation several times heavier: before, no start; now it starts, only later. Claude's *start* now answers once the engine runs.

## Engine Lab 1.10.1, tested automatically only

The owner heard 1.10.0's two-stroke: "pretty good", but it should get a real startup sound, more detail, depth and roar, and sound less digital. Measured against free recordings of a Honda CRM 250,
a Yamaha DTR 125 and another two-stroke dirt bike. Nobody has listened to the result yet, in the app or in the game.
- **Kick start:** `src/starters/kick.wav` holds two real kicks of a Honda CRM 250 (CC BY 4.0, credited in every mod). The engine is now kicked, not cranked: it turns while the leg pushes and stands still
  in between. It fires on the first kick when warm, on the second at 20 degrees, later in the frost. The game's script does the same; that was run against a small stand-in for the game only.
- **Less digital:** held at one speed, every turn was the same as the one before by 96 to 99 percent, up to 4 kHz. Real ones repeat far less, above 500 Hz hardly at all. Scavenging, the port's flow and the
  burn now differ from turn to turn (*Every turn differs*, under Two-stroke ports; 0 is as before), and the gas rushes louder in the port and at the tip.
- **Depth and roar:** the octaves around 125 and 250 Hz were some 10 dB short in the exhaust. The ready-made engine has new tone settings for that, and a more open air box.
- Power is 43 to 44 hp at 9000 rpm and 46 at 9500 (1.10.0: 47).
- **Fixed:** unburnt mixture that went off in the pipe could heat it without limit. The simulation then broke and started over: a dropout when letting off the gas at high revs. Now no flame gets hotter than
  2,800 K. This holds for every engine.

## Engine Lab 1.10.0, tested automatically only

Two-strokes, asked for by the owner for a dirt bike. Contains 1.9.0. Nobody has heard it yet, in the app or in the game.
- *Works in* (Engine block) turns any engine into a two-stroke and back; the ready-made engine *Motocross two-stroke 250* has a YZ250's factory bore, stroke, compression and carburettor.
- **Physics** (`src/core/two.js`, `twoStroke` in `src/core/sim.js`): ports opened by the piston, a crankcase that sucks and pumps, reeds that bend (or a piston port, or a disc), scavenging that mixes
  new and old gas, fresh gas lost into the pipe and pushed back by it, and the expansion chamber as real cones in the gas solver. A power valve lowers the exhaust port at low speed.
- **Measured:** 15 hp at 4000 rpm, 24 at 6000, 38 at 8000, 47 at 9000 and 9500, then a cliff. A magazine measured 46 hp at the rear wheel of the real one, at 8800 rpm. Without a chamber it makes far less.
  Port timing is from a 2003 cylinder; port widths, reeds, pipe and inertia are estimates.
- It idles unevenly, missing turns as real ones do, and ran 90 seconds without stalling at 0.006 kg m2. At 0.004 it stalls after about ten seconds. The idle is about 200 rpm above the number set.
- **3D** (`src/ui/two3d.js`): ports, reeds, slide, power valve and pipe are built from the same numbers. Small engines stand on a small bench.
- In the game the engine counts as one with twice the cylinders, as the game only knows four-strokes. **Not checked in the game:** that, starting, and how it sounds there.

## Engine Lab 1.9.0, tested automatically only

After the owner drove 1.8.0 in the game: better, but "weak and digital sounding" and "almost zero turbo noise". Measured on the two engines installed there, against recordings of a GT350R and
against what the app itself plays:
- **Turbo:** its sound from the app was never in the mod; the game played a whistle of its own, faintly. Now the turbo is a third sound of the kind the game has for engines
  (`src/core/spool.js`, 16 speeds, off and on the throttle), driven by the real speed of the game's turbo from `src/game/script.js`. At full boost it is 7 dB closer to the engine than in the app in
  front of the hood, as the game's camera is behind the car. Slider "Turbo Volume" in the tuning menu. If the script fails, the game's whistle plays as before. The blow-off is still the game's, louder.
- **Digital:** above 1.2 kHz, 20 to 90 % of a recording is chance that differs from turn to turn; in our loops it was 1 to 4 %, as `calm` took it for hiss. It now leaves about as much as recordings have,
  which is nearly all that the app plays, and loops are 2.5 s long instead of 1.7. **This could bring back the static the owner heard in 1.4 and 1.5**; the tests for that still pass.
- **Weak:** below 3000 rpm our loops were about 20 dB short above 2 kHz, and 2000 rpm was as loud as the redline. Octaves from 500 Hz up come 60 % of the way to what recordings have (`bite` in
  `src/core/loops.js`), full throttle gets 4 dB louder up to the redline, and the tips' high shelf is 8 dB instead of 6. These are corrections of the loops for the game, not physics.

**Not known:** how the turbo's voice sits in the game's own mix. The game's script was only run against stand-ins.

## Engine Lab 1.8.0, tried by the owner: "better", still weak and digital

After the owner drove 1.7.0's Voodoo in the game: "very compressed", and the sound "has steps where it changes".
- **Compressed:** true. In the installed mod every loop had about the same loudness: off the throttle 1 dB below full throttle (recordings of a GT350R: about 10), idle as loud as the
  redline, peaks 5 to 9 dB above the average (recordings 8 to 12). The app's limiter ran over every loop, and its loudness evening did the rest. The limiter is out, the evening is weaker, the
  loops keep their beats. Off the throttle is now 8 to 9 dB down for the Voodoo, idle about the same.
- **Steps:** 36 speeds instead of 24 (7% apart instead of 10.5%; sound mods in use have 32 to 36, the game's own cars up to 31, more has not been seen to work), hiss is no longer
  taken out all at once above idle, and each loop is moved part of the way to its neighbours, octave by octave (`even` in `src/core/loops.js`).
- Above 1.3 kHz the exhaust gets up to 9 dB more at low speeds, where recordings of cars have it and the simulation does not. Full throttle never gets quieter as the revs rise and is always
  louder than rolling. These are corrections of the loops for the game, not physics.
- **Simulator:** an engine with a small open intake (V-twin) sang at 640 Hz by itself. The filter now swallows 4% of the sound in the duct.
- **Window that stands still:** where an engine is too much for the computer even at the lowest detail, the sound took all the time there is and the window froze (2 of 5 starts on two slow
  cores; none of 8 since). It now gets nine tenths at most and leaves out blocks instead, and lowers the detail sooner.

**Not known:** by which law the game fades between two loops, and whether it starts them at the same moment. If it fades with equal power, there is still a swell of 2 to 3 dB half way between two
loops. A recording from the game would tell. Not heard, and not driven in the game.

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
- Ray tracing on RTX 20, 30 and 40 cards (on an RTX 2080 Ti DLSS, frame generation and Frame Warp ran), workstation cards, the choice of preset for them, a PC without Microsoft's C++ runtime, and Windows 10.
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

## Engine Lab 1.7.0, December 29, 2026

The owner's wish: simulate everything until it is the same as a real engine and exhaust, even if it costs performance. Exhausts worked out for the car one picks, a hood that opens, rooms with less echo.

- **Gas in the pipes:** the wave model is gone. Every intake and exhaust pipe is a one-dimensional flow of real gas (Euler equations with area changes, friction, heat to the walls and its own temperature
  everywhere), solved in WebAssembly. Valves, junctions, turbines, catalysts, silencers and open ends work on its pressure and heat, with the speed of sound as the limit. The spark flame is worked out from
  turbulence and mixture; diesels keep a set burn curve. Against the textbook: no mass lost, shock strength within 1.5 kPa of 40.9, speed of the shock within 14 m/s of 398, pitch of a closed pipe within 1.5 Hz.
- **Against real engines:** the Voodoo makes 524 hp at 7,500 without being fitted again (Ford: 526). The GM 3.1 V6 was fitted again to 140 hp and 185 lb-ft. Against the recordings in a GT350R sound mod (measured only,
  nothing of them is in here) the exhaust is off by 6.4 dB per band on average, 1.6.0 by 7.7; at full throttle from 3,000 to 6,000 rpm by about 4.5, 1.6.0 by about 7.
- **Cost:** a V8 takes six to eight times the computing of 1.6.0. The app measures the load and cuts the pipes more coarsely when the computer can't keep up; Settings has the detail to choose by hand.
- **Exhaust for the car** (`core/design.js`): room beside the engine and under the floor is measured from the car's shapes. Header length and diameter follow from the cams and the rev limit, pipe diameters from the gas at
  full power, and the silencer takes the best place, size and shape that fits. Many cars in the game have a plain sheet for a floor with the exhaust going through it: there a tunnel is assumed.
- **Hood, trunk and doors** open on hinges found from the car's parts. A closed hood takes 8 dB and the high tones off the engine, which is an estimate.
- **Rooms** (`core/rooms.js`): reverberation from volume, surfaces and textbook absorption, first echoes from mirror images. The echo in the hangar, the parking garage and the tunnel was louder than the engine itself; now
  it is 4 to 29 dB below it three metres away.

Tested automatically, with the game's Lua, and by looking at pictures of the GT350R, Cobra, Bolide and Hopper in the app. **Not heard, and not run in the real game.** How fast it runs on the owner's computer is not known yet.

## Engine Lab 1.6.0, December 29, 2026

The owner's report: engines sound different and weaker in the game than in the app, and cars cut out while making power. And a wish: build the engine inside a car.

- **Cutting out:** the game adds up exhaust, coolant and oil heat for the turbo and lets it burn out at a sum that a hard-driven engine reaches in a minute. The owner's 1,150 hp six
  fell to 190 hp that way. Our engines now have limits that fit what they are, a stumble when cold no longer happens with the pedal down, and the rev limit holds softly in gear.
  With the game's own Lua, 17 engines were run flat out for four minutes each: power within 2 % of the app's dyno from start to end, no cuts.
- **Sound:** the loops go through the app's own chain (tone, loudness, limiter), so their balance is the one heard behind the car in the app, and the game gets two sounds,
  engine and exhaust, as it does for its own cars. The extra places and load steps of 1.5 are gone: they were quieter and depended on a script. Measured, 5 to 15 dB louder than 1.5.1.
- **Update all** on the BeamNG page renews installed engines from what is stored in their mods. Engines made with a recording have to be installed again by hand.
- **Car page:** a car from the game or a mod around the engine. Read from .dae, .jbeam and materials at run time, in a process of its own; nothing of it is stored or shipped.
  Engine position, seven exhaust exits, room under the hood and above the road, a lift. Pipe length follows from the way under the car and changes the physics.

Tested automatically, with the game's Lua, and by looking at pictures of the GT350R, Cobra, Bolide, Hopper and Pickup in the app. **Not heard, and not run in the real game.** The game's shared parts
(`common.zip`: many wheels, tyres and the pickup's frame) were not there for the tests, so cars that need them were only seen without. In the game the visible engine stays the car's own.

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

## Engine Lab for Android 1.1.0

- 1.1.0 has the engine models and the picture of desktop 1.11.0, at 40 % of their detail, with one shadow and no mirroring floor at medium quality.
- New in `enginelab/mobile`. Everything of the desktop app except installing into BeamNG. The desktop version number is unchanged; its only new
  button, *Save this car for the phone*, goes out with the next desktop version.
- **Tested automatically:** every page at three screen sizes, starting, the gas, tuning, saving and opening engines, a recording, a car file and
  Claude's answer, in a browser with touch. The finished app in Android 15 (emulator): see the check *Engine Lab on a phone*.
- **Not tested:** a real phone. How fast the picture is there, and whether the biggest engines run without gaps in the sound, is unknown. On a 2.3 GHz
  server core a V8 near its red line takes 60 to 100% of the time there is at the coarsest gas; the V-twin 20%.

## Engine Lab for Android 1.2.0: faster

The owner found the phone app very slow. Measured in the build machine, not on a phone:

| | Before | Now |
| --- | --- | --- |
| Sound engine, V8 at 4000 rpm and full throttle, share of one core at 35% detail | 117% | 60% |
| The same at the lowest detail (20%) | 99% | 49% |
| The same at full detail (computers) | 185% | 149% |
| Things drawn for each picture, V8 on the stand | 916 | 141 |
| Window stands still after changing a part, V8 | 1.1 s | under 0.05 s |

- **Sound:** the ends and joints of the pipes and the four-stroke cylinders moved into the gas solver (`gas.c`). At full detail every band is within
  0.4 dB of before and the torque within 0.4%, on four engines. At low detail, pipes cut into thick slices take longer steps, which keeps more treble below
  2 kHz than before. A phone that had to use the lowest detail can now afford more, and that is heard.
- **Picture:** parts of one material are joined (`pack3d.js`), pistons and rods are not drawn while the engine is closed, shadows are drawn only when
  something moved, nothing is drawn while nothing moves, and 120 Hz screens get 60 pictures a second. When a phone is still too slow, the picture first gets
  softer. Eight engines in eleven views were compared with the old pictures.
- It also has the new sound of Engine Lab 1.12.0 (see there).
- Engines with more than 160 pipes or 6144 slices no longer fail.
- **Building an engine** happens in a worker (`ship3d.js`), on the computer too.
- **Tested automatically only.** Not tested on a real phone, and nobody has listened to it yet. Settings shows pictures a second and the load of the sound.
- One test was made fairer: how far the big block's idle swings in four seconds is luck, before and after this change, so it now looks at three stretches.
