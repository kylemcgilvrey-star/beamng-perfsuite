# Builds and tests the add-ons into out\. Every outside source is pinned to a commit.
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
function Get-Source($dir, $url, $commit, $sparse) {
    git init -q $dir
    git -C $dir remote add origin $url
    if ($sparse) { git -C $dir sparse-checkout set $sparse }
    git -C $dir fetch -q --depth 1 --filter=blob:none origin $commit
    git -C $dir checkout -q FETCH_HEAD
    "$dir $(git -C $dir rev-parse HEAD)"
}
Get-Source native/deps/nvapi https://github.com/NVIDIA/nvapi.git main
Get-Source native/framewarp/deps/minhook https://github.com/TsudaKageyu/minhook.git 6c159f4e551edaff1bc00b4dd267fa53bfabca74
Get-Source native/framewarp/deps/Streamline https://github.com/NVIDIA-RTX/Streamline.git refs/tags/v2.12.0 external/ngx-sdk/include
$version = (Get-Content VERSION -Raw).Trim()
cmake -S native -B build -A x64 "-DPFS_VERSION=$version"
cmake --build build --config Release --parallel --target BNGPerfSuite BNGFrameWarp BNGFrameWarp_input native_tests check_frame_generation check_shaders check_composite
New-Item -ItemType Directory -Force out | Out-Null
Copy-Item build/Release/BNGPerfSuite.addon64, build/framewarp/Release/BNGFrameWarp.addon64, build/framewarp/Release/BNGFrameWarp_input.exe out/
Copy-Item native/framewarp/LICENSE out/BNGFrameWarp-LICENSE.txt
Copy-Item native/framewarp/THIRD_PARTY_NOTICES.md out/BNGFrameWarp-THIRD_PARTY_NOTICES.md
& ./build/Release/native_tests.exe
$PSNativeCommandUseErrorActionPreference = $false
$bad = @()
foreach ($t in Get-ChildItem build -Recurse -Filter 'check_*.exe') {
    "== $($t.Name)"
    Push-Location native/framewarp
    & $t.FullName 2>&1 | Select-Object -Last 25
    if ($LASTEXITCODE) { $bad += "$($t.Name) exited $LASTEXITCODE" }
    Pop-Location
}
if ($bad) { throw ($bad -join '; ') }
