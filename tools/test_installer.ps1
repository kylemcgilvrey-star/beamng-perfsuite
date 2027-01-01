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
function Get-Tree($g) { Get-ChildItem $g -Recurse -File | Where-Object FullName -NotMatch 'BeamRT_backup' | ForEach-Object { "$($_.FullName.Substring($g.Length)) $((Get-FileHash $_.FullName).Hash)" } | Sort-Object }

New-Item -ItemType Directory $root | Out-Null
Invoke-Setup selftest @()
$pictures = Join-Path (Get-Location) 'pictures'
Invoke-Setup pictures @("`"$pictures`"")
Test-That (@(Get-ChildItem $pictures -Filter *.png -ErrorAction Ignore | Where-Object Length -gt 10000).Count -eq 26) 'every page of the window can be drawn'
function New-Dlss5($name, $mod, $version, [string[]]$more) {
    $z = "$root\$name"
    foreach ($f in 'BeamNGNative.dll', 'version.dll', 'nvngx.dll_BeamNGBridge.dll', 'nvngx_dlss.dll', 'nvngx_dlssnr.dll', 'BeamNGNative\streamline\sl.interposer.dll', 'BeamNGNative\streamline\sl.common.dll',
        'BeamNGNative\streamline\sl.dlss_g.dll', 'BeamNGNative\streamline\sl.reflex.dll', 'BeamNGNative\streamline\nvngx_dlss.dll', 'BeamNGNative\streamline\nvngx_dlssg.dll') { Set-File "$z\Game_files\Bin64\$f" "$name $f" }
    foreach ($f in $more) { Set-File "$z\Game_files\Bin64\$f" "$name $f" }
    Set-File "$z\README_EN.txt" 'x'
    Set-File "$z\User_files\mods\unpacked\$mod\lua\ge\extensions\beamngNativeController.lua" $name
    Set-File "$z\User_files\mods\unpacked\$mod\mod_info\ZIPNATIVEDLSS\info.json" "{`"version_string`": `"$version`"}"
    Compress-Archive "$z\*" "$root\$name.zip"
}

# ---- a clean game: everything in, everything out
$g = New-Game clean; $b = "$g\Bin64"; $u = "$g\user\current"
$before = Get-Tree $g
$at = @('/game', "`"$g`"")
Invoke-Setup install $at
foreach ($f in 'dxgi.dll', 'ReShade.ini', 'BNGPerfSuite.addon64', 'BNGFrameWarp.addon64', 'BNGFrameWarp_input.exe') { Test-That (Test-Path "$b\$f") "$f installed" }
Test-That (Test-Path "$u\mods\beamng_perfsuite.zip") 'mod installed'
Invoke-Setup addons-off $at
Test-That (-not (Test-Path "$b\dxgi.dll") -and (Test-Path "$b\dxgi.dll.off")) 'the add-ons can rest'
Invoke-Setup install $at
Test-That (-not (Test-Path "$b\dxgi.dll") -and (Test-Path "$b\dxgi.dll.off")) 'an update leaves them resting'
Invoke-Setup addons-on $at
Test-That ((Test-Path "$b\dxgi.dll") -and -not (Test-Path "$b\dxgi.dll.off")) 'and they come back'
foreach ($f in "$b\BeamRT.addon64", "$b\BeamRT\presets\Quality.json", "$b\BeamRT\manifest.json", "$u\mods\beamrt.zip") { Test-That (Test-Path $f) "BeamRT: $(Split-Path $f -Leaf) installed" }
Invoke-Setup check $at
Test-That ($text -match "Ready  BeamRT ray tracing: $([regex]::Escape((Get-Content beamrt/VERSION -Raw).Trim()))") 'the check shows BeamRT'
# The control tool against a stand-in for the game: requests go out whole, answers and errors come back.
Test-That (Test-Path "$u\beamctl\beamctl.cmd") 'control tool installed'
New-Item -ItemType Directory -Force "$u\settings\perfsuite" | Out-Null
$job = Start-Job -ArgumentList "$u\settings\perfsuite" { param($d)
    $last = ''
    while ($true) {
        Start-Sleep -Milliseconds 50
        try { $r = Get-Content "$d\control_request.json" -Raw -ErrorAction Stop | ConvertFrom-Json } catch { continue }
        if (-not $r -or $r.seq -eq $last) { continue }
        $last = $r.seq
        $o = if ($r.cmd -eq 'teleport') { @{ seq = $r.seq; ok = $false; error = 'there is no car' } } else { @{ seq = $r.seq; ok = $true; result = @{ cmd = $r.cmd; args = $r.args; map = 'gridmap_v2'; car = 1 } } }
        [IO.File]::WriteAllText("$d\control_result.json", (ConvertTo-Json $o -Depth 5))
    }
}
$env:BEAMCTL_USER = $u
$ctl = "$u\beamctl\beamctl.cmd"
$got = & $ctl drive 0.5 0 -0.25 1 | Out-String | ConvertFrom-Json
Test-That ($LASTEXITCODE -eq 0 -and $got.cmd -eq 'drive' -and ($got.args -join ' ') -eq '0.5 0 -0.25 1') "a command and its numbers arrive: $($got.args -join ' ')"
$got = & $ctl map gridmap_v2 | Out-String | ConvertFrom-Json
Test-That ($LASTEXITCODE -eq 0 -and $got.map -eq 'gridmap_v2') 'waiting for a map'
$said = cmd /c "`"$ctl`" teleport 1 2 3 2>&1" | Out-String
Test-That ($LASTEXITCODE -eq 1 -and $said -match 'there is no car') "an error comes back: $said"
Test-That ((& $ctl | Out-String) -match 'screenshot') 'help'
Stop-Job $job; Remove-Job $job -Force; $env:BEAMCTL_USER = $null
Remove-Item "$u\settings\perfsuite" -Recurse -Force
$s = Get-Content "$u\settings\settings.json" -Raw | ConvertFrom-Json
Test-That ($s.GraphicAntialias -eq 4 -and $s.GraphicAntialiasType -eq 'dlss' -and $s.GraphicDisplayModes -eq 'Borderless' -and $s.GraphicUpscalingQuality -eq 0.667 -and $s.fpsLimit -eq 45) 'BeamNG settings'
Test-That ((Get-Content "$b\ReShade.ini" -Raw) -match 'KeyOverlay=114,0,1,0') 'ReShade key'
Test-That ((Get-Content "$b\ReShade.ini" -Raw) -match 'DisabledAddons=Generic Depth') 'ReShade''s depth search is off, because nothing uses it'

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
Test-That ((Get-Content "$b\ReShade.ini" -Raw) -notmatch 'Generic Depth') 'its effects get the depth search'
Invoke-Setup remove-raytracing $at
Test-That (-not (Test-Path "$b\reshade-shaders")) 'ray tracing removed'
Test-That ((Get-Content "$b\ReShade.ini" -Raw) -match 'DisabledAddons=Generic Depth') 'and the depth search goes off with them'

New-Item -ItemType Directory "$b\_dlss5mod_disabled" | Out-Null
Move-Item "$b\version.dll" "$b\_dlss5mod_disabled\version.dll"
Invoke-Setup install $at
Test-That (Test-Path "$b\version.dll") 'DLSS 5 loader turned back on'
Set-File "$b\BNGFrameWarp.ini" '[BNGFrameWarp]'; Set-File "$b\ReShade.log" 'x'; Set-File "$u\settings\perfsuite\suite.json" '{}'
Invoke-Setup uninstall $at
$after = Get-Tree $g
$diff = Compare-Object $before $after
Test-That (-not $diff) "uninstall puts a clean game back: $(($diff | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" }) -join '; ')"

# ---- Zip's download as it is on Nexus Mods: an unpacked mod, one download per card series
New-Dlss5 'rtx40' 'ZipNativDLSS_1.0_rtx4000' '1.0' @('winmm.dll', 'RTX40MFG-UI.ini', 'RTXMFG-Universal.json')
New-Dlss5 'rtx50' 'ZipNativDLSS_1.0_rtx5000' '1.0' @()
New-Dlss5 'rtx50new' 'ZipNativDLSS_1.1_rtx5000' '1.1' @('BeamNGNative\new.dll')
$g = New-Game zip; $b = "$g\Bin64"; $u = "$g\user\current"; $at = @('/game', "`"$g`"")
$s = Get-Content "$u\settings\settings.json" -Raw
Set-File "$u\settings\settings.json" ($s -replace '"fpsLimit":45', "`"fpsLimit`":45,`n  `"GraphicHDREnabled`":true")
$before = Get-Tree $g
Invoke-Setup install $at
Test-That ((Get-Content "$u\settings\settings.json" -Raw) -match '"GraphicHDREnabled":true') 'HDR stays on without DLSS 5'
Invoke-Setup dlss5 (@("`"$root\rtx40.zip`"") + $at)
Test-That ((Test-Path "$b\winmm.dll") -and (Test-Path "$u\mods\unpacked\ZipNativDLSS_1.0_rtx4000\mod_info\ZIPNATIVEDLSS\info.json")) 'the unpacked mod is installed'
$s = Get-Content "$u\settings\settings.json" -Raw | ConvertFrom-Json
Test-That ($s.GraphicHDREnabled -eq $false -and $s.BeamNGNativeNR -eq $true -and $s.BeamNGNativeFG -eq 4) 'HDR off, DLSS 5 and frame generation on'
Set-File "$u\settings\settings.json" ((Get-Content "$u\settings\settings.json" -Raw) -replace '"BeamNGNativeFG":4', '"BeamNGNativeFG":2')
Invoke-Setup dlss5 (@("`"$root\rtx50.zip`"") + $at)
Test-That (-not (Test-Path "$b\winmm.dll") -and -not (Test-Path "$b\RTXMFG-Universal.json") -and -not (Test-Path "$u\mods\unpacked\ZipNativDLSS_1.0_rtx4000")) 'the other card''s files are gone'
Test-That ((Get-Content "$b\version.dll" -Raw) -eq 'rtx50 version.dll') 'this card''s files are there'
Test-That ((Get-Content "$u\settings\settings.json" -Raw) -match '"BeamNGNativeFG":2') 'a chosen frame generation setting stays'
Invoke-Setup dlss5 (@("`"$root\rtx50new.zip`"") + $at)
Test-That ((Test-Path "$b\BeamNGNative\new.dll") -and -not (Test-Path "$u\mods\unpacked\ZipNativDLSS_1.0_rtx5000") -and (Test-Path "$u\mods\unpacked\ZipNativDLSS_1.1_rtx5000")) 'a newer DLSS 5 replaces the older one'
Invoke-Setup check $at
Test-That ($text -match 'Ready  DLSS 5 and frame generation: 1\.1') 'the check shows the DLSS 5 version'
Set-File "$u\settings\settings.json" ((Get-Content "$u\settings\settings.json" -Raw) -replace '"BeamNGNativeFG":2', '"BeamNGNativeFG":4')

# ---- updates: an older suite, a newer one, a damaged one, and an old version installed afterwards
$manifest = "$b\BNGPerfSuite.manifest.txt"
(Get-Content $manifest) -replace '^version\|suite\|.*', 'version|suite|1.0.0' | Set-Content $manifest
Set-File "$b\BNGPerfSuite.addon64" 'version 1.0.0'
Invoke-Setup check $at
Test-That ($text -match 'Update  F3 menu, Reflex and Frame Warp: 1\.0\.0') 'an older suite is seen'
Invoke-Setup install $at
Test-That ((Get-Item "$b\BNGPerfSuite.addon64").Length -gt 1000) 'an older suite is updated'
Remove-Item "$u\mods\beamng_perfsuite.zip"
Invoke-Setup check $at
Test-That ($text -match 'Update  F3 menu.*missing or changed') 'a missing file is seen'
Set-File "$b\FrameWarpHub.addon64" 'old'; Set-File "$b\FrameWarpInstaller.manifest.txt" "# x`r`nfile:FrameWarpHub.addon64`r`n"; Set-File "$u\mods\framewarp_bridge.zip" 'old'
Invoke-Setup install $at
Test-That (-not (Test-Path "$b\FrameWarpHub.addon64") -and -not (Test-Path "$b\FrameWarpInstaller.manifest.txt") -and -not (Test-Path "$u\mods\framewarp_bridge.zip") -and (Test-Path "$u\mods\beamng_perfsuite.zip")) 'an old version installed later is removed'
Invoke-Setup check $at
Test-That ($text -match 'Ready  F3 menu') 'all well after that'
(Get-Content $manifest) -replace '^version\|suite\|.*', 'version|suite|99.0.0' | Set-Content $manifest
Invoke-Setup install $at 1
Test-That ($text -match 'newer than this setup') 'an older setup leaves a newer suite alone'
Invoke-Setup uninstall $at
Remove-Item "$b\PerfSuiteBackup" -Recurse -ErrorAction Ignore  # copies of the old versions
$diff = Compare-Object $before (Get-Tree $g)
Test-That (-not $diff) "uninstall puts everything back: $(($diff | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" }) -join '; ')"
Test-That (-not (Test-Path "$u\mods\unpacked\ZipNativDLSS_1.1_rtx5000")) 'no empty mod folder stays'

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

# ---- BeamRT was installed on its own first, with ReShade; then the suite on top: its settings stay, and all of it goes in one uninstall
$g = New-Game rays; $b = "$g\Bin64"; $u = "$g\user\current"; $at = @('/game', "`"$g`"")
$before = Get-Tree $g
$parts = "$root\parts"; Expand-Archive installer/payload/beamrt-parts.zip $parts
powershell -NoProfile -ExecutionPolicy Bypass -File "$parts\beamrt-setup.ps1" -Install -Payload $parts -Bin64 $b -User $u | Out-Null
Test-That ($LASTEXITCODE -eq 0 -and (Test-Path "$b\dxgi.dll")) 'BeamRT alone brings ReShade'
$own = '{ "preset": "Cinematic" }'; Set-File "$b\BeamRT\settings.json" $own
(Get-Content "$b\BeamRT\manifest.json" -Raw) -replace '("version":\s*)"[^"]+"', '$1"0.2.0"' | Set-Content "$b\BeamRT\manifest.json"
Invoke-Setup check $at
Test-That ($text -match 'Update  BeamRT ray tracing: 0\.2\.0') 'an older BeamRT is seen'
Invoke-Setup install $at
Test-That ((Get-Content "$b\BeamRT\settings.json" -Raw) -eq $own) 'BeamRT keeps its settings'
Invoke-Setup check $at
Test-That ($text -match 'Ready  BeamRT ray tracing') 'BeamRT is updated'
Set-File "$b\BeamRT.addon64" 'damaged'
Invoke-Setup check $at
Test-That ($text -match 'Update  BeamRT ray tracing.*missing or changed') 'a damaged BeamRT is seen'
Invoke-Setup install $at
Test-That ((Get-Item "$b\BeamRT.addon64").Length -gt 1000) 'and repaired'
# Picking the Ray Reconstruction file. Only NVIDIA's signed file is taken; the variable lets a stand-in through.
$env:BEAMRT_TEST_STEAM = "$root\nosteam"
Set-File "$root\my file's\nvngx_dlssd.dll" 'NVIDIA-SIGNED mine'; Set-File "$root\sdk\DLSS\lib\dev\nvngx_dlssd.dll" 'NVIDIA-SIGNED dev'; Set-File "$root\sdk\DLSS\lib\rel\nvngx_dlssd.dll" 'NVIDIA-SIGNED rel'
Compress-Archive "$root\sdk\*" "$root\sdk.zip"
Invoke-Setup rayfile (@("`"$root\my file's\nvngx_dlssd.dll`"") + $at)
Test-That ((Get-Content "$b\nvngx_dlssd.dll" -Raw) -eq 'NVIDIA-SIGNED mine') 'the picked file is used'
Invoke-Setup check $at
Test-That ($text -match 'Ready  BeamRT ray tracing.*picked by you') 'and shown'
Invoke-Setup rayfiles $at
Test-That ($text -match 'nvngx_dlssd\.dll') 'the files on this PC are listed'
Invoke-Setup rayfile (@("`"$root\sdk.zip`"") + $at)
Test-That ((Get-Content "$b\nvngx_dlssd.dll" -Raw) -eq 'NVIDIA-SIGNED rel') "the right file out of NVIDIA's zip"
Invoke-Setup rayfile (@("`"$b\nvngx_dlss.dll`"") + $at) 1
Test-That ($text -match 'with a d at the end') 'another DLSS file is refused'
Invoke-Setup install $at
Test-That ((Get-Content "$b\nvngx_dlssd.dll" -Raw) -eq 'NVIDIA-SIGNED rel') 'the pick stays through an update'
$env:BEAMRT_TEST_STEAM = $null
# BeamMP: the server gets the two mods, and what a session switched off comes on again
$srv = "$root\our server"; Set-File "$srv\ServerConfig.toml" "[General]`nPort = 30814`nResourceFolder = `"Files`"`n"; Set-File "$srv\Files\Client\car.zip" 'a car'
Invoke-Setup beammp-server (@("`"$srv`"") + $at)
Test-That ((Get-FileHash "$srv\Files\Client\beamrt.zip").Hash -eq (Get-FileHash "$u\mods\beamrt.zip").Hash -and (Test-Path "$srv\Files\Client\beamng_perfsuite.zip")) 'the server hands out both mods'
Invoke-Setup beammp-server (@("`"$root\sdk`"") + $at) 1
Test-That ($text -match "isn't a BeamMP server") 'another folder is refused'
Set-File "$srv\Files\Client\beamrt.zip" 'old'
Invoke-Setup install $at
Test-That ((Get-Item "$srv\Files\Client\beamrt.zip").Length -gt 1000) 'an update reaches the server'
Invoke-Setup beammp-files (@("`"$root\to send`"") + $at)
Test-That (@(Get-ChildItem "$root\to send").Count -eq 2) 'the files for a server somewhere else'
$list = '{"mods":{"beamrt":{"active":false},"beamng_perfsuite":{"active":false},"other":{"active":false}}}'
Set-File "$u\mods\db.json" $list
Invoke-Setup switch-on $at
Test-That ((Get-Content "$u\mods\db.json" -Raw) -eq $list) 'without a BeamMP session no mod is switched on'
Set-File "$u\settings\perfsuite\beammp.json" '{"off":["beamrt"]}'
Invoke-Setup switch-on $at
Test-That ((Get-Content "$u\mods\db.json" -Raw) -eq $list.Replace('"beamrt":{"active":false}', '"beamrt":{"active":true}')) 'only what the session switched off is on again'
Remove-Item "$u\mods\db.json"
(Get-Content "$b\BeamRT\manifest.json" -Raw) -replace '("version":\s*)"[^"]+"', '$1"99.0.0"' | Set-Content "$b\BeamRT\manifest.json"
Invoke-Setup install $at
Test-That ($text -match 'BeamRT 99\.0\.0 is newer') 'a newer BeamRT stays'
Invoke-Setup uninstall $at
Test-That (@(Get-ChildItem "$srv\Files\Client").Count -eq 1) 'uninstall takes the mods off the server and leaves the rest'
$diff = Compare-Object $before (Get-Tree $g)
Test-That (-not $diff) "one uninstall removes both: $(($diff | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" }) -join '; ')"
Test-That (-not (Test-Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\BeamRT')) "BeamRT's entry in the Apps list is gone"

# ---- the hub: mods, settings, releases
$g = New-Game hub; $b = "$g\Bin64"; $u = "$g\user\current"; $at = @('/game', "`"$g`"")
Invoke-Setup install $at
function New-Mod($zip, [hashtable]$files) { $d = "$root\make-$(Get-Random)"; foreach ($k in $files.Keys) { Set-File "$d\$k" $files[$k] }; New-Item -ItemType Directory -Force (Split-Path $zip) | Out-Null; Remove-Item $zip -ErrorAction Ignore; Compress-Archive "$d\*" $zip }
$truck = @{ 'vehicles\truck\info.json' = '{"Name":"Truck"}'; 'mod_info\TRUCK1\info.json' = '{"title":"Big Truck","version_string":"1.0","username":"Someone",}' }
New-Mod "$root\dl\big_truck.zip" $truck
Invoke-Setup add-mod (@("`"$root\dl\big_truck.zip`"") + $at)
Invoke-Setup mods $at
Test-That ($text -match 'new  big_truck  Vehicle  Big Truck  1\.0') 'a mod is added and described'
Test-That ($text -match 'beamng_perfsuite.*suite') "the suite's own mod is marked"
$truck['mod_info\TRUCK1\info.json'] = '{"title":"Big Truck","version_string":"2.0"}'; New-Mod "$root\dl\big_truck_v2 (1).zip" $truck
Invoke-Setup add-mod (@("`"$root\dl\big_truck_v2 (1).zip`"") + $at)
Invoke-Setup mods $at
Test-That ($text -match 'big_truck  Vehicle  Big Truck  2\.0' -and @(Get-ChildItem "$u\mods" -Filter 'big*').Count -eq 1) 'a newer version takes the place of the old one'
New-Mod "$root\dl\wrapped.zip" @{ 'My map\read me.txt' = 'x'; 'My map\levels\hill\info.json' = '{"title":"Hill"}' }
Invoke-Setup add-mod (@("`"$root\dl\wrapped.zip`"") + $at)
Invoke-Setup mods $at
Test-That ($text -match 'wrapped  Map  Hill') 'a mod inside a folder is put right'
Copy-Item "$root\dl\big_truck.zip" "$root\dl\inner.zip"; New-Mod "$root\dl\car.zip" @{ 'vehicles\car\info.json' = '{"Name":"Car"}' }
Compress-Archive "$root\dl\car.zip" "$root\dl\pack.zip"
Invoke-Setup add-mod (@("`"$root\dl\pack.zip`"") + $at)
Test-That (Test-Path "$u\mods\car.zip") 'a zip of mods is taken apart'
New-Mod "$root\dl\bad.zip" @{ 'vehicles\x\info.json' = '{}'; 'setup.exe' = 'x' }
Invoke-Setup add-mod (@("`"$root\dl\bad.zip`"") + $at) 1
Test-That ($text -match 'programs in it' -and -not (Test-Path "$u\mods\bad.zip")) 'a zip with programs is refused'
New-Mod "$root\dl\photos.zip" @{ 'a.txt' = 'x' }
Invoke-Setup add-mod (@("`"$root\dl\photos.zip`"") + $at) 1
Test-That ($text -match "isn't a BeamNG mod") 'another zip is refused'
Test-That (-not (Get-ChildItem "$u\mods" -Filter '*.tmp')) 'nothing half done is left'
$db = '{"header":{"version":1.1},"mods":{"big_truck":{"modname":"big_truck","modData":{"active":true},"active":true},"car":{"active":true},"beamng_perfsuite":{"active":true}}}'
Set-File "$u\mods\db.json" $db
Invoke-Setup mod-off (@('big_truck') + $at)
Test-That ((Get-Content "$u\mods\db.json" -Raw) -eq $db.Replace('"modData":{"active":true},"active":true', '"modData":{"active":true},"active":false')) 'a mod is switched off and the rest of the list stays'
Invoke-Setup mod-on (@('big_truck') + $at)
Test-That ((Get-Content "$u\mods\db.json" -Raw) -eq $db) 'and on again'
Set-File "$u\mods\db.json" '{"mods":{"big_truck":{"active":true}'
Invoke-Setup mod-off (@('big_truck') + $at) 1
Test-That ((Get-Content "$u\mods\db.json" -Raw) -eq '{"mods":{"big_truck":{"active":true}') "a list that can't be read isn't touched"
Set-File "$u\mods\db.json" $db
Invoke-Setup remove-mod (@('car') + $at)
Test-That (-not (Test-Path "$u\mods\car.zip")) 'a mod is removed'
Invoke-Setup remove-mod (@('beamng_perfsuite') + $at) 1
Test-That (Test-Path "$u\mods\beamng_perfsuite.zip") "the suite's own isn't"

Set-File "$u\settings\perfsuite\suite.json" '{"menu":{"tab":"rt","greeted":true},"warp":{"reduction":0.5}}'
Invoke-Setup set (@('suite:warp.reduction=0.8') + $at)
$s = Get-Content "$u\settings\perfsuite\suite.json" -Raw | ConvertFrom-Json
Test-That ($s.warp.reduction -eq 0.8 -and $s.menu.tab -eq 'rt' -and $s.menu.greeted) 'a setting is changed and the others stay'
Invoke-Setup look (@('Performance') + $at)
$ray = Get-Content "$b\BeamRT\active.json" -Raw | ConvertFrom-Json
Test-That ($ray.name -eq 'Performance' -and $ray.giScale -eq 4 -and (Get-Content "$b\BeamRT\settings.json" -Raw) -match 'Performance') 'a look sets ray tracing'
Test-That ((Get-Content "$u\settings\settings.json" -Raw) -match '"GraphicUpscalingQuality":0\.5' -and (Get-Content "$u\settings\settings.json" -Raw) -match '"fpsLimit":45') "and the game's upscaling, and nothing else"
Invoke-Setup set (@('ray:giRays=3') + $at)
Invoke-Setup set (@('suite:lod.mesh=2') + $at)
Invoke-Setup export (@("`"$root\mine.json`"") + $at)
Invoke-Setup look (@('Cinematic') + $at)
Invoke-Setup import (@("`"$root\mine.json`"") + $at)
$ray = Get-Content "$b\BeamRT\active.json" -Raw | ConvertFrom-Json; $s = Get-Content "$u\settings\perfsuite\suite.json" -Raw | ConvertFrom-Json
Test-That ($ray.name -eq 'Performance' -and $ray.giRays -eq 3 -and $s.lod.mesh -eq 2 -and $s.lod.preset -eq 'Custom' -and $s.warp.reduction -eq 0.8) 'settings come back from a file'
Invoke-Setup import (@("`"$root\dl\photos.zip`"") + $at) 1

# The hub's own engine sounds and engine starts are gone since 1.16.0: an update clears them away, and nothing that only has the same name
New-Mod "$u\mods\hub_engine_sound.zip" @{ 'art\sound\pfs\sound.json' = '{"sounds":[]}'; 'lua\vehicle\extensions\auto\pfsSound.lua' = 'return {}' }
Set-File "$u\settings\perfsuite\cars.json" '{"etk":{}}'
Invoke-Setup install $at
Test-That (-not (Test-Path "$u\mods\hub_engine_sound.zip") -and -not (Test-Path "$u\settings\perfsuite\cars.json")) 'the old engine sounds leave the game with an update'
Test-That (@(Get-ChildItem "$b\PerfSuiteBackup" -Recurse -Filter 'hub_engine_sound.zip').Count -eq 1) 'and are kept in the backup folder'
New-Mod "$u\mods\hub_engine_sound.zip" @{ 'art\sound\mine\a.txt' = 'x' }
Invoke-Setup install $at
Test-That (Test-Path "$u\mods\hub_engine_sound.zip") 'a mod of the user with that name stays'
Remove-Item "$u\mods\hub_engine_sound.zip"
$zips = @((Get-ChildItem "$u\mods" -Filter 'beamng_perfsuite.zip').FullName); Expand-Archive $zips[0] "$root\f3"
Test-That (-not (Get-ChildItem "$root\f3" -Recurse -Include 'pfsCold.lua', 'cold.lua', 'sound.lua')) 'and the F3 menu no longer brings its own engine starts'

# Engines, made from the cars of the game
Invoke-Setup engines $at 1
Test-That (-not (Test-Path "$u\mods\hub_engines.zip")) 'without the game''s cars nothing is made'
New-Mod "$g\content\vehicles\car.zip" @{ 'vehicles\car\engine.jbeam' = '{"car_engine_i4":{"information":{"name":"I4"}, "slotType":"car_engine", "slots":[["type","default","description"],["car_intake","car_intake_i4","Intake"]], "powertrain":[["type","name","inputName","inputIndex"],["combustionEngine","mainEngine","dummy",0]], "mainEngine":{"torque":[["rpm","torque"],[0,0],[5000,150]],"requiredEnergyType":"gasoline","maxRPM":6000}, "nodes":[["id","posX","posY","posZ"],["e1",0,0,0,{"nodeWeight":90}]]}, "car_intake_i4":{"slotType":"car_intake","mainEngine":{}}}' }
Invoke-Setup engines $at
Test-That ($text -match '5 engines for 1 kinds of engine bay') 'the engines are made for the car'
Invoke-Setup mods $at
Test-That ($text -match 'hub_engines  Vehicle  5 engines with upgrades') 'and are with the mods'
Expand-Archive "$u\mods\hub_engines.zip" "$root\engines"
$part = (Get-Content "$root\engines\vehicles\car\hub_engines\hub_v10_car_engine.jbeam" -Raw | ConvertFrom-Json).hub_v10_car_engine
Test-That ($part.slotType -eq 'car_engine' -and -not $part.mainEngine.pfsSound -and $part.nodes[1][4].nodeWeight -gt 90) 'an engine sits in the car''s own place and weighs what it should'

$env:PERFSUITE_TEST_FEED = "$root\hubfeed"; New-Item -ItemType Directory $env:PERFSUITE_TEST_FEED | Out-Null
Copy-Item "$root\dl\car.zip" "$root\hubfeed\car.zip"; $sum = (Get-FileHash "$root\dl\car.zip").Hash.ToLower(); $long = (Get-Item "$root\dl\car.zip").Length
function Set-Feed($hash) { Set-File "$root\hubfeed\releases-someone-car.json" "[{`"tag_name`":`"v3`",`"prerelease`":true,`"assets`":[]},{`"tag_name`":`"v2`",`"assets`":[{`"name`":`"car.zip`",`"size`":$long,`"browser_download_url`":`"https://x`",`"digest`":`"sha256:$hash`"}]}]" }
Set-Feed ('0' * 64)
Invoke-Setup get (@('someone/car') + $at) 1
Test-That ($text -match 'checksum' -and -not (Test-Path "$u\mods\car.zip")) 'a release with the wrong checksum is refused'
Set-Feed $sum
Invoke-Setup get (@('https://github.com/someone/car') + $at)
Test-That ((Test-Path "$u\mods\car.zip") -and (Get-Content "$u\settings\perfsuite\hub.json" -Raw) -match '"v2"') 'a release from GitHub is installed and remembered'

# The hub's own karts: installed from its release, updated by the updater, and never replaced without being asked when they have no number
function Set-Kart($version, $hash) {
    New-Mod "$feed\my_kart-$version.zip" @{ 'vehicles\my_kart\info.json' = '{"Name":"Kart"}'; 'mod_info\MYKART\info.json' = "{`"title`":`"My kart`",`"version_string`":`"$version`"}" }
    $f = Get-Item "$feed\my_kart-$version.zip"; if (-not $hash) { $hash = (Get-FileHash $f).Hash.ToLower() }
    Set-File "$feed\karts.json" (ConvertTo-Json -Depth 5 @{ tag_name = 'karts'; prerelease = $true; assets = @(@{ name = $f.Name; size = $f.Length; browser_download_url = 'https://x'; digest = "sha256:$hash" })
        body = "Karts`n<!-- karts:[{`"id`":`"my_kart`",`"name`":`"My kart`",`"version`":`"$version`",`"file`":`"$($f.Name)`",`"notes`":`"- New`"}]-->" })
}
$feed = $env:PERFSUITE_TEST_FEED
Set-Kart '2.0'
Invoke-Setup update $at
Test-That (-not (Test-Path "$u\mods\my_kart.zip")) "a kart nobody installed isn't added"
New-Mod "$u\mods\my_kart.zip" @{ 'vehicles\my_kart\info.json' = '{"Name":"Kart by hand"}' }
Invoke-Setup update $at
Invoke-Setup mods $at
Test-That ($text -match 'my_kart  Vehicle  Kart by hand') "a kart without a number isn't replaced by itself"
Invoke-Setup get (@('kart:my_kart') + $at)
Invoke-Setup mods $at
Test-That ($text -match 'my_kart  Vehicle  My kart  2\.0' -and @(Get-ChildItem "$u\mods" -Filter 'my_kart*').Count -eq 1) 'a kart is installed, in the place of that one'
Set-File "$u\mods\db.json" '{"mods":{"my_kart":{"active":false},"beamng_perfsuite":{"active":true}}}'
Set-Kart '2.1' ('0' * 64)
Invoke-Setup update $at
Test-That ($text -match "wasn't downloaded.*checksum") 'a kart with the wrong checksum is refused'
Set-Kart '2.1'
Set-File "$u\settings\perfsuite\suite_request.json" '{"updates":false}'
Invoke-Setup update $at
Test-That ($text -match 'updates are off') 'switched off, karts stay as they are'
Remove-Item "$u\settings\perfsuite\suite_request.json"
Invoke-Setup update $at
Test-That ($text -match 'My kart is now version 2\.1') 'a newer kart installs itself'
Invoke-Setup mods $at
Test-That ($text -match 'off  my_kart  Vehicle  My kart  2\.1') 'and stays switched off when it was'
Set-Kart '2.0'
Invoke-Setup update $at
Invoke-Setup mods $at
Test-That ($text -match 'my_kart  Vehicle  My kart  2\.1') 'an older one never replaces a newer one'

# The hub's apps: a small program that puts itself where Windows lists programs, as Engine Lab's installer does
function Set-App($version, $hash) {
    $name = "test_app-$version-setup.exe"
    Set-File "$root\app.cs" "class P { static int Main(string[] a) { if (a.Length != 1 || a[0] != `"/S`") return 3; var me = @`"$root\Test App.exe`"; System.IO.File.Copy(System.Reflection.Assembly.GetExecutingAssembly().Location, me, true); using (var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(@`"Software\Microsoft\Windows\CurrentVersion\Uninstall\PerfSuiteTestApp`")) { k.SetValue(`"DisplayName`", `"Test App $version`"); k.SetValue(`"DisplayVersion`", `"$version`"); k.SetValue(`"DisplayIcon`", me + `",0`"); } return 0; } }"
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo "/out:$feed\$name" "$root\app.cs" | Out-Host
    $f = Get-Item "$feed\$name"; if (-not $hash) { $hash = (Get-FileHash $f).Hash.ToLower() }
    Set-File "$feed\apps.json" (ConvertTo-Json -Depth 5 @{ tag_name = 'apps'; prerelease = $true; assets = @(@{ name = $name; size = $f.Length; browser_download_url = "https://github.com/kylemcgilvrey-star/beamng-perfsuite/releases/download/apps/$name"; digest = "sha256:$hash" })
        body = "Apps`n<!-- apps:[{`"id`":`"test_app`",`"name`":`"Test App`",`"about`":`"-`",`"version`":`"$version`",`"file`":`"$name`",`"notes`":`"- New`"}]-->" })
}
$listed = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\PerfSuiteTestApp'
try {
    Set-App '1.0.0' ('0' * 64)
    Invoke-Setup get (@('app:test_app') + $at) 1
    Test-That ($text -match 'checksum' -and -not (Test-Path $listed)) 'an app with the wrong checksum is never started'
    Set-App '1.0.0'
    Invoke-Setup get (@('app:test_app') + $at)
    Test-That ($text -match 'Installed Test App 1\.0\.0' -and (Test-Path "$root\Test App.exe")) 'an app is installed without questions'
    Set-App '1.1.0'
    Invoke-Setup get (@('app:test_app') + $at)
    Test-That ($text -match 'Installed Test App 1\.1\.0' -and (Get-ItemProperty $listed).DisplayVersion -eq '1.1.0') 'and updated in its place'
} finally { Remove-Item $listed -Recurse -ErrorAction SilentlyContinue }

Set-File "$u\settings\perfsuite\split_report.json" '{"works":false,"text":"Suite x\nState: y"}'
Invoke-Setup split-report $at
Test-That ($text -match 'State: y') "the game's split screen report is found"
Set-File "$u\settings\perfsuite\split_report.json" '{"works":true,"text":"State: y"}'
Invoke-Setup split-report $at
Test-That ($text -match 'Nothing to report') 'and not shown when it works'

# the maker's mods: found by themselves, updated only when they are installed
$repos = '[{"full_name":"kylemcgilvrey-star/beamng-trail-truck","name":"beamng-trail-truck","description":"A crawler"},{"full_name":"kylemcgilvrey-star/hill","name":"hill","topics":["beamng-mod"]},{"full_name":"kylemcgilvrey-star/website","name":"website","topics":[]}]'
Set-File "$root\hubfeed\maker-repos.json" $repos
function Set-Made($repo, $tag, $zip) { Set-File "$root\hubfeed\releases-kylemcgilvrey-star-$repo.json" "[{`"tag_name`":`"$tag`",`"published_at`":`"2026-12-01T10:00:00Z`",`"assets`":[{`"name`":`"$zip`",`"size`":$((Get-Item "$root\hubfeed\$zip").Length),`"browser_download_url`":`"https://x`",`"digest`":`"sha256:$((Get-FileHash "$root\hubfeed\$zip").Hash.ToLower())`"}]}]" }
foreach ($n in 1, 2, 3) { New-Mod "$root\hubfeed\trail_truck_v$n.zip" @{ 'vehicles\trail\info.json' = "{`"Name`":`"Trail $n`"}" } }
New-Mod "$root\hubfeed\hill.zip" @{ 'levels\hill2\info.json' = '{"title":"Hill"}' }
Set-Made 'beamng-trail-truck' v1 trail_truck_v1.zip; Set-Made hill v5 hill.zip
Invoke-Setup maker $at
Test-That ($text -match 'new  Trail truck  v1' -and $text -match 'new  Hill  v5' -and $text -notmatch 'website') "the maker's mods are found without a list"
Invoke-Setup update-mods $at
Test-That (-not (Get-ChildItem "$u\mods" -Filter 'trail*')) "what isn't installed stays away"
Invoke-Setup get (@('kylemcgilvrey-star/beamng-trail-truck') + $at)
Set-Made 'beamng-trail-truck' v2 trail_truck_v2.zip
Invoke-Setup maker $at
Test-That ($text -match 'update  Trail truck  v2') 'a new release is an update'
Invoke-Setup update-mods $at
Test-That ($text -match 'Updated Trail truck v2' -and (Get-FileHash "$u\mods\trail_truck_v1.zip").Hash -eq (Get-FileHash "$root\hubfeed\trail_truck_v2.zip").Hash -and @(Get-ChildItem "$u\mods" -Filter 'trail*').Count -eq 1 -and -not (Test-Path "$u\mods\hill.zip")) 'it takes the place of the installed one, under the same name'
Set-Made 'beamng-trail-truck' v2 trail_truck_v3.zip
Invoke-Setup update-mods $at
Test-That ((Get-FileHash "$u\mods\trail_truck_v1.zip").Hash -eq (Get-FileHash "$root\hubfeed\trail_truck_v3.zip").Hash) 'a replaced file in the same release counts too'
Invoke-Setup update-mods $at
Test-That ($text -notmatch 'Updated') 'and then there is nothing left to do'
Set-Made 'beamng-trail-truck' v4 trail_truck_v1.zip
Invoke-Setup update $at
Test-That ($text -match 'Updated Trail truck v4') 'the updater that starts with the game does it too'
Set-Made 'beamng-trail-truck' v5 trail_truck_v2.zip; Set-Kart '2.2'
$notes = Get-Content "$u\settings\perfsuite\hub.json" -Raw | ConvertFrom-Json; $notes | Add-Member askBeforeUpdating $true; Set-File "$u\settings\perfsuite\hub.json" ($notes | ConvertTo-Json -Depth 9)
Invoke-Setup update $at
Test-That ($text -notmatch 'Updated|is ready|is now version') 'unless the user switched that off, for karts too'
$env:PERFSUITE_TEST_FEED = $null
Invoke-Setup uninstall $at
Test-That ((Test-Path "$u\mods\car.zip") -and (Test-Path "$u\mods\big_truck.zip") -and -not (Test-Path "$u\mods\beamng_perfsuite.zip") -and -not (Test-Path "$u\perfsuite")) "uninstall leaves the user's own mods"

# ---- an update by itself, with a made-up release: setup with a few bytes more
$g = New-Game auto; $b = "$g\Bin64"; $u = "$g\user\current"; $at = @('/game', "`"$g`"")
$before = Get-Tree $g
Invoke-Setup install $at
$copy = "$u\perfsuite\Setup.exe"; $note = "$u\settings\perfsuite\update.json"
Test-That ((Get-FileHash $copy).Hash -eq (Get-FileHash $exe).Hash) 'setup leaves a copy of itself'
$feed = "$root\feed"; New-Item -ItemType Directory $feed | Out-Null
$new = "$feed\BeamNG-Performance-Suite-Setup.exe"
[IO.File]::WriteAllBytes($new, [IO.File]::ReadAllBytes($exe) + [byte[]](1, 2, 3))
Set-File "$feed\latest.json" '{"tag_name": "v99.0.0"}'
$env:PERFSUITE_TEST_FEED = $feed
$installed = $exe; $exe = $copy   # as the add-on does it
Set-File "$feed\SHA256.txt" "$('0' * 64)  BeamNG-Performance-Suite-Setup.exe"
Invoke-Setup update $at 1
Test-That ((Get-Content $note -Raw) -match '"failed"' -and -not (Test-Path "$u\perfsuite\Setup-99.0.0.exe")) 'a download with the wrong checksum is refused'
Set-File "$feed\SHA256.txt" "$((Get-FileHash $new).Hash)  BeamNG-Performance-Suite-Setup.exe"
Set-File "$u\settings\perfsuite\suite_request.json" '{"updates":false}'
Invoke-Setup update $at
Test-That ($text -match 'updates are off' -and -not (Test-Path "$u\perfsuite\Setup-99.0.0.exe")) 'switched off, nothing is downloaded'
Set-File "$u\settings\perfsuite\suite_request.json" '{"updates":true}'
Set-File "$b\BNGPerfSuite.addon64" 'old'
$mine = '{"GraphicAntialias":2,"GraphicAntialiasType":"smaa"}'; $was = Get-Content "$u\settings\settings.json" -Raw
Set-File "$u\settings\settings.json" $mine
Invoke-Setup update $at
for ($i = 0; $i -lt 90 -and -not ((Get-Content $note -Raw -ErrorAction Ignore) -match '"installed"|"failed"'); $i++) { Start-Sleep 1 }
Get-Content $note -Raw; Get-Content "$u\perfsuite\update.log" -Raw -ErrorAction Ignore
Test-That ((Get-Content $note -Raw) -match '"installed"') 'the update installs itself'
Test-That ((Get-Item "$b\BNGPerfSuite.addon64").Length -gt 1000) 'and replaces the add-on'
Test-That ((Get-FileHash $copy).Hash -eq (Get-FileHash $new).Hash) 'and the copy of setup, for the next time'
Test-That ((Get-Content "$u\settings\settings.json" -Raw) -eq $mine) "and leaves the game's settings alone"
Set-File "$u\settings\settings.json" $was
$exe = $installed; $env:PERFSUITE_TEST_FEED = $null
Start-Sleep 2
Invoke-Setup uninstall $at
$diff = Compare-Object $before (Get-Tree $g)
Test-That (-not $diff) "uninstall removes the updater and what the hub made too: $(($diff | ForEach-Object { "$($_.SideIndicator) $($_.InputObject)" }) -join '; ')"

# ---- the hub looks for a newer release when it opens: the real window, with a made-up release
$g = New-Game hubopen; $b = "$g\Bin64"; $u = "$g\user\current"; $at = @('/game', "`"$g`"")
Invoke-Setup install $at
$copy = "$u\perfsuite\Setup.exe"; $first = (Get-FileHash $copy).Hash; $next = (Get-FileHash $new).Hash
function Get-Hub { @(Get-Process | Where-Object { $_.Path -eq $copy -or $_.Path -eq "$copy.old" }) }
function Open-Hub([int]$seconds, [scriptblock]$until) {
    $script:hub = Start-Process $copy -ArgumentList ($at + '/test') -PassThru
    for ($i = 0; $i -lt $seconds -and -not (& $until); $i++) { Start-Sleep 1 }
}
function Close-Hub { Get-Hub | Stop-Process -Force; Start-Sleep 2 }
$env:PERFSUITE_TEST_FEED = $feed
Set-File "$b\BNGPerfSuite.addon64" 'old'
Set-File "$u\settings\perfsuite\suite.json" '{"menu":{"updates":false}}'
Open-Hub 20 { $false }
Test-That ((Get-FileHash $copy).Hash -eq $first -and -not $hub.HasExited) 'with updates switched off the hub opens and stays as it is'
Close-Hub
Set-File "$u\settings\perfsuite\suite.json" '{"menu":{"updates":true}}'
Set-File "$feed\SHA256.txt" "$('0' * 64)  BeamNG-Performance-Suite-Setup.exe"
Open-Hub 20 { $false }
Test-That ((Get-FileHash $copy).Hash -eq $first -and -not $hub.HasExited) 'a damaged update leaves the hub open and as it is'
Close-Hub
Set-File "$feed\SHA256.txt" "$next  BeamNG-Performance-Suite-Setup.exe"
Set-File "$u\settings\settings.json" $mine
Open-Hub 90 { $hub.HasExited -and (Get-Item "$b\BNGPerfSuite.addon64").Length -gt 1000 }
Start-Sleep 10
Test-That ($hub.HasExited -and (Get-FileHash $copy).Hash -eq $next) 'the hub replaces itself with the newer release when it opens'
Test-That ((Get-Item "$b\BNGPerfSuite.addon64").Length -gt 1000) 'and installs it'
Test-That ((Get-Hub).Count -eq 1) 'and is open again, once'
Test-That ((Get-Content "$u\settings\settings.json" -Raw) -eq $mine) "and leaves the game's settings alone"
Close-Hub
$env:PERFSUITE_TEST_FEED = $null

# ---- the real thing: what is on GitHub now, downloaded and installed as on a player's PC
$g = New-Game live; $u = "$g\user\current"
$online = $null; try { $online = (Invoke-RestMethod https://api.github.com/repos/kylemcgilvrey-star/beamng-perfsuite/releases -Headers $(if ($env:GH_TOKEN) { @{ Authorization = "Bearer $env:GH_TOKEN" } } else { @{} })) } catch { "GitHub didn't answer: $_" }
foreach ($kind in 'karts', 'apps') {
    $r = $online | Where-Object tag_name -eq $kind
    if (-not $r -or $r.body -notmatch "(?s)<!--\s*${kind}:(.*?)-->") { "Nothing online under $kind"; continue }
    foreach ($thing in ($Matches[1] | ConvertFrom-Json)) {
        $log = "$root\live.txt"; Remove-Item $log -ErrorAction Ignore
        $what = "$($kind.TrimEnd('s')):$($thing.id)"
        $p = Start-Process $exe -ArgumentList @('/get', $what, '/game', "`"$g`"", '/log', "`"$log`"") -Wait -PassThru
        $text = Get-Content $log -Raw -ErrorAction Ignore; "== live $what"; $text
        if ($text -match 'so many questions') { 'GitHub is counting this runner''s questions; not tested'; continue }
        Test-That ($p.ExitCode -eq 0 -and $text -match [regex]::Escape($thing.version)) "$($thing.name) $($thing.version) installs from GitHub"
        if ($kind -eq 'karts') { Test-That ((Get-ChildItem "$u\mods" -Filter "$($thing.id)*.zip").Count -eq 1) 'and is with the mods' }
    }
}

Remove-Item $root -Recurse -Force
"$ok passed, $($bad.Count) failed"
if ($bad) { "::error::" + ($bad -join '%0A'); exit 1 }
