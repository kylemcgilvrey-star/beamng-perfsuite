# BeamNG Performance Suite

One Windows installer and an in-game **F3** menu for BeamNG.drive (0.41, Direct3D 12): DLSS 5 and multi frame generation
(through Zip's mod), Reflex, Frame Warp, level of detail and a stats overlay. Single-player only: it switches itself off on
BeamMP servers.

## Install

1. Close BeamNG.
2. Get `BeamNG-Performance-Suite-Setup.exe` from [Releases](https://github.com/kylemcgilvrey-star/beamng-perfsuite/releases), run it and press **Install**.
3. For DLSS 5 and frame generation (RTX 50): download [Zip's DLSS 5 mod](https://www.nexusmods.com/beamngdrive/mods/472) yourself, then press **Add DLSS 5** and pick the zip.
4. Start BeamNG and press **F3**. **F4** switches Frame Warp on and off. Both can be changed in Options > Controls.

**Uninstall** in the same program puts back every file and game setting it replaced.

## What is in here

| Folder | Part |
| --- | --- |
| `mod/` | The F3 menu, overlay, LOD and camera feed (BeamNG Lua) |
| `native/suite/` | ReShade add-on: Reflex, PC latency, GPU, VRAM (C++) |
| `native/framewarp/` | Frame Warp, a fork of [Reflex2Warp](https://github.com/JeanueOW/reflex2warp) by JeanueOW (MIT) |
| `installer/` | The installer (.NET Framework 4.8) |
| `tests/`, `native/tests/`, `tools/` | Tests and build scripts |

GitHub Actions builds and tests every part on every push. See `docs/PLAN.md` (design), `docs/STATUS.md` (what works) and
`docs/SIGNING.md` (code signing).

Nothing from NVIDIA or Zip is included. The installer gets NVIDIA's `nvngx_latewarp.dll` from the user's own Steam library,
ReShade from reshade.me, and checks every download by SHA-256.
