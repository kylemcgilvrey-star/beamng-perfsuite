# BeamNG Performance Suite

Hardware ray tracing (BeamRT), DLSS 5, up to 6x frame generation, Reflex, Frame Warp, level of detail and a stats overlay for BeamNG.drive, all in one
in-game **F3** menu. For BeamNG 0.41 and NVIDIA RTX cards. Works in single player, and with BeamMP on servers that hand out its mod.

### [Download the installer](https://github.com/kylemcgilvrey-star/beamng-perfsuite/releases/latest/download/BeamNG-Performance-Suite-Setup.exe)

![The mods hub](docs/setup.png)

## Install

1. Close BeamNG. If it's new on this PC, start it once first.
2. Run the installer and press **Install**. It finds the game, checks what is there, updates anything old and adds what's missing.
3. **DLSS 5:** the installer opens [Zip's mod](https://www.nexusmods.com/beamngdrive/mods/472?tab=files) and names the download for your card. Sign in to Nexus Mods (free) and
   press Manual download. The installer sees the finished download and adds it.
4. **Frame Warp:** add [THE FINALS](https://store.steampowered.com/app/2073850/) (free) to your Steam library, then scan the QR code with the Steam app on your phone. Only one 1 MB file
   is downloaded, not the game.
5. **Ray tracing** is installed along with the rest on RTX cards. In Options > Graphics set Lighting quality to Ultra, Screen-space reflections Off and Ambient occlusion Off or Low.
   Wrong file or folder? Press **Files** next to BeamRT in the installer and pick the right one.
6. Start BeamNG and press **F3**. **F4** switches Frame Warp on and off.

You can skip 3 and 4 and do them later. **Uninstall** in the same program puts back every file and game setting it replaced.

**"Windows protected your PC"?** The installer isn't signed yet, so Chrome and Windows warn about it. Only go on if you got it
from this page: in Chrome pick Keep, in Windows pick More info, then Run anyway. `SHA256.txt` next to it has its checksum.

## The mods hub

After installing, the same program is your hub: **BeamNG Mods Hub** in the Start menu.

- **Play:** start BeamNG or BeamMP, and pick a look (Performance, Balanced, Quality or Cinematic) before you go in.
- **My mods:** every mod in your mods folder with its version. Switch mods on and off, remove them (they go to the Recycle Bin), search, and save sets of mods to switch between. Drop a zip on the window to add it. Zips with programs in them are refused.
- **New mods:** finished downloads that are BeamNG mods show up there to install. Follow a mod's GitHub project to see its new releases, read what changed and install or update it. BeamNG's own mod site opens in your browser: the hub doesn't list its mods.
- **Sounds:** make an engine sound for every petrol car you drive. Pick one of five engines or set it up yourself, listen, and put it in the game. All of them are in the game then, and the F3 menu switches between them while you drive. Pops and bangs off the pedal, on upshifts and at the limiter come with it; how many and how loud is also in the F3 menu. Every sound is computed on your PC, nothing is recorded or taken from another game.
- **Engines:** five engines to fit to the game's petrol cars, one for each of the five sounds: a 5.0L race V8, an 8.2L big block, a 3.0L twin-turbo straight six, a 2.0L rally turbo four and a 5.2L V10. The hub fits them to the cars of your own game. In the game you pick one under Engine in the parts selector and build it up there: stroker and race blocks, heads and camshafts, intakes, superchargers and turbos, ECUs, flywheels and anti-lag. Boost, rev limit, idle, pops and launch control are under Tuning. Too much torque breaks a stock block.
- **Engine starts:** part of the F3 menu, under Engine start. How long an engine cranks, how fast the starter turns it and how it runs right after depend on its fuel system (injection, carburettor or diesel), its size, its temperature, the oil, the battery and how long the car has stood. Cars remember how warm you left them, and in free roam they arrive with the engine off. There you can also let a car stand overnight or make the map colder.
- **Settings:** the settings of the F3 menu, before the game starts. Save them to a file for a friend, or load theirs.
- **Multiplayer:** start BeamMP, start your own server, and choose which of your mods it hands out.

Mods and settings can only be changed there while the game is closed. The hub asks GitHub for releases and Steam for BeamNG's news while it's open. Nothing about you is sent.

## Multiplayer with BeamMP

Open **Multiplayer** in the hub. **Start BeamMP** there starts the game through BeamMP's own launcher, which you install from [beammp.com](https://beammp.com).

When you join a server, BeamMP switches off every mod the server doesn't hand out. That includes this suite, so on other people's servers ray tracing and the F3 menu are off. On your own server:

1. Under Multiplayer press **Pick server**, and pick `BeamMP-Server.exe`. It copies `beamrt.zip` and `beamng_perfsuite.zip` to the server's `Resources\Client` folder and
   keeps them up to date. For a server on another PC or a rented one, press **Save files** and copy them there yourself.
2. Restart the server.
3. Everyone who wants ray tracing runs this installer on their own PC, in the same version. The others get the two small files and see no difference.

After a session, the suite switches its mods on again for single player. If you closed the game while on the server, start it next time from the installer, or switch both on in the Mod Manager.
None of this has been tried on a real server yet.

## Which cards

| Card | What works |
| --- | --- |
| RTX 50 | Everything. Tested on an RTX 5070 |
| RTX 20, 30, 40, laptops, TITAN RTX, RTX workstation cards | Supported, but not yet tested on a real card. Ray tracing starts with the preset that suits the card, and DLSS with DLSS 4 on RTX 20 and 30. Zip's DLSS 5 and frame generation are experimental there and optional |
| Other cards | Not supported |

## Updates

The suite updates itself, from version 1.6.0 on. When the game starts, it asks GitHub whether there is a newer release, downloads
it and checks it against its checksum. It installs after you close the game, and keeps your settings. Nothing about you or your PC
is sent. F3, Help shows a waiting update and has the switch, *Automatic updates*. If Windows needs permission for the game folder,
it only tells you, and you open the installer yourself.

The installer also looks for a newer version of itself each time you open it. It shows the version of
every part, updates ReShade, the menu and the add-ons, removes older versions (FrameWarp for BeamNG, Reflex2Warp) and keeps your
settings. When Zip releases a new version, download it and open the installer: it sees it.
## What is in here

| Folder | Part |
| --- | --- |
| `mod/` | The F3 menu, overlay, LOD and camera feed (BeamNG Lua) |
| `native/suite/` | ReShade add-on: Reflex, PC latency, GPU, VRAM (C++) |
| `native/framewarp/` | Frame Warp, a fork of [Reflex2Warp](https://github.com/JeanueOW/reflex2warp) by JeanueOW (MIT) |
| `installer/` | The installer (.NET Framework 4.8) |
| `beamrt/` | [BeamRT](beamrt/README.md): hardware ray tracing and the DLSS 4.5 model. The installer includes it; its settings are in the F3 menu |
| `tests/`, `native/tests/`, `tools/` | Tests and build scripts |

GitHub Actions builds and tests every part on every push. See `docs/PLAN.md` (design), `docs/STATUS.md` (what works) and
`docs/SIGNING.md` (code signing).

Nothing from NVIDIA or Zip is included. The installer gets NVIDIA's `nvngx_latewarp.dll` from the user's own Steam library,
ReShade from reshade.me and the C++ runtime from Microsoft, and checks every download by SHA-256 or NVIDIA's signature.
