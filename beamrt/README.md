# BeamRT

Hardware ray tracing for BeamNG.drive on DirectX 12: reflections, two-bounce global illumination and shadows, denoised with DLSS Ray Reconstruction, or with its own faster clean-up on RTX 20 and 30 cards. Made for an RTX 5070, next to an installed DLSS 5 mod and FrameWarp.

**Status: 0.7.0.** Versions up to 0.6.0 run in the game on the PC it was made for. The changes of 0.7.0 are tested automatically, not in the game yet: see [TEST_REPORT.md](TEST_REPORT.md).

**BeamMP:** it draws only on servers that hand out `beamrt.zip` (in their `Resources/Client`), and is off on all others, as BeamMP wants. Not tried on a real server yet. It sends nothing over the network.

## What it is, and what it can't be

- Real rays: DXR 1.1 on the RT cores, with acceleration structures rebuilt every frame.
- BeamNG doesn't hand its meshes to other programs. BeamRT traces an exact mesh of what is on screen, plus a memory of surfaces it saw earlier. A wall behind you shows up in your paint once you have looked at it. **Something never seen can't be reflected**; the sky takes its place. The underside of cars is mostly unknown; a dark plate at sill height stands in for it.
- It is **not** full path tracing of the engine's scene, and not a screen-space effect either. There is no screen-space fallback.
- Materials are estimated: paint counts as clear-coated, the world as fairly rough. If you can identify the game's albedo and roughness buffers, assign them under Buffers in the overlay.

## Install

The setup of the [Performance Suite](../README.md) installs BeamRT too. The steps below are for BeamRT alone.

1. Start BeamNG once if you never have, then close it.
2. Run `BeamRT-Setup.exe`. It finds the game through Steam and backs up anything it replaces. It isn't signed, so Windows may ask: More info, Run anyway.
3. If it says that Ray Reconstruction is missing, update the NVIDIA driver and run it again, or pick the file yourself: the Performance Suite setup has a Files button next to BeamRT, and the script takes `-SetRr <file>` (`auto` goes back to the newest one on the PC). BeamRT comes without any NVIDIA file.
4. In BeamNG, set the options below, load a map and press **Insert**.
5. Drive for a minute in daylight and look around. BeamRT measures the motion vectors, then the sun's direction. Sun shadows wait for that.

### In-game graphics settings

| Setting | Value |
|---|---|
| Renderer | DirectX 12, not Vulkan |
| Lighting quality | Ultra |
| Screen-space reflections | Off |
| Dynamic reflections, mirrors | High or Ultra (only a fallback) |
| Ambient occlusion | Off or Low |
| Anti-aliasing | Your DLSS 5 mode, Quality or Balanced |
| A second upscaler, NVIDIA Smooth Motion | Off |
| Project NOVA Overhaul | Its screen-space GI and reflections off |

Frame generation: use FrameWarp, with DLSS Frame Generation off, unless your base frame rate is above about 50. The overlay warns when both run.

## Use

- **F3**: the menu of the Performance Suite 1.2.1 or newer has all of BeamRT's settings on its Ray tracing tab, and the DLSS model on its DLSS tab.
- **Insert**: BeamRT's own window with the same settings, also without the suite. Changes apply from the next frame and are saved.
- **Shift+F6**: safe mode, ray tracing off or on at once. **Zip's DLSS 5 mod also uses Shift+F6**, so both react. To move BeamRT's key, use Ray tracing, Advanced in the F3 menu, or edit `safeKey` (a [virtual-key code](https://learn.microsoft.com/windows/win32/inputdev/virtual-key-codes), F6 is 117) and `safeShift` in `Bin64\BeamRT\settings.json`.
- Debug views are on the Preset page.

| Preset | Reflections | GI | Shadows |
|---|---|---|---|
| Cinematic | every pixel, coat and base | every pixel, 1 ray, 4 in the dark, 3 bounces | sun 150 m, all lamps |
| Quality (default) | every pixel | one pixel in four per frame, in turns, 1 ray, 2 in the dark, 2 bounces | sun 80 m, all lamps |
| Balanced | half | one pixel in four, 1 ray, 2 bounces | sun 80 m, lamps on your car |
| Performance | half | one pixel in sixteen, 1 ray, 2 bounces | sun 50 m |

Every pixel keeps the light of its last samples ("Samples a pixel gathers" on the GI page, 16 in Quality) and also uses what pixels near it on the same surface have gathered. More samples are calmer; fewer follow changes of light faster.

"The dark" means under and around cars, in shade, indoors and at night. If it is still grainy there, raise "Rays in dark and closed places" on the GI page; if the frame rate drops too far, lower it.

Over 10 GB of video memory for 3 seconds, GI goes down one step and the log says so. The rays also have a time limit (Advanced page): over it, dark places get fewer rays, then GI goes to half resolution, until there is time again. The last bounce is never traced; it uses the light of earlier frames. Reflections are never reduced.

## DLSS 5 or DLSS 4.5

One switch on the DLSS tab of the F3 menu:

- **DLSS 5 (visuals):** neural rendering is on. It works on an upscaled picture, and the DLSS 4 model (K) does that upscaling.
- **DLSS 4.5 (performance):** DLSS 5 is off and the upscaler uses NVIDIA's DLSS 4.5 model.

- The model is chosen when DLSS starts. The F3 menu starts it again after a change by moving the render resolution by 1% and back; the picture blinks.
- `nvngx_dlss.dll` must be 310.5 or newer. BeamRT neither brings nor replaces it: it comes with the DLSS 5 mod.
- A model set in the NVIDIA app wins over this setting. Its overlay (DLSS statistics) shows which model really runs.

## Conflicts

| With | Result |
|---|---|
| The game on Vulkan | BeamRT stays off |
| Split screen | BeamRT stays off: it follows one camera |
| No upscaler running | BeamRT waits: it draws on the upscaler's call |
| ReShade without add-on support, or older than 6.9.1 | Setup stops and says so |
| `dxgi.dll` and `d3d12.dll` both used by other mods | Setup stops, nothing changes |
| Another FrameWarp build that loads before BeamRT | Ray Reconstruction stays off, because FrameWarp would take it for the game's camera. The built-in clean-up does its work |
| Renamed `BeamRT.addon64` | ReShade loads by file name; it has to come before `BNGFrameWarp.addon64` |
| ReShade RTGI, NiceGuy Lighting | Not blocked, but light is counted twice. Turn them off |

## Order of the picture

Game, BeamRT rays, Ray Reconstruction, your DLSS 5 upscaler, HUD, frame generation if on, FrameWarp last. Details in [ARCHITECTURE.md](ARCHITECTURE.md).

Motion vectors follow DLSS: vector times `MV.Scale` is the way to the previous position in render pixels, y down. BeamRT checks the sign against the camera and shows the error in pixels under Timings.

## When something is wrong

1. Press Shift+F6. If the picture is still wrong, it isn't BeamRT.
2. Read `beamrt.log`, next to the game's exe and in `%LOCALAPPDATA%\BeamNG\BeamNG.drive\current`.

| In the log | Meaning |
|---|---|
| `state: Waiting. No camera from the game mod` | Load a map; check that BeamRT is active in the Mod Manager |
| `state: Waiting. The game isn't running an upscaler` | Pick a DLSS mode |
| `Ray Reconstruction ... nvngx_dlssd.dll is missing` | Update the driver, or pick the file with Files in the suite's setup |
| `motion vectors measured: ... error 0.05 px` | Good. Above 1 px is bad |
| `depth doesn't fit` | Distances are wrong: please report the log |
| `the graphics device was lost` | The GPU reset. If rays were on, the next start is in safe mode |

## Uninstall

Windows Settings, Apps, "BeamRT for BeamNG.drive", or `Uninstall-BeamRT.cmd` in Bin64. It removes only its own files, puts back what it replaced, and keeps the backups in `Bin64\BeamRT_backup`. The DLSS 5 mod and FrameWarp are not touched.

## Differences from the plan

- **No checkerboard for GI.** NVIDIA's Ray Reconstruction guide rules out regular patterns. Lower rates trace the pixels of a cell in turns, in an order drawn anew for every cell and round. (0.4.8 used a checkerboard; it was one cause of the visible grain and is gone.)
- **ReShade.ini has no load order list.** The order comes from the file names, and BeamRT's name is chosen for that.
- **BeamNG's SSR and NOVA's settings are reported, not changed.** Their setting names aren't documented, so BeamRT doesn't guess.
- **The game's own reflections and ambient light are only partly removable** from the finished picture. That is why SSR and AO should be off.

## Build

Visual Studio 2022 with C++, CMake, Git, Python, PowerShell 7 and Inno Setup 6:

```powershell
.\tools\build.ps1            # add -Warp without an RTX card
.\tools\build_installer.ps1
```

Third-party licenses: [installer/THIRD_PARTY.md](installer/THIRD_PARTY.md).
