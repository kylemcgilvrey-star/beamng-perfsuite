# BeamNG Performance Suite: architecture plan

Target: BeamNG.drive 0.41 (D3D12), Windows 10/11 x64, NVIDIA RTX. Single-player only.

## Parts

| Folder | Output | Job |
|---|---|---|
| `mod/` | `beamng_perfsuite.zip` | GE Lua mod: F3 menu, overlay, LOD, camera feed, diagnostics |
| `native/suite/` | `BNGPerfSuite.addon64` | ReShade add-on: GPU check, Reflex, PC latency, GPU use, VRAM, DLL detection |
| `native/framewarp/` | `BNGFrameWarp.addon64`, `BNGFrameWarp_input.exe` | Fork of Reflex2Warp (JeanueOW, MIT) |
| `installer/` | `BeamNG-Performance-Suite-Setup.exe` | .NET Framework 4.8 installer with the parts above embedded |

## How the parts talk

All files are in `<user folder>/settings/perfsuite/`.

- `suite.json`: the player's settings. Only the Lua mod writes it.
- `suite_request.json` (Lua) and `suite_status.json` (suite add-on)
- `framewarp_request.json` (Lua) and `framewarp_status.json` (Frame Warp add-on)
- UDP on 127.0.0.1: the Lua mod sends the game's camera to Frame Warp once per frame. Frame Warp picks a free port and publishes it in its status file. No per-frame files.
- DLSS 5 and frame generation: only through `settings.setState` on Zip's own keys. Zip's files are never changed.

## Decisions

1. **Frame gen made no frames because HDR output was on.** Measured on Dec 21, 2026 with every add-on installed, frame gen at 6x and the game in front: HDR (scRGB) on made 0 generated frames; HDR off, without a restart, made 780 in 4 seconds (39 rendered, 234 shown); HDR on again made 0. The menu detects HDR with frame gen asked for, says so, and offers one button to turn HDR off.
2. **Warp from the game's camera, not the mouse.** BeamNG eases mouse input into the camera, so raw counts overshoot. The Lua mod sends the committed camera; the warp uses that for mouse, keyboard and controller alike. Raw mouse turns stay as an option, off by default.
3. **Frame gen and Frame Warp.** A generated picture has a camera between two real frames. Each one is moved the same share of the way towards the newest camera, with a tight limit on how much screen edge may be uncovered. The latency slider sets both.
   - What the camera turns around is sent too (free camera, in the car, or around the car at a distance). Guessing it from depth dragged the near ground sideways.
   - The HUD is kept still. With frame gen off, the add-on spots the game's own picture from before the UI is drawn and the finished one after it. With frame gen on it uses Streamline's HUD-less tag.
   - Frame Warp pauses for about two seconds whenever frame gen is switched, because frame gen rebuilds its swap chain then. See STATUS.md for the GPU hang that led to this.
4. **Latency numbers.** PC latency comes from the NVIDIA driver (simulation start to GPU done). The add-on also measures how many milliseconds of camera time each picture was really moved, after limits. `with Frame Warp = PC latency - that lead`. It applies to camera motion only, and the menu says so.
5. **Keys.** F3 opens the menu and F4 toggles Frame Warp, only without Ctrl, Shift or Alt. F6 was the first choice, but Zip's mod uses F6, Shift+F6 and Ctrl+F6. BeamNG uses F1, F2, F5, F7, F8 and F11; ReShade is on Shift+F3 here.
6. **LOD** uses only variables and level fields that were seen to change the picture in 0.41, and restores the game's values on exit.
7. **BeamMP.** BeamMP switches off every mod the server doesn't hand out, and the suite keeps to that: without its zip on the server it stops the camera feed, turns Frame Warp off and restores LOD. The setup copies the zips to the user's own server. beamctl is off on every server. BeamMP doesn't switch mods on again after a session, so the menu does, or the setup before it starts the game.
8. **Nothing of NVIDIA's or Zip's is in this repository or the releases.** The installer takes `nvngx_latewarp.dll` from the player's own copy of THE FINALS, and DLSS 5 from the zip the player downloaded.
9. **Builds.** MSVC in GitHub Actions. ReShade add-ons need the MSVC ABI, so MinGW isn't used.

## Installer rules

- Back up every file it replaces to a dated folder and record it in a manifest. Uninstall restores from the manifest.
- Never delete a `dxgi.dll` or `nvngx_latewarp.dll` it didn't add.
- Check SHA-256 on every download.
- Settings are changed only while the game is closed.

## Tests

- Lua: LuaJIT with stand-ins for the game's API.
- Native: unit tests for the JSON reader, camera packet and warp limits; the fork's own frame generation checks.
- Installer: a self-test that installs into a fake game folder, reinstalls, uninstalls and compares the result with the start.
- In game: launch, read the logs and status files, and compare off with on. On-screen latency is measured by turning the camera at a fixed 60 degrees a second and finding, in screen captures, how far the picture trails the camera.
