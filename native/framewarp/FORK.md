# BeamNG Frame Warp

A fork of [Reflex2Warp](https://github.com/JeanueOW/reflex2warp) by JeanueOW (MIT licence, see `LICENSE` and
`THIRD_PARTY_NOTICES.md`), from commit `6fc86254bda6ed6ed694a2086c6067dc5973b05c` (Dec 19, 2026).

What is different:

- **The game's own camera.** `src/suite_link.cpp` receives BeamNG's camera from the Lua mod once per frame (UDP on
  localhost) and `src/hooks.cpp` pairs it with the DLSS evaluation, unless Streamline supplies the camera (frame
  generation). Upstream has no camera in BeamNG without frame generation.
- **No raw mouse.** `mouse_turns` is off: BeamNG eases the mouse into its cameras, so raw counts run ahead of the
  picture and smear the edges. The F3 menu can switch it on.
- **The latency setting scales every warp** (`scale_lead`, `../common/warp_limits.hpp`). All pictures of a frame
  generation group move by the same share of the way to the newest camera, and the setting also limits how much of a
  screen edge a warp may uncover. Upstream always goes all the way and uncovers up to 4% with frame generation.
- Pictures are warped in the game's own frames (`present_mode` 0), clean warp prefers small turns, edge blur is 1.5.
- Settings and status go through JSON files shared with the F3 menu. The keys belong to the menu's BeamNG actions.
- Built as `BNGFrameWarp.addon64` and `BNGFrameWarp_input.exe` with their own shared-memory and window names, so they
  can't clash with a Reflex2Warp left installed. An existing `Reflex2Warp.ini` is taken over on first start.

`tools/check_composite.cpp` is upstream's test and runs with upstream's defaults (`R2W_UPSTREAM_DEFAULTS`). The new
limits and the camera packet are tested in `../tests/native_tests.cpp`.

No NVIDIA files are included. `nvngx_latewarp.dll` comes from the user's own copy.
