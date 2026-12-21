# Runs the installer against made-up game folders: a clean one, and one full of older versions. Downloads the real ReShade and ray tracing files.
$ErrorActionPreference = 'Stop'
$exe = (Resolve-Path out/BeamNG-Performance-Suite-Setup.exe).Path
$root = Join-Path ([IO.Path]::GetTempPath()) "perfsuite-test-$(Get-Random)"
$script:bad = @(); $script:ok = 0
function Test-That([bool]$x, [string]$what) { if ($x) { $script:ok++ } else { $script:bad += $what; "FAIL: $what" } }
function Invoke-Setup($what, [string[]]$more, [int]$expect = 0) {
    $log = "$root\log.txt"; Remove-Item $log -ErrorAction Ignore
    $p = Start-Process $exe -ArgumentList (@("/$what") + $more + @('/test', '/log', "`"$log`"")) -Wait -PassThru
    $script:text = if (Test-Path $log) { Get-Content $log -Raw } else { '' }
    "== $what"; $script:text
    Test-That ($p.ExitCode -eq $expect) "$what exited $($p.ExitCode)"
}
function Set-File($path, $text) { New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null; [IO.File]::WriteAllText($path, $text) }
function New-Game($name) {
    $g = "$root\$name"
    Set-File "$g\startup.ini" "; test`r`n[filesystem]`r`nUserPath = user`r`n"
    Set-File "$g\Bin64\BeamNG.drive.x64.exe" 'game'
    Set-File "$g\Bin64\nvngx_dlss.dll" 'the game''s own DLSS'
    Set-File "$g\user\current\mods\other.zip" 'another mod'
    Set-File "$g\user\current\settings\settings.json" "{`n  `"GraphicAntialias`":2,`n  `"GraphicAntialiasType`":`"smaa`",`n  `"fpsLimit`":45`n}"
    $g
}
function Get-Tree($g) { Get-ChildItem $g -Recurse -File | ForEach-Object { "$($_.FullName.Substring($g.Length)) $((Get-FileHash $_.FullName).Hash)" } | Sort-Object }

New-Item -ItemType Directory $root | Out-Null
Invoke-Setup selftest @()

# ---- a clean game: everything in, everything out
$g = New-Game clean; $b = "$g\Bin64"; $u = "$g\user\current"
$before = Get-Tree $g
$at = @('/game', "`"$g`"")
Invoke-Setup install $at
foreach ($f in 'dxgi.dll', 'ReShade.ini', 'BNGPerfSuite.addon64', 'BNGFrameWarp.addon64', 'BNGFrameWarp_input.exe') { Test-That (Test-Path "$b\$f") "$f installed" }
Test-That (Test-Path "$u\mods\beamng_perfsuite.zip") 'mod installed'
$s = Get-Content "$u\settings\settings.json" -Raw | ConvertFrom-Json
Test-That ($s.GraphicAntialias -eq 4 -and $s.GraphicAntialiasType -eq 'dlss' -and $s.GraphicDisplayModes -eq 'Borderless' -and $s.fpsLimit -eq 45) 'BeamNG settings'
Test-That ((Get-Content "$b\ReShade.ini" -Raw) -match 'KeyOverlay=114,0,1,0') 'ReShade key'

$z = "$root\zip"
foreach ($f in 'BeamNGNative.dll', 'version.dll', 'nvngx.dll_BeamNGBridge.dll', 'nvngx_dlss.dll', 'nvngx_dlssnr.dll', 'BeamNGNative\streamline\sl.interposer.dll', 'BeamNGNative\streamline\sl.common.dll',
    'BeamNGNative\streamline\sl.dlss_g.dll', 'BeamNGNative\streamline\sl.reflex.dll', 'BeamNGNative\streamline\nvngx_dlss.dll', 'BeamNGNative\streamline\nvngx_dlssg.dll') { Set-File "$z\Game_files\Bin64\$f" "zip $f" }
Set-File "$z\readme.txt" 'x'
Compress-Archive "$z\*" "$root\wrong.zip"
Set-File "$z\User_files\mods\ZipNativeDLSS.zip" 'mod'
Compress-Archive "$z\*" "$root\dlss5.zip"
Invoke-Setup dlss5 (@("`"$root\wrong.zip`"") + $at) 1
Test-That (-not (Test-Path "$b\version.dll")) 'a wrong zip changes nothing'
Set-File "$b\nvngx_latewarp.dll" 'latewarp'
Invoke-Setup dlss5 (@("`"$root\dlss5.zip`"") + $at)
Test-That ((Get-Content "$b\nvngx_dlss.dll" -Raw) -eq 'zip nvngx_dlss.dll') 'DLSS 5 installed'
Test-That (Test-Path "$b\BeamNGNative\streamline\nvngx_latewarp.dll") 'Frame Warp file next to DLSS'
Test-That (Test-Path "$u\mods\ZipNativeDLSS.zip") 'DLSS 5 mod installed'
Remove-Item "$b\nvngx_latewarp.dll"

Invoke-Setup raytracing $at
Test-That (Test-Path "$b\reshade-shaders\Shaders\PerfSuiteRT\NGLighting.fx") 'ray tracing installed'
Invoke-Setup remove-raytracing $at
Test-That (-not (Test-Path "$b\reshade-shaders")) 'ray tracing removed'

New-Item -ItemType Directory "$b\_dlss5mod_disabled" | Out-Null
Move-Item "$b\version.dll" "$b\_dlss5mod_disabled\version.dll"
Invoke-Setup install $at
Test-That (Test-Path "$b\version.dll") 'DLSS 5 loader turned back on'
Set-File "$b\BNGFrameWarp.ini" '[BNGFrameWarp]'; Set-File "$b\ReShade.log" 'x'; Set-File "$u\settings\perfsuite\suite.json" '{}'
Invoke-Setup uninstall $at
$after = Get-Tree $g
$diff = Compare-Object $before $after
Test-That (-not $diff) "uninstall puts a clean game back: $(($diff | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" }) -join '; ')"

# ---- older versions, another hook, and ReShade already there
$g = New-Game old; $b = "$g\Bin64"; $u = "$g\user\current"; $at = @('/game', "`"$g`"")
foreach ($f in 'FrameWarpHub.addon64', 'FrameWarpHub.ini', 'reflex2warp.addon64', 'reflex2warp_input.exe', 'BNGPerfSuite.addon64', 'BNGFrameWarp.addon64', 'BNGFrameWarp_input.exe', 'nvngx_latewarp.dll', 'dinput8.dll') { Set-File "$b\$f" "old $f" }
Set-File "$b\nvngx_dlss.dll.framewarp-backup" 'original DLSS'
Set-File "$b\FrameWarpInstaller.manifest.txt" "# x`r`nfile:dxgi.dll`r`nfile:nvngx_latewarp.dll`r`nfile:nvngx_dlss.dll`r`nbackup:nvngx_dlss.dll`r`nfile:reflex2warp.addon64`r`n"
Set-File "$b\dxgi.dll" 'another mod'
Set-File "$b\ReShade.ini" "[INPUT]`r`nKeyOverlay=115,1,0,0`r`n"
Set-File "$b\BNGFrameWarp.ini" "[BNGFrameWarp]`r`nLatencyReduction=0`r`nEdgeBlur=1`r`nCleanWarp=1`r`n"
Set-File "$u\mods\framewarp_bridge.zip" 'old'
Invoke-Setup install $at
foreach ($f in 'FrameWarpHub.addon64', 'FrameWarpHub.ini', 'reflex2warp.addon64', 'reflex2warp_input.exe', 'dinput8.dll', 'FrameWarpInstaller.manifest.txt') { Test-That (-not (Test-Path "$b\$f")) "$f gone" }
Test-That (-not (Test-Path "$u\mods\framewarp_bridge.zip")) 'old mod gone'
Test-That ((Get-Item "$b\BNGPerfSuite.addon64").Length -gt 1000) 'new add-on'
Test-That ((Get-Content "$b\nvngx_latewarp.dll" -Raw) -eq 'old nvngx_latewarp.dll') 'the Frame Warp file stays'
Test-That ((Get-Content "$b\ReShade.ini" -Raw) -match 'KeyOverlay=115,1,0,0') 'a chosen ReShade key stays'
$w = (Get-Content "$u\settings\perfsuite\suite.json" -Raw | ConvertFrom-Json).warp
Test-That ($w.reduction -eq 0.5 -and $w.edgeBlur -eq 1 -and $w.clean -eq 1) 'old settings carried over'
Test-That ([bool](Get-ChildItem "$b\PerfSuiteBackup" -Recurse -Filter BNGFrameWarp.ini | Select-String 'LatencyReduction=0' -Quiet)) 'a copy of the old Frame Warp settings is kept'
Invoke-Setup uninstall $at
Test-That ((Get-Content "$b\dxgi.dll" -Raw) -eq 'another mod') 'the other mod''s dxgi.dll is back'
Test-That ((Get-Content "$b\dinput8.dll" -Raw) -eq 'old dinput8.dll') 'dinput8.dll is back'
Test-That ((Get-Content "$b\nvngx_dlss.dll" -Raw) -eq 'original DLSS') 'the game''s DLSS is back'
Test-That (Test-Path "$b\nvngx_latewarp.dll") 'the Frame Warp file is still there'
Test-That (-not (Test-Path "$b\reflex2warp.addon64")) 'older versions don''t come back'

Remove-Item $root -Recurse -Force
"$ok passed, $($bad.Count) failed"
if ($bad) { "::error::" + ($bad -join '%0A'); exit 1 }
