# Working on the hub

Several sessions build features here at the same time. A push to `main` with a new number in `VERSION` publishes a release, and every installed copy updates to it by itself. So:

- **Start from `main`, and merge `main` again before a pull request is merged.** A release holds only what is in `main`. 1.13.0 went out without a fix that was ready on another branch.
- **Look at the other open work first:** `git fetch origin`, then `git branch -r --no-merged origin/main`. If a branch has finished work for users, say so in the pull request.
- **Take the version number last.** Use the next number above the newest release and above `VERSION` on every open branch. The updater ignores a lower number, and setup refuses to install over a higher one. BeamRT has its own number in `beamrt/VERSION`.
- **Test builds:** run the *Build* workflow on your branch. A test build with a lower number than the newest release is replaced by that release as soon as the updater runs.
- **Pull requests go to `main`,** not to another feature branch, unless they can't work without it.
- **Publishing is the owner's decision.** Don't merge a new `VERSION` into `main` without their go-ahead.
- In `docs/STATUS.md`, say what was only tested automatically and what was seen in the game.
