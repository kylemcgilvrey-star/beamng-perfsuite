# Packs beamrt\out\BeamRT-Setup.exe from out\RelWithDebInfo, the game mod and the presets. Needs Inno Setup 6.
# -Parts: only out\beamrt-parts.zip, which the Performance Suite's setup carries. Doesn't need Inno Setup.
param([switch]$Parts)
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."
$version = (Get-Content VERSION -Raw).Trim()
$pay = 'out/payload'
if (Test-Path $pay) { Remove-Item $pay -Recurse }
New-Item -ItemType Directory -Force "$pay/presets" | Out-Null
Copy-Item out/RelWithDebInfo/BeamRT.addon64, installer/beamrt-setup.ps1, installer/Uninstall-BeamRT.cmd, installer/THIRD_PARTY.md, README.md, VERSION $pay
Copy-Item presets/*.json "$pay/presets"
python tools/pack_mod.py "$pay/beamrt.zip"
if ($LASTEXITCODE) { throw 'The game mod could not be packed' }
if ($Parts) {
    Compress-Archive "$pay/*" out/beamrt-parts.zip -Force
    Get-Item out/beamrt-parts.zip | Select-Object Name, Length
    exit 0
}
$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe", "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Install Inno Setup 6 (winget install JRSoftware.InnoSetup)' }
& $iscc /Q "/DVersion=$version" installer/BeamRT.iss
if ($LASTEXITCODE) { throw 'Inno Setup failed' }
"$((Get-FileHash out/BeamRT-Setup.exe).Hash)  BeamRT-Setup.exe" | Set-Content out/SHA256.txt
Get-Content out/SHA256.txt
