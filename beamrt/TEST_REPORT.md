# Test report, BeamRT 0.3.0 to 0.3.4

0.3.1 and 0.3.2 change the setup only. 0.3.4 only changes when it switches off on BeamMP servers. 0.3.3 fixes the whitish film on black car parts, tested in part 11 of the self-test and not in the game yet.

**In the game:** the user ran 0.1.0 on their RTX 5070 PC and reported that it works and that all acceptance tests passed, with one complaint: fuzzy, inaccurate light under the car and in dark places. No screenshots or timings were recorded. 0.1.1 addresses that complaint. The user has since played with 0.2.x and called it "definitely working better"; again without timings. 0.3.0 has not been in the game yet. The model choice is tested against a stand-in for NVIDIA's NGX: that the right model is asked for, not how it looks or what it costs.

| Light under a car, in the test scene | 0.1.0 | 0.1.1 |
|---|---|---|
| Compared with the open road (about 0.1 is right) | 1.37 | 0.11 |
| Grain with the new 4 rays, 1 ray being 1.0 | | 0.52 |
| Darkest false patch on open road | 6.6% | 0.8% |

| Light under a car, in the test scene | 0.2.3 | 0.3.0 | Six traced bounces |
|---|---|---|---|
| Brightness | 0.0715 | 0.0691 | 0.0769 |
| Grain, Quality | 0.637 | 0.605 | |
| Rays per GI path (one more where it meets a car's underside) | 2 | 1 | 6 |

The tests run on a software renderer. Its timings say nothing about an RTX card, so the gain in frames per second is unknown.

This was built in a cloud session without BeamNG, without an NVIDIA card and without access to your PC. Everything below ran against a small Direct3D 12 test scene and a stand-in for NVIDIA's NGX. The seven acceptance tests at the end need your PC.

## What was tested, and passed

| Test | Where | Result |
|---|---|---|
| Maths, conventions, presets, packets | Linux, and MSVC on Windows | 259 checks on Linux, 248 on Windows (without the mod's recorded packets) |
| Ray tracing self-test, real DXR 1.1 code | Microsoft's software renderer WARP on Windows, Debug and RelWithDebInfo | 31 of 31 |
| Same | Mesa's software Vulkan on Linux | 31 of 31 |
| Whole chain: NGX hook, frame logic, ray tracing, hand-over to the upscaler | WARP, both builds; Linux | 28 of 28 |
| Game mod against stand-ins for BeamNG's functions | Linux | 20 of 20 |
| Setup script: install, update, uninstall in made-up game folders | Linux, Windows PowerShell 5.1 | 28 of 28 |
| `BeamRT-Setup.exe` itself, with a real ReShade download, the Apps entry and `Uninstall-BeamRT.cmd` | Windows | Passed |

What the ray tracing self-test shows, with numbers from Windows:

- A car's clear coat reflects a red wall **behind the camera**: all rays arrive at the right distance (19.2 m), 99.5% find it red.
- A green wall tints the ground next to it: green over blue 1.24 times that of open ground.
- A pillar shadows the ground; open ground keeps its brightness within 0.2%; the sky stays as it was.
- After a car drives off, no shadow stays behind. At night, a brake light reddens the road.
- Motion vector signs, camera delay, reversed depth and the near plane are found from the picture alone, even when the stored values are wrong.
- Safe mode, a BeamMP server that doesn't hand out the mod, no camera data or no Ray Reconstruction: the upscaler gets the game's picture, bit for bit.

Two bugs came out of this and are fixed: cache cells could mix surfaces that don't belong together, and on Windows no off-screen surface was hit at all.

## What was not tested

- **0.1.1 and 0.2.x in BeamNG**, and what the extra rays cost in frame rate.
- **NVIDIA's Ray Reconstruction, by these tests.** The parameters follow NVIDIA's guide and are checked by the stand-in, which only copies the noisy picture. The denoised quality can only be judged in the game.
- **An RTX card, by these tests.** Frame times and video memory were not recorded. Software renderers say nothing about the speed of a 5070.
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

## 0.2.2: mountain and tyres

Self-test parts 7 to 9, on a software device, against the picture the stand-in game drew. Before the change: tyre 3.1 times the game's brightness, mountain in shade 1.73, sunlit 1.09. After: tyre 1.4 to 1.6 (about 1.5 is expected next to a sunlit road), mountain in shade 1.00, sunlit 1.01, darkest block 0.80. Patches that stay too dark, as reported from the game, did not show in the old version here, so that fix is a best guess. Speed on an RTX card has not been measured.

## 0.2.3: circles in shadows

Self-test part 10: slats beside the car, seen earlier and now out of view. Before, 57% of the points on the car's side were in scalloped rows of circles. After, none.
