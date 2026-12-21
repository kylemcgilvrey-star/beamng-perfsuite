#!/usr/bin/env bash
# 'dev-build' always holds the newest build. A new number in VERSION also makes a normal release, which the installer's update check sees.
set -euo pipefail
version=$(tr -d '\r\n' < VERSION)
files=$(find dist -type f)
gh release view dev-build > /dev/null 2>&1 || gh release create dev-build --prerelease --title 'Newest build (for testing)' --notes 'Rebuilt on every push.' --target "$GITHUB_SHA"
gh release upload dev-build $files --clobber
gh release edit dev-build --prerelease --notes "Commit $GITHUB_SHA" > /dev/null
[ -f RELEASE ] || exit 0   # a file named RELEASE marks the version as tested and ready
gh release view "v$version" > /dev/null 2>&1 && exit 0
gh release create "v$version" dist/installer/* --title "BeamNG Performance Suite $version" --notes-file RELEASE --target "$GITHUB_SHA"
