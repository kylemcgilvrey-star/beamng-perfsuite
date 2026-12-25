# Fetches the pinned sources, builds BeamRT in Debug and RelWithDebInfo and runs every test into beamrt\out\.
# Needs Visual Studio 2022 with C++, CMake, Git and Python. -Warp: run the self-tests on Microsoft's software renderer (no RTX card needed).
param([switch]$Warp, [string]$Only = '', [string]$Defines = '', [string]$Tests = '')
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."
function Get-Source($dir, $url, $commit, $sparse) {
    if (Test-Path "$dir/.git") { return }
    git init -q $dir
    git -C $dir remote add origin $url
    if ($sparse) { git -C $dir sparse-checkout set $sparse }
    git -C $dir fetch -q --depth 1 --filter=blob:none origin $commit
    git -C $dir checkout -q FETCH_HEAD
    if ($LASTEXITCODE) { throw "$url could not be fetched" }
}
function Get-Zip($dir, $url, $sha) {
    if (Test-Path $dir) { return }
    $zip = "$env:TEMP\$([guid]::NewGuid()).zip"
    Invoke-WebRequest $url -OutFile $zip -UseBasicParsing
    if ((Get-FileHash $zip).Hash -ne $sha) { throw "$url doesn't have the expected contents" }
    Expand-Archive $zip $dir
    Remove-Item $zip
}
Get-Source deps/minhook https://github.com/TsudaKageyu/minhook.git 6c159f4e551edaff1bc00b4dd267fa53bfabca74
Get-Source deps/Streamline https://github.com/NVIDIA-RTX/Streamline.git refs/tags/v2.12.0 external/ngx-sdk/include
Get-Zip deps/dxc https://github.com/microsoft/DirectXShaderCompiler/releases/download/v1.8.2505.1/dxc_2025_07_14.zip 9AD895A6B039E3A8F8C22A1009F866800B840A74B50DB9218D13319E215EA8A4
cmake -S . -B build -A x64 "-DBRT_DEFINES=$Defines"
if ($LASTEXITCODE) { exit 1 }
foreach ($config in 'RelWithDebInfo', 'Debug') {
    if ($Only -and $config -ne $Only) { continue }
    New-Item -ItemType Directory -Force out/$config | Out-Null
    cmake --build build --config $config --parallel 2>&1 | Tee-Object out/build-$config.txt
    if ($LASTEXITCODE) {
        $e = Select-String out/build-$config.txt -Pattern 'error' | ForEach-Object { $_.Line.Trim() -replace '^.*beamrt\\', '' } | Select-Object -Unique -First 30
        "::error::" + ($e -join '%0A')
        exit 1
    }
    Copy-Item build/$config/BeamRT.addon64, build/$config/BeamRT.pdb, build/$config/beamrt_selftest.exe, build/$config/beamrt_hooktest.exe, build/$config/_nvngx.dll out/$config/
}
$dir = "out/$(if ($Only) { $Only } else { 'RelWithDebInfo' })"
if ($Warp) {
    Get-Zip deps/warp https://api.nuget.org/v3-flatcontainer/microsoft.direct3d.warp/1.0.23/microsoft.direct3d.warp.1.0.23.nupkg 700769C2BEEEA43561F0A0E4337532FBD712BE37DB8A005AB72F17823F34F3F5
    Copy-Item deps/warp/build/native/bin/x64/d3d10warp.dll $dir/
}
$flag = if ($Warp) { '--warp' } else { '' }
$bad = @()
$t = & "build/$(if ($Only) { $Only } else { 'RelWithDebInfo' })/core_tests.exe" presets 2>&1
$t | Select-Object -Last 3
if ($LASTEXITCODE) { $bad += "core tests: " + (($t | Where-Object { "$_" -match 'FAIL' }) -join '%0A') }
# The parts don't depend on each other. Two at a time, so they don't starve one another.
$jobs = @(@{ n = 'hooktest'; e = 'beamrt_hooktest.exe'; a = "$flag" }) + (1..12 | ForEach-Object { @{ n = "selftest $_"; e = 'beamrt_selftest.exe'; a = "pictures $flag --part $_" } })
if ($Tests) { $jobs = $jobs | Where-Object { $_.n -match $Tests } }
New-Item -ItemType Directory -Force "$dir/pictures" | Out-Null
New-Item -ItemType Directory -Force "$dir/presets" | Out-Null
Copy-Item presets/*.json "$dir/presets"   # parts 6 to 12 test the Quality preset as shipped
$results = $jobs | ForEach-Object -ThrottleLimit 2 -Parallel {
    $log = "$using:dir/$($_.n -replace ' ', '').txt"
    $at = Get-Date
    $p = Start-Process "$using:dir/$($_.e)" -ArgumentList ($_.a + ' ') -WorkingDirectory $using:dir -PassThru -NoNewWindow -RedirectStandardOutput $log
    $null = $p.Handle
    if (-not $p.WaitForExit(600000)) { $p.Kill(); Add-Content $log 'FAIL timed out after 10 minutes' ; $code = 1 } else { $code = $p.ExitCode }
    [pscustomobject]@{ name = $_.n; code = $code; log = $log; time = [int]((Get-Date) - $at).TotalSeconds }
}
foreach ($r in $results) {
    "== $($r.name): exit code $($r.code), $($r.time) s"
    $text = Get-Content $r.log
    $text
    if ($r.code) { $bad += "$($r.name) (exit code $($r.code)): " + (($text | Where-Object { $_ -match 'FAIL|record:' }) -join '%0A') }
}
if ($bad) { "::error::" + ($bad -join '%0A'); exit 1 }
