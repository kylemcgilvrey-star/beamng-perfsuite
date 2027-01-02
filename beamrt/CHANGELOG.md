# Changelog

## 0.8.1

- Tunnels: the game script looks upwards with nine rays, one a frame, and tells the add-on when the map is above on all sides (flag 16). There the sun has no rays, and only half of the game's flat light is replaced. Without that word, a traced sun shadow needs sunshine next to it.
- By day and in tunnels a path can't bring more than 2.5 times what the surroundings gathered, or 1.2 times the game's ambient light. At night lamps shine as before.
- On open, even surfaces the indirect light is the average of whole tiles over some 30 pixels. Detail stays where things are close.
- Around a moving car the gathered light goes along with the car. It was kept for one to two frames there, in a box of several metres.
- Lamps out of the picture, known as coarse discs only, no longer glare in mirror images by day.
- Self-test part 23: a tunnel with small lamps, slow, at 60 km/h and standing.
- Tested automatically only.

## 0.8.0

- A clean-up of its own (`clean.hlsl`) in place of Ray Reconstruction. Automatic uses it on RTX 20 and 30 cards, where NVIDIA's guide gives 4.8 ms at 1920x1080 on an RTX 2080 Ti, and wherever Ray Reconstruction can't run. It gathers how the new light differs from the game's, over time and over the surface around, so textures stay untouched. On RTX 40 and 50 Ray Reconstruction stays. How long it takes on a real card isn't measured yet: the log says so every minute.
- `rayReconstruction` became `denoiser`: 0 automatic, 1 Ray Reconstruction, 2 built in. Who had switched it off gets the built-in one. "Show the undenoised light" is gone.
- An untouched preset from before 0.8.0 that is meant for faster cards changes once to the one for the card.
- The time limit has two more steps: a coarser screen mesh and fewer rebuilds of the surroundings, which cost the same however few rays there are.
- Scenery in shade is lit by a factor, like cabins since 0.4.8, so Ray Reconstruction no longer wipes the stones out of a road.
- No stand-in floor for vehicles up to 1.5 m wide that are higher than wide. Foliage keeps at least 65% of the game's ambient light.
- Mirror images of things out of view have softer edges between the remembered patches.
- The log's line every minute splits the time: shapes, shadows and reflections, indirect light, clean-up.
- Tested automatically only.

## 0.7.3

- Ray tracing starts on PCs with Zip's DLSS 5 download for RTX 20 to 40 cards. Its `winmm.dll` hooks NGX with a two-byte jump that MinHook can't move (`MH_ERROR_UNSUPPORTED_FUNCTION`), and BeamRT gave up. Now it hooks the function that jump leads to, so both get every call.
- When NGX can't be hooked or no upscaler runs, the menu says so instead of "Starting" for good.
- Quitting the game no longer ends with an error over a thread that was still registered.
- One log for the whole start of the game. Each time ReShade loaded the add-on again, the log of that load could get lost.
- Tested automatically only.

## 0.7.2

- Switched off, ray tracing costs the game nothing any more: the add-on stops listening to the game's barriers, and the game script stops collecting cars and lamps and sending them.
- *DLSS 4.5* takes NVIDIA's own model for each mode: K for DLAA, Quality and Balanced, M for Performance, L for Ultra Performance. It used the slower M for all but Ultra Performance. M and L can still be picked for every mode.
- Empty entries are no longer put in the list of ray traced things. Microsoft's software renderer could crash over them.

## 0.7.1

- Ray tracing also rests in the split screen of other versions of the game, and goes on when all players share one picture.

## 0.7.0

- No second shadow behind cars and bikes in the shade of trees. There nothing around is brighter, so the road was taken for a sunny one and got a traced sun shadow, up to 2 m long. Now a ray looks whether something large is in the sun's way first, and what a vehicle blocks only counts in the last 15 cm, where it touches the road. The rest of its shadow is in the game's shadow maps.
- Motorbikes no longer get the plate that stands in for a car's underside, and are remembered in finer pieces.
- Broad leaves are recognised as foliage, too, at any resolution, and share their light like fine ones. They were treated as solid and flickered as they swayed.
- All scenery whose light is calm keeps the game's own pixels: its light no longer passes through Ray Reconstruction, which smeared leaves in the wind. What still does: cars, mirror images, edges of traced shadows, the space under cars and places that have just come into view.
- No white dots where light comes through a small bright gap: the glare around the sun counts for three times the average sky at most, and one path for six times.
- New self-test scene (part 20): a bike on a jungle road. Against 0.6.0, change from frame to frame went from 0.043 to 0.010 on leaves and from 0.021 to 0.006 on the road; the road behind the bike went from 0.40 to 0.98 of the brightness beside it. Rays and light took 10 to 20% less time in part 19 in the software renderer, which says nothing exact about an RTX card.
- New debug view 16: what goes past Ray Reconstruction.
- Tested automatically only.

## 0.6.0

- No more static on trees, grass and far hills. There, every frame shows another leaf in the same pixel, so 0.5.0 never found the light a pixel had gathered and started again each time. In such places, light is now gathered for blocks of 8 x 8 pixels over up to 30 frames, apart for what is in front and what is behind it. In a new test scene with trees and hills (part 19), the noise of a single frame before Ray Reconstruction went from 0.17 to 0.005 on leaves and from 0.04 to 0.005 far away, with the brightness within 1% of the game's.
- Leaves and far scenery keep the game's own texture: their light no longer passes through Ray Reconstruction, which blurred them because the game gives no motion for leaves in the wind. Traced contact shadows are left out there; the game's own shadows stay. Walls, trunks and roads keep all of it, also far away (part 15).
- Fewer rays: one in four for light among leaves and far away, none for shadows there. Open ground with enough light gathered gets a ray every other time. In the software renderer the ray work in the new scene, standing still, takes 12 to 15% less time. That says nothing exact about an RTX card.
- Video memory for ray tracing stays the same: 302 MB at 1707x960 in the software renderer, 301 MB before.
- Tested automatically only.

## 0.5.0

- Far less grain. Version 0.4.8 traced light for every second pixel like a chessboard and gave the others a copy of one noisy neighbour, which NVIDIA's guide for Ray Reconstruction advises against. Now every pixel keeps the light of its last 16 samples, found again by its motion, and uses what eight places near it on the same surface have gathered. How far away those lie follows from what is around, so contact shadows stay sharp. Ray Reconstruction is still the only denoiser. Grain of a single frame before it, in the self-test: 0.050 to 0.020 while driving (new part 18), 0.037 to 0.024 in the cabin. Under a car a pixel's change from frame to frame went from 0.607 to 0.067.
- The soft layer of paint under a clear coat no longer gets its rays by chance: it is lit by the light gathered around it. All reflection rays follow the sharp layer. Dull plastic does without reflection rays (*Roughest surface that reflects* is 0.4 in Quality).
- No sparkling dots along the foot of walls: the direction of a surface was wrong in the last row of pixels before a corner.
- The road behind a moving car isn't left dark: around moving cars, light of earlier frames isn't used (part 18).
- Fewer rays: one pixel in four has its turn in a frame, in an order without a pattern. In the software renderer the whole frame of ray tracing took 16% less time outside and 34% less in the cabin, the light and reflection rays alone 40 to 50% less. That says nothing exact about an RTX card.
- Less video memory, without Ray Reconstruction's own: 747 to 460 MB at 2560x1440, 389 to 301 MB at 1707x960 (DLSS Quality on a 1440p screen). No copy of the game's colour, packed materials and light, and textures that are used twice in a frame. Above 1080 lines the screen mesh keeps the detail it has at 1080. Measured in the software renderer; an RTX card needs other sizes for its ray tracing structures. The log now says how much is used and for what.
- Settings from older versions get the new sampling; all other choices stay.
- Tested automatically only.

## 0.4.8

- Interiors keep their detail. Ray Reconstruction turned the pattern of seats, stitching and switches into flat colour. On car surfaces without clear coat, the traced light is now put under the game's own picture of the surface, so its texture stays as sharp as the game draws it. In the self-test 96% of a fine cloth pattern is left (part 17). Cabins are also less dark, 70% of the game's brightness instead of 50%, and round trim no longer shows facets when the game gives no normals.
- Faster. Light on open ground is traced for every second pixel in turns up to about 65 m (beyond that every pixel, or far contact shadows would fade), places in shade under an open sky get one ray instead of four, and rays inside a car are halved once a pixel has some history. The table of remembered surroundings is updated in parts, one per frame, where all of it at once was a hitch. In a software renderer the ray work took 56% less time inside a car and about the same in a sunny street; that says nothing exact about an RTX card.
- The time limit for the rays reacts sooner, and is lower while the game runs below 60 fps.
- The Lua part no longer does its reading, lamp search and questions to cars in the same frame. A car gets its script once instead of four times a second.
- Once a minute the log has a line with the frame rate, the longest frame, the number of stutters and the cost of the rays.
- Tested automatically only.

## 0.4.7

- A clean picture from the driver's seat. Inside a car nearly all light comes through a few windows, so most rays found nothing and the dashboard was covered in grain that smeared as it moved. While the camera is in the car, each pixel now also uses the light it gathered over up to 12 frames, dark parts of the cabin get more rays, and the cabin is remembered in 5 cm pieces instead of 12 cm.
- Only frames of the same pixel are combined, nothing is blurred across the picture. Ray Reconstruction is still the only denoiser.
- Trim close to the camera no longer gets the clear coat meant for the paint outside.
- In a new test scene (part 17, a closed cabin with a sunlit world outside) the grain of a single frame went from 0.243 to 0.057. It costs more rays inside cars and about 25 MB of video memory; how much speed on an RTX card hasn't been measured. Tested automatically only.

## 0.4.6

- Brightness holds still while driving. After every stutter of more than half a second, and whenever the game restarted its picture, BeamRT forgot the sky and the scenery seen so far: places in shade flashed 36% brighter for a frame and settled at another brightness (measured in the self-test, part 16; now under 1%). They are kept now, except for a new map or a jump in the time of day.
- Sky seen for the first time comes in over a third of a second.
- A camera packet that comes late or not at all no longer switches ray tracing off for a frame or uses an old camera: BeamRT waits up to 1.5 ms, then goes on as the camera moved. Files are read and written on a thread of their own, so a virus scanner can't hold the camera up.
- Short of video memory: the last step no longer halves the range of remembered scenery. It saved no memory and changed the reflections.
- The log says when and why the picture restarted, and how many camera packets came late.
- Tested automatically only.

## 0.4.5

- Looks the same farther away. Contact shadows from the sun faded out at 15 to 30 m on a flat road (since 0.4.3), and traced light between 80 and 160 m, so both came into view while driving up to things. Contact shadows now reach well over 100 m where the ground is seen at an angle, fade slowly between about 20 and 65 m on a flat road, and get longer with distance; traced light reaches 240 m in full and ends at 480 m (Quality), with slower changes in between. Other presets grew as well.
- Reflections remember more of the scenery: finer pieces, and 600 m instead of 400 m in Quality.
- Saved settings: distances that were still a preset's own are raised, values you chose stay.
- More pixels are traced, so it costs some speed; how much on an RTX card hasn't been measured. Measured in a new test scene with one block at 15 to 180 m. Tested automatically only.

## 0.4.4

- A black rectangle on the ground around a car. A plate stands in for the underside of cars, which is hardly ever seen, and it filled the open space of karts and crawlers as well. It is left out now where the picture, seen from above, shows something behind it, and rays to the sun ignore it: the game's shadow has the real shape.
- The road inside a car's box, under it and 12 cm around it, was remembered as a part of the car and carried along. It counts as road again.
- In a new test scene with a moving kart, the ground in its gaps had 8% of its light left and now has 94%. Under a closed car it is as dark as before. Reported from the game; tested automatically only.

## 0.4.3

- Dark, bluish patches with speckled edges inside the game's own shadows, moving with the camera. The sun rays only know the sides of things that are in view, so their long shadows had holes, and where the game had a shadow already it was darkened again. The traced sun shadows now add contact and fine detail up to 2 m from what casts them (`sunShadowReach`), fade out smoothly beyond, and leave places alone that the game has in shade, told by sunlit ground next to them. Long shadows are the game's own.
- No traced sun shadows where light only grazes a surface or the screen's triangles are too coarse for it. There the surface shaded itself, differently every frame.
- In a new test scene (low sun, rough ground, driving past a car, posts and a wall) wrongly darkened places went from 2.9% of the picture to 0.03%, and the change between frames to an eighth. Tested automatically only.

## 0.4.2

- Flickering shadows on trees, grass and bushes. The sun and lamp shadows are traced against triangles made from the picture, and between leaves these are different ones every frame. Places where the picture is broken up like that now keep the game's own shadows; solid things keep the traced ones. In a test scene with plants in the wind the change from frame to frame went from 0.024 to 0.0003. Tested automatically only.

## 0.4.1

- Rests in BeamNG's split screen and says so. Until now it would have used the wrong camera there. Tested automatically only.

## 0.4.0

- Sun shadows are traced against the screen's triangles alone, without the shader in between, and car lookups stop at the last car in view. Less work per ray with the same picture; what it saves on an RTX card hasn't been measured.
- The time limit for rays has a fourth step: reflections at half resolution, after everything else has been lowered.
- Off for about 600 frames (safe mode, menus, a server without the mod): the video memory goes back to the game. Also when there wasn't enough of it.
- First start: the preset follows the card and its memory. Settings that are already there stay. Cards with more than 12 GB may use 85% of their memory unless a limit was set.
- Tested automatically only.

## 0.3.4

- Works on BeamMP servers that hand out `beamrt.zip`. On all others it stays off, because BeamMP switches off mods the server doesn't provide. Tested automatically only.

## 0.3.3

- No more whitish film on black parts: spare tyres, flares, roll cages, bumpers. Everything above a car's sills was taken for clear-coated paint and got a sky reflection the game doesn't show there. A part now only counts as coated where the game's own picture is bright enough for that reflection. In the self-test, matte black under an evening sky came out 10 to 30 times too bright and is now within 20%; gloss paint next to it keeps its coat. Reported from the game with a picture; not yet confirmed there.
- Offset wheels, as on rock crawlers: the tyre's place comes from its own nodes instead of the axle's, where the game gives them.

## 0.3.2

- Setup no longer stops with "A drive with the name 'F' does not exist" when Steam's list names a drive that isn't connected any more. Reported from a user's PC.

## 0.3.1

- The Ray Reconstruction file (`nvngx_dlssd.dll`) can be picked: Files in the suite's setup, or `beamrt-setup.ps1 -SetRr`. The pick stays through updates.
- The search for it no longer stops after 25 seconds without a word, and also looks at Epic, Xbox, GOG, EA and Ubisoft games, Downloads and the desktop. NVIDIA's development build is only used when there is nothing else.
- With several copies of BeamNG, the one Steam knows is used, not a folder left behind in another library.
- If the game's settings folder moved, BeamRT's game mod moves along. Before, it stayed in the old one.

## 0.3.0

Less work for the card, less grain, and it recovers by itself. Measured in the self-test scenes only; the speed on an RTX card has not been measured.

- The last bounce of the global illumination isn't traced any more. It uses the light of earlier frames, kept per pixel and per remembered surface. Two bounces now take one ray instead of two, and the light still matches a reference with six bounces: within 10% under a car, 2% on open road. Performance gets a second bounce, Cinematic a third.
- The rays of one pixel are spread evenly instead of at random. Grain under the car is 5% lower than in 0.2.3, with fewer rays.
- The shapes of other cars are rebuilt every fourth frame instead of every frame. Your own car stays at every frame. The remembered world is only gone through when its shapes are rebuilt.
- A time limit for the rays (`rayBudgetMs`: Quality 10, Balanced 6, Performance 4, Cinematic none). Over it, dark places get fewer rays first, then GI goes to half resolution. It comes back slowly. Reflections are never reduced.
- The video memory check no longer goes through every graphics mod twice a second.
- If Ray Reconstruction or a frame fails, BeamRT tries again after 5, 15, 45 and 135 seconds instead of staying off. If Windows stops the graphics card, the log says so with the cause and BeamRT keeps still.
- Installed by the Performance Suite's setup from 1.4.0 on. `BeamRT-Setup.exe` still exists.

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
