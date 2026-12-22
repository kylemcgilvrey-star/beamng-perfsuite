# Changelog

## 0.2.3

- No more rows of circles in shadows on cars. They were the round pieces surfaces are remembered as, casting sun shadows. Sun rays now use only the exact shapes on screen; everything out of view is already in the game's own shadow maps.
- Lamp shadows still use the remembered pieces, with soft edges, and a car no longer shades itself with its own.

## 0.2.2

Tyres, mountains, and fewer wasted rays. Reported from the game; reproduced and measured in the self-test, not yet confirmed in the game.

- Dark surfaces were given more light than they show. Black tyres came out three times too bright, woods turned teal and slopes in shade blue and 1.7 times too bright. What is taken out of the picture and what is put in now agree, per colour.
- Tyres and rims no longer get the paint's clear coat. The game mod sends where the wheels are.
- Large remembered pieces from far away are dropped once the camera is near, and rough ground no longer takes its own neighbouring pieces for shadow casters.
- Hollows on sunlit hillsides are no longer darkened too much: sunlight isn't mistaken for a pale surface.
- Fewer rays: dark road in the sun gets the open-air count instead of the one for dark places, and beyond 80 to 160 m (Quality) the game's own light stays. Quality rebuilds the world cache every second frame.

## 0.2.1

- DLSS 5 or DLSS 4.5, never both: one switch in the F3 menu of the Performance Suite 1.2.1. With DLSS 5 on, the lighter DLSS 4 model upscales for it.
- `dlssModel` starts at 0 (automatic) until the menu sets it.

## 0.2.0

DLSS 4.5 together with DLSS 5, and everything in the F3 menu.

- The game's DLSS upscaler starts with NVIDIA's DLSS 4.5 model: M, and L for Ultra Performance. DLSS 5 still works on the upscaled picture. No NVIDIA file is replaced; `nvngx_dlss.dll` has to be 310.5 or newer, which the menu checks.
- Every setting can be changed in the F3 menu of the Performance Suite 1.2.0, on its Ray tracing tab. The Insert window stays.
- `settings.json` has a new `dlssModel`: 0 automatic, 1 DLSS 4.5 (default), 2 M, 3 L, 4 DLSS 4 (K).

## 0.1.1

Better light under cars and in dark places.

- More GI rays: Quality traces every pixel instead of one in four, and 4 rays per pixel under and around cars, in shade, indoors and at night. Two sliders on the GI page.
- Cars have an underside. Before, rays from the road went into the body and came back with the light of the roof, so it was brighter under a car than next to it.
- Contact under bumpers and sills is kept within the last 18 cm.
- Fixed remembered surfaces that hung in the wrong place and left dark patches on open ground.
- Finer screen mesh in Cinematic and Quality.
- Your own settings stay; only the GI sampling of older settings is brought up to date.

## 0.1.0

First version. DirectX 12 only.

- Hardware ray traced reflections with separate clear coat and base layer, two-bounce GI, sun and lamp shadows.
- Off-screen geometry from a cache of surfaces seen earlier, for the world and for each moving car.
- DLSS Ray Reconstruction at render resolution as the only denoiser, in front of the user's own DLSS 5 upscaler.
- Motion vector signs, camera delay, reversed depth and the sun's direction are measured in the game, not assumed.
- Overlay on Insert, safe mode on Shift+F6, four presets, 15 debug views, video memory limit.
- Setup with backup and manifest, entry in Windows' Apps list, uninstall that restores everything.
- The FrameWarp fork in this repository lets BeamRT's Ray Reconstruction calls pass, so either load order works with it.
