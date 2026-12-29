# Installs into made-up game folders and takes it back again. Usage: pwsh tests/installer_tests.ps1
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $PSScriptRoot
$engine = Join-Path $here 'installer/beamrt-setup.ps1'
$shell = (Get-Process -Id $PID).Path
$root = Join-Path ([IO.Path]::GetTempPath()) "beamrt-test-$([guid]::NewGuid().ToString('N'))"
$script:ok = 0; $script:bad = 0
function Check($cond, $what) { if ($cond) { $script:ok++ } else { $script:bad++; "FAIL: $what" } }
function Put($file, $text) { [void](New-Item -ItemType Directory -Force (Split-Path -Parent $file)); [IO.File]::WriteAllText($file, $text) }
function Snapshot($dir) { $r = @{}; Get-ChildItem $dir -Recurse -File | Where-Object { $_.FullName -notmatch 'BeamRT_backup' } | ForEach-Object { $r[$_.FullName.Substring($dir.Length)] = (Get-FileHash $_.FullName).Hash }; $r }
function Same($a, $b) { $d = @(); foreach ($k in $a.Keys) { if ($a[$k] -ne $b[$k]) { $d += "changed or gone: $k" } }; foreach ($k in $b.Keys) { if (-not $a.ContainsKey($k)) { $d += "new: $k" } }; $d }

$pay = "$root/payload"
foreach ($f in 'BeamRT.addon64', 'beamrt.zip', 'THIRD_PARTY.md', 'README.md', 'presets/Quality.json', 'presets/Balanced.json') { Put "$pay/$f" "v1 $f" }
Put "$pay/VERSION" '0.1.0'
Copy-Item $engine, (Join-Path $here 'installer/Uninstall-BeamRT.cmd') $pay
$rs = "$root/ReShade64.dll"; Put $rs 'RESHADE new'

function New-Game($name) {
    $lib = "$root/$name/lib with space"
    $bin = "$lib/steamapps/common/BeamNG.drive/Bin64"
    Put "$bin/BeamNG.drive.x64.exe" 'game'
    Put "$root/$name/steam/steamapps/libraryfolders.vdf" "`"libraryfolders`" { `"0`" { `"path`" `"Q:\\SteamLibrary`" } `"1`" { `"path`" `"$($lib -replace '\\', '\\')`" } }"
    Put "$root/$name/user/current/settings/settings.json" '{"GraphicSSR":true}'
    Put "$lib/steamapps/common/BeamNG.drive/startup.ini" "[filesystem]`nUserPath = $root/$name/user`n"
    [pscustomobject]@{ steam = "$root/$name/steam"; lib = $lib; bin = (Resolve-Path $bin).ProviderPath; user = (Resolve-Path "$root/$name/user/current").ProviderPath; all = (Resolve-Path "$root/$name").ProviderPath }
}
function Run($g, [string[]]$more) {
    $env:BEAMRT_TEST_STEAM = $g.steam
    $script:out = (& $shell -NoProfile -ExecutionPolicy Bypass -File $engine @more 2>&1 | Out-String)
    $LASTEXITCODE
}
$in = '-Install', '-Payload', $pay, '-ReShadeDll', $rs

# The user's PC: Zip's DLSS 5 mod, ReShade, FrameWarp, the suite.
$g = New-Game 'full'
$b = $g.bin
foreach ($f in 'version.dll', 'BeamNGNative.dll', 'nvngx_dlss.dll', 'nvngx_dlssnr.dll', 'BeamNGNative/streamline/sl.interposer.dll', 'BeamNGNative/streamline/nvngx_dlssg.dll', 'BeamNGNative/streamline/nvngx_dlss.dll', 'BNGFrameWarp.addon64', 'BNGPerfSuite.addon64', 'BNGFrameWarp.ini') { Put "$b/$f" "user's $f" }
Put "$b/dxgi.dll" 'RESHADE theirs'; Put "$b/ReShade.ini" '[ADDON]'
Put "$($g.lib)/steamapps/common/Other Game/bin/nvngx_dlssd.dll" 'NVIDIA-SIGNED rr'
Put "$($g.lib)/steamapps/common/Bad Game/nvngx_dlssd.dll" 'unsigned'
$before = Snapshot $g.all
Check ((Run $g $in) -eq 0) "install: $out"
$after = Snapshot $g.all
Check (-not (Same $before $after | Where-Object { $_ -match 'changed' })) "no file of the DLSS 5 mod, ReShade or FrameWarp changes: $(Same $before $after)"
foreach ($f in 'BeamRT.addon64', 'BeamRT/presets/Quality.json', 'BeamRT/manifest.json', 'BeamRT/install.log', 'Uninstall-BeamRT.cmd', 'BeamRT/beamrt-setup.ps1', 'nvngx_dlssd.dll', 'BeamNGNative/streamline/nvngx_dlssd.dll') { Check (Test-Path "$b/$f") "$f is there" }
Check ([IO.File]::ReadAllText("$b/nvngx_dlssd.dll") -match 'NVIDIA-SIGNED') 'only a file signed by NVIDIA is used'
Check (Test-Path "$($g.user)/mods/beamrt.zip") 'the game mod is in the user folder from startup.ini'
Check ($out -match 'BNGFrameWarp.addon64' -and $out -match 'both installed' -and $out -match 'Screen-space reflections') 'the mods, the frame generation warning and the settings card are shown'
Check (@(Get-ChildItem "$b/BeamRT_backup" -Recurse -Filter manifest.json).Count -eq 1 -and @(Get-ChildItem "$b/BeamRT_backup" -Recurse -Filter ReShade.ini).Count -eq 1) 'backup folder with manifest and ini copies'
# Running it leaves files; then an update, then away.
foreach ($f in "$b/BeamRT/active.json", "$b/BeamRT/calibration.json", "$b/beamrt.log", "$($g.user)/beamrt.log", "$($g.user)/settings/beamrt/status.json", "$($g.user)/settings/beamrt/request.json") { Put $f 'x' }
Put "$pay/BeamRT.addon64" 'v2'
Check ((Run $g $in) -eq 0 -and [IO.File]::ReadAllText("$b/BeamRT.addon64") -eq 'v2') "an update replaces its own files: $out"
Check ((Run $g '-Uninstall') -eq 0) "uninstall: $out"
$diff = Same $before (Snapshot $g.all)
Check (-not $diff) "after uninstalling, every file is as before: $diff"
Check ((Run $g '-Uninstall') -eq 1 -and $out -match "isn't installed") 'a second uninstall says so'

# No mods at all: ReShade comes with it and leaves with it.
$g = New-Game 'plain'
$before = Snapshot $g.all
Check ((Run $g $in) -eq 0 -and (Test-Path "$($g.bin)/dxgi.dll") -and (Test-Path "$($g.bin)/ReShade.ini")) "ReShade is added when missing: $out"
Check ($out -match 'update the NVIDIA driver') 'a missing Ray Reconstruction file is explained'
Put "$($g.bin)/ReShade.ini" 'written by ReShade'
Check ((Run $g '-Uninstall') -eq 0 -and -not (Same $before (Snapshot $g.all))) "and removed again: $out"
# ... but not while another add-on needs it.
[void](Run $g $in); Put "$($g.bin)/Other.addon64" 'x'
Check ((Run $g '-Uninstall') -eq 0 -and (Test-Path "$($g.bin)/dxgi.dll") -and -not (Test-Path "$($g.bin)/BeamRT.addon64")) 'ReShade stays while another add-on uses it'

# Slots taken by other mods
$g = New-Game 'slots'
Put "$($g.bin)/dxgi.dll" 'OptiScaler'
Check ((Run $g $in) -eq 0 -and [IO.File]::ReadAllText("$($g.bin)/dxgi.dll") -eq 'OptiScaler' -and (Test-Path "$($g.bin)/d3d12.dll")) "someone else's dxgi.dll stays, the free slot is used: $out"
$g = New-Game 'noslot'
Put "$($g.bin)/dxgi.dll" 'OptiScaler'; Put "$($g.bin)/d3d12.dll" 'something'
$before = Snapshot $g.all
Check ((Run $g $in) -eq 1 -and $out -match 'both used' -and -not (Same $before (Snapshot $g.all))) "no free slot: stops and changes nothing: $out"

# Files the user already had, and files changed since
$g = New-Game 'own'
Put "$($g.bin)/dxgi.dll" 'RESHADE theirs'; Put "$($g.user)/mods/beamrt.zip" "the user's own"; Put "$($g.bin)/nvngx_dlssd.dll" 'NVIDIA-SIGNED theirs'
$before = Snapshot $g.all
[void](Run $g $in)
Check ([IO.File]::ReadAllText("$($g.bin)/nvngx_dlssd.dll") -eq 'NVIDIA-SIGNED theirs') "the user's own Ray Reconstruction file stays"
Put "$($g.bin)/BeamRT/presets/Quality.json" 'edited'
Check ((Run $g '-Uninstall') -eq 0 -and [IO.File]::ReadAllText("$($g.user)/mods/beamrt.zip") -eq "the user's own" -and (Test-Path "$($g.bin)/nvngx_dlssd.dll")) "originals come back: $out"
Check ((Test-Path "$($g.bin)/BeamRT/presets/Quality.json") -and $out -match 'changed it since') 'an edited file is left and named'

# Picking the Ray Reconstruction file: the pick wins over the user's own and over newer ones, stays through updates, and all of it can be taken back.
$g = New-Game 'pick'; $b = $g.bin; $rr = "$b/nvngx_dlssd.dll"
Put "$b/dxgi.dll" 'RESHADE theirs'; Put $rr 'NVIDIA-SIGNED theirs'; Put "$b/sl/nvngx_dlss.dll" 'x'
Put "$($g.lib)/steamapps/common/Other Game/deep/er/nvngx_dlssd.dll" 'NVIDIA-SIGNED other'
Put "$root/my files/nvngx_dlssd (1).dll" 'NVIDIA-SIGNED mine'; Put "$root/my files/nvngx_dlss.dll" 'NVIDIA-SIGNED sr'; Put "$root/my files/nvngx_dlssd.dll" 'changed by somebody'
$before = Snapshot $g.all
$pick = "$root/my files/nvngx_dlssd (1).dll"
Check ((Run $g '-SetRr', $pick) -eq 1 -and $out -match "isn't installed") 'picking needs BeamRT'
Check ((Run $g ($in + '-SetRr', "$root/my files/nvngx_dlss.dll")) -eq 1 -and $out -match 'with a d at the end' -and -not (Same $before (Snapshot $g.all))) "a wrong pick changes nothing: $out"
Check ((Run $g '-ListRr') -eq 0 -and $out -match 'Other Game.deep.er.nvngx_dlssd' -and $out -match '0\.0\.0\.0\|') "the list: $out"
[void](Run $g $in)
Check ([IO.File]::ReadAllText($rr) -match 'theirs' ) 'without a pick the own file stays'
Check ((Run $g '-SetRr', $pick) -eq 0 -and [IO.File]::ReadAllText($rr) -match 'mine' -and [IO.File]::ReadAllText("$b/sl/nvngx_dlssd.dll") -match 'mine') "the picked file is used everywhere: $out"
Check ((Run $g '-SetRr', "$root/my files/nvngx_dlssd.dll") -eq 1 -and $out -match "isn't signed" -and [IO.File]::ReadAllText($rr) -match 'mine') "an unsigned file is refused: $out"
Check ((Run $g '-SetRr', "$root/none/nvngx_dlssd.dll") -eq 1 -and $out -match 'There is no file') 'a missing file is refused'
Move-Item $pick "$pick.away"
Check ((Run $g $in) -eq 0 -and [IO.File]::ReadAllText($rr) -match 'mine' -and $out -match 'picked by you') "an update keeps the pick: $out"
Move-Item "$pick.away" $pick
Check ((Run $g '-SetRr', 'auto') -eq 0 -and [IO.File]::ReadAllText($rr) -match 'theirs' -and [IO.File]::ReadAllText("$b/sl/nvngx_dlssd.dll") -notmatch 'mine') "automatic brings the own file back: $out"
[void](Run $g '-SetRr', $pick)
Check ((Run $g '-Uninstall') -eq 0 -and -not (Same $before (Snapshot $g.all))) "uninstall after a pick: $(Same $before (Snapshot $g.all)) $out"

# The settings folder moved since the last install
$g = New-Game 'moved'; $b = $g.bin
$before = Snapshot $g.all
[void](Run $g $in)
Put "$($g.all)/new/current/settings/settings.json" '{}'
Check ((Run $g ($in + '-User', "$($g.all)/new/current")) -eq 0 -and (Test-Path "$($g.all)/new/current/mods/beamrt.zip") -and -not (Test-Path "$($g.user)/mods/beamrt.zip")) "the game mod moves along: $out"
Check ((Run $g '-Uninstall') -eq 0 -and -not (Test-Path "$($g.all)/new/current/mods/beamrt.zip")) 'and is removed from there'

# ... or was on a drive that is gone. In Steam's list, every made-up PC here has one of those too.
$g = New-Game 'gone'; $b = $g.bin
[void](Run $g $in)
$j = [IO.File]::ReadAllText("$b/BeamRT/manifest.json") | ConvertFrom-Json; $j.user = 'Q:\BeamNG\current'; $j | Add-Member rr 'Q:\old\nvngx_dlssd.dll' -Force
Put "$b/BeamRT/manifest.json" (ConvertTo-Json $j -Depth 4)
Check ((Run $g $in) -eq 0 -and $out -match 'you picked is gone' -and (Test-Path "$($g.user)/mods/beamrt.zip")) "a missing drive doesn't stop setup: $out"
Check ((Run $g '-ListRr') -eq 0 -and (Run $g '-SetRr', 'auto') -eq 0 -and (Run $g '-Uninstall') -eq 0) "nor the rest: $out"

# Two copies of the game: the one Steam knows
$g = New-Game 'two'; $second = "$($g.all)/second"
Put "$second/steamapps/common/BeamNG.drive/Bin64/BeamNG.drive.x64.exe" 'game'; Put "$second/steamapps/appmanifest_284160.acf" 'x'
Put "$($g.steam)/steamapps/libraryfolders.vdf" ("`"path`" `"$($g.lib -replace '\\', '\\')`" `"path`" `"$($second -replace '\\', '\\')`"")
Check ((Run $g '-FindGame') -eq 0 -and $out -match 'second') "a leftover folder isn't taken for the game: $out"

Check ((Run $g ($in + '-Bin64', "$root/nowhere")) -eq 1 -and $out -match 'was not found') 'a wrong folder is refused'
$env:BEAMRT_TEST_STEAM = ''
Remove-Item $root -Recurse -Force
"$ok passed, $bad failed"
exit $(if ($bad) { 1 } else { 0 })
