# Putting a mod in everyone's hub

The hub's page **From the maker** shows the mods of the GitHub account `kylemcgilvrey-star`. No list has to be edited.

## The karts, and cars

The karts live in this repository, under `karts/`. `python tools/publish_kart.py add kyle_gokart.zip 11.0 --notes "- What changed"` puts
a new version in. Commit it; it goes out to everyone once it is on `main`. Mods with a repository of their own work as below.

Each car in the mod's `vehicles/` folder has a card of its own, with the name and text of its `info.json`.

Cars go the same way: `python tools/publish_kart.py add my_car.zip 1.0 --name "My car" --notes "- First version"`. The zip's name stays the
same for every version, since the hub recognises an installed mod by it, also one that was put in the mods folder by hand. The folder in
`vehicles/` may have another name. This repository is public, on every branch: what is committed here can be downloaded by
anyone, before it is on `main` too. So only add a car whose model, textures and sounds may be passed on.

## Engine Lab

The app lives under `enginelab/`. Raise `version` in its `package.json`, say what's new in `enginelab/hub.json`, and once that is on `main`
the *Engine Lab* workflow builds, installs and tries it, then publishes it under the release `apps`. The hub's card and its *Engine Lab* page say
Install, Update or Open. Nobody's Engine Lab is updated without a click.

## A new mod

1. Make a **public** repository. Either start its name with `beamng-` (like `beamng-trail-truck`), or give it any name and add the
   topic `beamng-mod` (the gear next to *About* on its GitHub page). Its description is the text in the hub.
2. In the repository, open **Releases**, then **Draft a new release**. Type a tag like `v1.0`, write what the mod does, and drop
   the mod's `.zip` into the files. Drop a `.png` or `.jpg` in too: the hub shows it as the mod's picture.
3. **Publish release.**

## An update

Publish another release in the same repository with a higher tag (`v1.1`) and the new zip. Whoever installed the mod from the hub
gets it by itself while their game is closed, unless they switched that off. Everyone else sees it on the page.

Attach one zip. With several, the hub offers each of them, and updates by itself only if it can tell by the name which one follows.
Zips with programs in them (`.exe`, `.dll` and so on) are refused. A release marked as *pre-release* isn't offered as an update.

## How fast

Open hubs see a new release within about a minute, and a new repository or kart within about three minutes, a bit longer with many mods.
A closed hub sees it the next time it opens.

## Names, and mods that aren't on GitHub

`hub/catalog.json` on `main` is optional and can change what the page shows:

```json
"maker": {
  "name": "The name above the page",
  "hide": ["beamng-framewarp"],
  "mods": [
    { "repo": "kylemcgilvrey-star/beamng-trail-truck", "name": "Another name", "about": "Another text" },
    { "link": "https://www.beamng.com/resources/...", "name": "A mod on BeamNG's site", "about": "Opens in the browser" }
  ]
}
```
