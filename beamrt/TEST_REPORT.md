# Test report, BeamRT 0.1.0

**No in-game screenshots or measurements exist.** This was built in a cloud session without BeamNG, without an NVIDIA card and without access to your PC. Everything below ran against a small Direct3D 12 test scene and a stand-in for NVIDIA's NGX. The seven acceptance tests at the end need your PC.

## What was tested, and passed

| Test | Where | Result |
|---|---|---|
| Maths, conventions, presets, packets | Linux, and MSVC on Windows | 255 checks on Linux, 244 on Windows (without the mod's recorded packets) |
| Ray tracing self-test, real DXR 1.1 code | Microsoft's software renderer WARP on Windows, Debug and RelWithDebInfo | 26 of 26 |
| Same | Mesa's software Vulkan on Linux | 26 of 26 |
| Whole chain: NGX hook, frame logic, ray tracing, hand-over to the upscaler | WARP, both builds; Linux | 19 of 19 |
| Game mod against stand-ins for BeamNG's functions | Linux | 20 of 20 |
| Setup script: install, update, uninstall in made-up game folders | Linux, Windows PowerShell 5.1 | 28 of 28 |
| `BeamRT-Setup.exe` itself, with a real ReShade download, the Apps entry and `Uninstall-BeamRT.cmd` | Windows | Passed |

What the ray tracing self-test shows, with numbers from Windows:

- A car's clear coat reflects a red wall **behind the camera**: all rays arrive at the right distance (19.2 m), 99.5% find it red.
- A green wall tints the ground next to it: green over blue 1.24 times that of open ground.
- A pillar shadows the ground; open ground keeps its brightness within 0.2%; the sky stays as it was.
- After a car drives off, no shadow stays behind. At night, a brake light reddens the road.
- Motion vector signs, camera delay, reversed depth and the near plane are found from the picture alone, even when the stored values are wrong.
- Safe mode, multiplayer, no camera data or no Ray Reconstruction: the upscaler gets the game's picture, bit for bit.

Two bugs came out of this and are fixed: cache cells could mix surfaces that don't belong together, and on Windows no off-screen surface was hit at all.

## What was not tested

- **BeamNG itself.** Whether its buffers arrive as expected, whether the mod's calls for sun, cars and lamps work in 0.41, and how the picture looks. A game function that is missing is logged and left out.
- **NVIDIA's Ray Reconstruction.** The parameters follow NVIDIA's guide and are checked by the stand-in, which only copies the noisy picture. The denoised quality is unknown.
- **An RTX card.** Frame times and video memory are unknown. Software renderers say nothing about the speed of a 5070.
- **Next to the real DLSS 5 mod, FrameWarp and ReShade in one process.**
- **HDR output, map changes, long sessions, other resolutions.**

## Your acceptance tests

Send `beamrt.log` with anything that fails. Use the Quality preset and your usual DLSS 5 mode.

| # | Test | Passes when |
|---|---|---|
| 1 | Daylight, a glossy car, turn the camera round it once | Paint shows surroundings outside the picture, sharp on top |
| 2 | Park next to a strongly coloured wall in the sun | The colour bleeds onto ground and car |
| 3 | Tyres and a pole in low sun, sun direction "Confirmed" under Shadows | Shadows are sharp at contact and softer further away |
| 4 | Night, headlights on, brake | Lamps cast shadows, brake lights redden the road |
| 5 | Drive fast past fences and trees | No smearing or ghosts; compare with Shift+F6 |
| 6 | FrameWarp on, Insert, page FrameWarp | "Loaded after BeamRT: Yes", the mouse feels as before |
| 7 | Uninstall | The game starts as before, DLSS 5 and FrameWarp work |

Note RT ms, RR ms, base FPS and VRAM from the overlay for each preset.

To repeat the self-test on your RTX card, run in `beamrt`: `.\tools\build.ps1`. The pictures land in `out\RelWithDebInfo\pictures`.
