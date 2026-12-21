# Status, December 21, 2026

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

## Found on the way

- **BeamNG screenshots stop frame gen.** Each one leaves a frame in the queue of Zip's mod; the sixth in a session stops frame
  generation. The menu shows this and has a button that starts it again. Zip's files are left alone.
- **Reflex and frame gen.** Zip's mod only runs Reflex while frame gen is on. Without it the suite times the frames itself.
- **Terrain detail** (`$pref::Terrain::lodScale`) no longer changes anything in 0.41, so there is no slider for it. Object detail,
  grass distance, grass density and draw distance were each seen to change the picture.
- **A rare GPU hang** when frame gen was switched from off to 6x with Frame Warp on: twice in about 40 switches. Not
  reproduced on purpose, cause not proven. Windows' log has the same driver resets from before this version (December 15, 17
  and 19). As a precaution Frame Warp now pauses for two seconds around every switch.

## Not tested

- The Steam sign-in by QR code (needs the owner's phone).
- Installing Zip's real download with "Add DLSS 5": his zip wasn't on the PC, so a stand-in with the same layout was used.
- A BeamMP server. The switch-off is covered by the automatic tests only.
- A controller. The warp uses the game's camera, so it doesn't know which device turned it.
- Which DLSS 5 style is which was worked out by comparing pictures: 0 Default, 1 Natural, 2 Cinematic. NVIDIA's labels aren't in the files.