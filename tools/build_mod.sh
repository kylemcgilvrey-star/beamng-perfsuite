#!/usr/bin/env bash
# Tests the Lua mod and packs out/beamng_perfsuite.zip.
set -euo pipefail
sudo apt-get update -qq || true
sudo apt-get install -y -qq luajit zip > /dev/null
for f in $(find mod tests installer/data -name '*.lua'); do luajit -bl "$f" > /dev/null; done
luajit tests/run_tests.lua mod
luajit tests/sound_tests.lua
luajit tests/cold_tests.lua
luajit tests/wheel_tests.lua
luajit tests/tire_tests.lua
luajit tests/enginelab_tests.lua enginelab/src/game/script.js
version=$(tr -d '\r\n' < VERSION)
mkdir -p out build && cp tools/beamctl.ps1 tools/beamctl.cmd out/ && sed -i 's/\r*$/\r/' out/beamctl.*
mkdir -p build && cp -r mod build/
grep -rl '@VERSION@' build/mod | xargs sed -i "s/@VERSION@/$version/g"
(cd build/mod && zip -q -X -r ../../out/beamng_perfsuite.zip .)
