# What the suite costs the game's recording threads with its features off: a made-up game (native/cost) runs without ReShade, with ReShade
# alone, and with the whole suite. -Compare adds earlier releases, e.g. -Compare 1.9.0,1.21.0 (needs GH_TOKEN).
param([string[]]$Compare = @())
$ErrorActionPreference = 'Stop'
cmake -S native/cost -B build-cost -A x64 | Out-Null
cmake --build build-cost --config Release
if ($LASTEXITCODE) { '::error::the speed test was not built'; exit 1 }
$bench = (Resolve-Path build-cost/Release/cost.exe).Path
$root = Join-Path ([IO.Path]::GetTempPath()) "perfsuite-speed-$(Get-Random)"
function Set-File($path, $text) { New-Item -ItemType Directory -Force (Split-Path $path) | Out-Null; [IO.File]::WriteAllText($path, $text) }
function New-Game($name, $setup) {
    $g = "$root\$name"
    Set-File "$g\startup.ini" "[filesystem]`r`nUserPath = user`r`n"
    New-Item -ItemType Directory -Force "$g\Bin64" | Out-Null
    Copy-Item $bench "$g\Bin64\BeamNG.drive.x64.exe"
    Set-File "$g\user\current\settings\settings.json" "{`n  `"fpsLimit`":45`n}"
    if ($setup) {
        $p = Start-Process $setup -ArgumentList '/install', '/game', "`"$g`"", '/test', '/log', "`"$g\log.txt`"" -Wait -PassThru
        if ($p.ExitCode -or -not (Test-Path "$g\Bin64\dxgi.dll")) { Get-Content "$g\log.txt" -ErrorAction Ignore; "::error::$name wasn't installed ($($p.ExitCode))"; exit 1 }
        Remove-Item "$g\user\current\perfsuite\Setup.exe" -ErrorAction Ignore   # no update check in the middle
    }
    $g
}
function Set-Features($g, [bool]$on) {
    $t = "$on".ToLower()
    Set-File "$g\user\current\settings\perfsuite\framewarp_request.json" "{`"enabled`":$t}"
    Set-File "$g\user\current\settings\perfsuite\suite_request.json" '{"reflex":"off","updates":false}'
    $q = "$g\Bin64\BeamRT\presets\Quality.json"
    if (Test-Path $q) { [IO.File]::WriteAllText("$g\Bin64\BeamRT\active.json", ((Get-Content $q -Raw) -replace '"enabled":\s*true', "`"enabled`": $t")) }
}
$now = (Resolve-Path out/BeamNG-Performance-Suite-Setup.exe).Path
$runs = [ordered]@{}
$runs['the game alone'] = @((New-Game plain $null), $false)
$g = New-Game reshade $now
Get-ChildItem "$g\Bin64\*.addon64" | Remove-Item
$runs['ReShade alone'] = @($g, $false)
$g = New-Game suite $now
$runs['this version, features off'] = @($g, $false)
$runs['this version, features on'] = @($g, $true)
foreach ($v in $Compare | ForEach-Object { $_ -split '[ ,]+' } | Where-Object { $_ }) {
    gh release download "v$v" -p 'BeamNG-Performance-Suite-Setup.exe' -O "$root\$v.exe" --clobber
    $g = New-Game $v "$root\$v.exe"
    $runs["$v, features off"] = @($g, $false)
    $runs["$v, features on"] = @($g, $true)
}
$got = @{}
foreach ($round in 1..3) { foreach ($n in $runs.Keys) {   # in turns, so a busy moment of the machine doesn't hit one of them only
    $g, $on = $runs[$n]
    Set-Features $g $on
    $out = "$root\out.txt"
    $p = Start-Process "$g\Bin64\BeamNG.drive.x64.exe" -ArgumentList '5' -WorkingDirectory "$g\Bin64" -RedirectStandardOutput $out -PassThru
    if (-not $p.WaitForExit(90000)) { $p.Kill(); "::error::$n hung"; exit 1 }
    $text = Get-Content $out -Raw
    if ($text -notmatch 'ns per draw: ([\d.]+)') { $text; Get-Content "$g\Bin64\ReShade.log" -Tail 40 -ErrorAction Ignore; "::error::$n didn't run: $text"; exit 1 }
    $got[$n] = @($got[$n]) + [double]::Parse($Matches[1], [Globalization.CultureInfo]::InvariantCulture) | Where-Object { $_ }
} }
'SPEED recording one draw, in nanoseconds, best of three (all three)'
$best = @{}
foreach ($n in $runs.Keys) { $best[$n] = ($got[$n] | Measure-Object -Minimum).Minimum; 'SPEED {0,-32} {1,7:0}   ({2})' -f $n, $best[$n], (($got[$n] | ForEach-Object { '{0:0}' -f $_ }) -join ', ') }
foreach ($n in 'suite') {
    $log = Get-Content "$root\$n\Bin64\ReShade.log" -Raw
    $log -split "`n" | Select-String 'add-on|HUD search|ERROR' | Select-Object -First 25 | ForEach-Object { "LOG $_" }
    if ($log -notmatch 'HUD search') { '::error::Frame Warp did not say whether it watches the draws, so this test proves nothing'; exit 1 }
}
$ini = Get-Content "$root\suite\Bin64\ReShade.ini" -Raw
if ($ini -notmatch 'DisabledAddons=.*Generic Depth') { "::error::ReShade's depth search is still on"; exit 1 }
# Off has to mean off: no more than ReShade itself, with some room for a noisy machine.
if ($best['this version, features off'] -gt $best['ReShade alone'] * 1.15 + 5) { "::error::with every feature off the suite still costs time: $([int]$best['this version, features off']) ns per draw, ReShade alone $([int]$best['ReShade alone'])"; exit 1 }
Remove-Item $root -Recurse -Force -ErrorAction Ignore
exit 0
