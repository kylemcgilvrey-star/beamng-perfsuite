# Builds out\BeamNG-Performance-Suite-Setup.exe from installer\payload. Signs with a certificate file when SIGN_PFX (base64) is set.
$ErrorActionPreference = 'Stop'
$version = (Get-Content VERSION -Raw).Trim()
function Set-Signature([string[]]$files) {
    if (-not $env:SIGN_PFX) { return }
    $pfx = Join-Path $env:RUNNER_TEMP 'sign.pfx'
    [IO.File]::WriteAllBytes($pfx, [Convert]::FromBase64String($env:SIGN_PFX))
    $tool = (Get-ChildItem "${env:ProgramFiles(x86)}\Windows Kits\10\bin\*\x64\signtool.exe" | Sort-Object FullName | Select-Object -Last 1).FullName
    & $tool sign /q /f $pfx /p $env:SIGN_PFX_PASSWORD /fd sha256 /tr http://timestamp.digicert.com /td sha256 $files
    $code = $LASTEXITCODE
    Remove-Item $pfx
    if ($code) { throw 'Signing failed' }
}
Set-Signature (Get-ChildItem installer/payload/* -Include *.exe, *.addon64).FullName
$log = dotnet build installer/Setup.csproj -c Release -o out "-p:Version=$version" --nologo -v q 2>&1
$code = $LASTEXITCODE
$log
if ($code) { '::error::' + (($log | Select-String 'error' | Select-Object -Unique -First 20) -join '%0A'); exit 1 }
Get-ChildItem out -Exclude 'BeamNG-Performance-Suite-Setup.exe' | Remove-Item -Recurse
Set-Signature (Get-Item out/BeamNG-Performance-Suite-Setup.exe).FullName
$sha = (Get-FileHash out/BeamNG-Performance-Suite-Setup.exe).Hash
"$sha  BeamNG-Performance-Suite-Setup.exe" | Set-Content out/SHA256.txt
Get-ChildItem out | Select-Object Name, Length
