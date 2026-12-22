# Runs the finished BeamRT-Setup.exe on Windows against a made-up game folder, then the entry in Windows' Apps list. Usage: pwsh tests/setup_exe_test.ps1
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."
$root = "$env:TEMP\beamrt exe $([guid]::NewGuid().ToString('N').Substring(0, 6))"
$bin = "$root\BeamNG.drive\Bin64"
$key = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\BeamRT'
$bad = @()
New-Item -ItemType Directory -Force $bin, "$root\user\current\settings" | Out-Null
'game' | Set-Content "$bin\BeamNG.drive.x64.exe"
"[filesystem]`r`nUserPath = $root\user" | Set-Content "$root\BeamNG.drive\startup.ini"
$files = { (Get-ChildItem $root -Recurse -File | Where-Object FullName -NotMatch 'BeamRT_backup').FullName | Sort-Object }
$before = & $files
$p = Start-Process out\BeamRT-Setup.exe "/VERYSILENT /SUPPRESSMSGBOXES /LOG=`"$root.log`" /DIR=`"$bin`"" -PassThru -Wait
if ($p.ExitCode) { $bad += "setup ended with $($p.ExitCode)" }
if (Test-Path "$bin\BeamRT\install.log") { Get-Content "$bin\BeamRT\install.log" } else { $bad += 'no install.log'; Get-Content "$root.log" | Select-Object -Last 40 }
foreach ($f in "$bin\BeamRT.addon64", "$bin\dxgi.dll", "$bin\BeamRT\presets\Quality.json", "$root\user\current\mods\beamrt.zip") { if (-not (Test-Path $f)) { $bad += "missing: $f" } }
if (-not (Test-Path $key)) { $bad += "not in Windows' Apps list" }
else {
    $c = (Get-ItemProperty $key).UninstallString
    $parts = [regex]::Match($c, '^(\S+) (.*)$')
    $u = Start-Process $parts.Groups[1].Value $parts.Groups[2].Value -PassThru -Wait -NoNewWindow
    if ($u.ExitCode) { $bad += "uninstall ended with $($u.ExitCode)" }
    if (Test-Path $key) { $bad += 'the Apps entry is still there' }
}
$d = Compare-Object @($before) @(& $files)
if ($d) { $bad += "left behind or lost: $(($d | ForEach-Object { $_.InputObject + $_.SideIndicator }) -join ', ')" }
# Again, and away with the file in Bin64
$p = Start-Process out\BeamRT-Setup.exe "/VERYSILENT /SUPPRESSMSGBOXES /DIR=`"$bin`"" -PassThru -Wait
if ($p.ExitCode) { $bad += "the second setup ended with $($p.ExitCode)" }
$said = '' | cmd /c call "$bin\Uninstall-BeamRT.cmd" 2>&1 | Out-String
$said
if ($said -match 'cannot be found') { $bad += 'Uninstall-BeamRT.cmd trips over its own removal' }
$d = Compare-Object @($before) @(& $files)
if ($d) { $bad += "Uninstall-BeamRT.cmd left behind or lost: $(($d | ForEach-Object { $_.InputObject + $_.SideIndicator }) -join ', ')" }
# A folder without the game
$p = Start-Process out\BeamRT-Setup.exe "/VERYSILENT /SUPPRESSMSGBOXES /DIR=`"$root\user`"" -PassThru -Wait
if (-not $p.ExitCode) { $bad += 'a folder without the game was accepted' }
Remove-Item $root -Recurse -Force
if ($bad) { "::error::" + ($bad -join '%0A'); exit 1 }
'setup exe: installed, removed, nothing left'
exit 0
