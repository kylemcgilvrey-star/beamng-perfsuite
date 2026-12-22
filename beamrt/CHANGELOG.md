# Changelog

## 0.1.0

First version. DirectX 12 only.

- Hardware ray traced reflections with separate clear coat and base layer, two-bounce GI, sun and lamp shadows.
- Off-screen geometry from a cache of surfaces seen earlier, for the world and for each moving car.
- DLSS Ray Reconstruction at render resolution as the only denoiser, in front of the user's own DLSS 5 upscaler.
- Motion vector signs, camera delay, reversed depth and the sun's direction are measured in the game, not assumed.
- Overlay on Insert, safe mode on Shift+F6, four presets, 15 debug views, video memory limit.
- Setup with backup and manifest, entry in Windows' Apps list, uninstall that restores everything.
- The FrameWarp fork in this repository lets BeamRT's Ray Reconstruction calls pass, so either load order works with it.
