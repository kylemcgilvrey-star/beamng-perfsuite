# BeamRT setup: installs, checks and uninstalls. Works in the PowerShell that comes with Windows. BeamRT-Setup.exe runs it; it also works alone:
#   powershell -ExecutionPolicy Bypass -File beamrt-setup.ps1 -Install            finds the game through Steam
#   powershell -ExecutionPolicy Bypass -File beamrt-setup.ps1 -Uninstall
#   powershell -ExecutionPolicy Bypass -File beamrt-setup.ps1 -SetRr "C:\...\nvngx_dlssd.dll"      uses this Ray Reconstruction file; auto: the newest on this PC
#   powershell -ExecutionPolicy Bypass -File beamrt-setup.ps1 -ListRr                             shows the ones on this PC
# It never changes or deletes files of the DLSS 5 mod or of FrameWarp. Nothing is sent anywhere; the only download is
# ReShade from its own site, and only when the game doesn't have it.
param([switch]$Install, [switch]$Uninstall, [switch]$FindGame, [switch]$ListRr, [string]$SetRr = '', [string]$Bin64 = '', [string]$User = '', [string]$Payload = '', [string]$ReShadeDll = '', [string]$Report = '')
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 2

$Exe = 'BeamNG.drive.x64.exe'
$ReShadeUrl = 'https://reshade.me/downloads/ReShade_Setup_6.9.1_Addon.exe'
$ReShadeSha = 'BBC176D567B1C4F68B91F1362FB24F3F607104A494F431D99427C2D819551F5A'
$ReShadeDllSha = 'DF86E94E6ED75C8CC19866A33064CA6467E6122F8BCDB595F8D234241540852B'
$OnWindows = $env:OS -eq 'Windows_NT'
# Started from PowerShell 7, Windows PowerShell inherits its module folders and then lacks commands of its own.
if ($OnWindows -and $PSVersionTable.PSVersion.Major -lt 6) { $env:PSModulePath = "$PSHOME\Modules" }
$script:Lines = New-Object Collections.ArrayList

function Say([string]$text) { [void]$script:Lines.Add($text); Write-Host $text }
function Sha([string]$file) { (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash }
function Write-Text([string]$file, [string]$text) { [IO.File]::WriteAllText($file, $text, (New-Object Text.UTF8Encoding $false)) }
function Test-Running { $OnWindows -and @(Get-Process -Name 'BeamNG.drive*' -ErrorAction SilentlyContinue).Count -gt 0 }

# ---------------------------------------------------------------- finding things

function Get-Drives { if ($OnWindows) { [IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady } | ForEach-Object { $_.RootDirectory.FullName } } }
function Get-SteamLibraries {
    $roots = @()
    if ($OnWindows) {
        foreach ($k in @('HKCU:\Software\Valve\Steam', 'SteamPath'), @('HKLM:\SOFTWARE\WOW6432Node\Valve\Steam', 'InstallPath'), @('HKLM:\SOFTWARE\Valve\Steam', 'InstallPath')) {
            $v = (Get-ItemProperty -Path $k[0] -ErrorAction SilentlyContinue)
            if ($v -and $v.PSObject.Properties[$k[1]]) { $roots += $v.($k[1]) -replace '/', '\' }
        }
    }
    if ($env:BEAMRT_TEST_STEAM) { $roots = @($env:BEAMRT_TEST_STEAM) }
    $all = @($roots)
    foreach ($r in $roots) {
        $vdf = Join-Path $r 'steamapps/libraryfolders.vdf'
        if (Test-Path -LiteralPath $vdf) { foreach ($m in [regex]::Matches([IO.File]::ReadAllText($vdf), '"path"\s+"([^"]+)"')) { $all += $m.Groups[1].Value -replace '\\\\', '\' } }
    }
    # Libraries that Steam's own list misses, for instance after Windows was installed again.
    if (-not $env:BEAMRT_TEST_STEAM) { foreach ($d in @(Get-Drives)) { foreach ($n in 'SteamLibrary', 'Steam', 'Program Files (x86)\Steam', 'Games\SteamLibrary', 'Games\Steam') { $all += (Join-Path $d $n) } } }
    $all | Where-Object { $_ -and (Test-Path -LiteralPath (Join-Path $_ 'steamapps')) } | Select-Object -Unique
}
function Find-Bin64 {
    # The one Steam itself knows first: a folder left behind in another library can still hold an old copy.
    foreach ($l in @(Get-SteamLibraries | Sort-Object { -not (Test-Path -LiteralPath (Join-Path $_ 'steamapps/appmanifest_284160.acf')) })) {
        $p = Join-Path $l 'steamapps/common/BeamNG.drive/Bin64'
        if (Test-Path -LiteralPath (Join-Path $p $Exe)) { return (Resolve-Path -LiteralPath $p).ProviderPath }
    }
}
# Accepts Bin64, the game folder above it, or the game's exe.
function Resolve-Bin64([string]$path) {
    $path = $path.Trim().Trim('"')
    if (Test-Path -LiteralPath $path -PathType Leaf) { $path = Split-Path -Parent $path }
    foreach ($p in $path, (Join-Path $path 'Bin64')) { if (Test-Path -LiteralPath (Join-Path $p $Exe)) { return [IO.Path]::GetFullPath((Resolve-Path -LiteralPath $p).ProviderPath).TrimEnd('\', '/', '.') } }
}
function Find-User([string]$bin) {
    $root = Split-Path -Parent $bin
    $ini = Join-Path $root 'startup.ini'
    if (Test-Path -LiteralPath $ini) {
        $section = ''
        foreach ($line in [IO.File]::ReadAllLines($ini)) {
            if ($line -match '^\s*\[(.+)\]') { $section = $Matches[1] }
            elseif ($section -eq 'filesystem' -and $line -match '^\s*UserPath\s*=\s*"?([^"]+?)"?\s*$') {
                $p = $Matches[1]
                if (-not [IO.Path]::IsPathRooted($p)) { $p = [IO.Path]::GetFullPath((Join-Path $root $p)) }
                if ((Test-Path -LiteralPath (Join-Path $p 'settings')) -and -not (Test-Path -LiteralPath (Join-Path $p 'current'))) { return $p }
                return (Join-Path $p 'current')
            }
        }
    }
    Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'BeamNG\BeamNG.drive\current'
}
function Test-Nvidia([string]$file) {
    if ($env:BEAMRT_TEST_STEAM) { return ([IO.File]::ReadAllText($file) -match 'NVIDIA-SIGNED') }   # the tests have no signed files
    $s = Get-AuthenticodeSignature -LiteralPath $file
    $s.Status -eq 'Valid' -and $s.SignerCertificate.Subject -match 'O="?NVIDIA Corporation'
}
function Get-Version([string]$file) { $v = (Get-Item -LiteralPath $file).VersionInfo; if ($v -and $v.FileVersion) { '{0}.{1}.{2}.{3}' -f $v.FileMajorPart, $v.FileMinorPart, $v.FileBuildPart, $v.FilePrivatePart } else { '0.0.0.0' } }
function Test-ReShade([string]$file) {
    if (-not (Test-Path -LiteralPath $file)) { return $false }
    if ($env:BEAMRT_TEST_STEAM) { return ([IO.File]::ReadAllText($file) -match 'RESHADE') }
    (Get-Item -LiteralPath $file).VersionInfo.ProductName -eq 'ReShade'
}

# Every graphics mod in the game folder, for the log. Only read.
function Get-Mods([string]$bin) {
    $seen = @()
    foreach ($f in Get-ChildItem -LiteralPath $bin -Recurse -File -ErrorAction SilentlyContinue) {
        if ($f.FullName -match 'BeamRT_backup|PerfSuiteBackup') { continue }
        if ($f.Name -match '^(nvngx.*\.dll|sl\..*\.dll|.*\.addon64|dxgi\.dll|d3d12\.dll|version\.dll|winmm\.dll|dbghelp\.dll|OptiScaler.*|renodx.*|BeamNGNative.*|reshade.*\.dll)$') { $seen += $f }
    }
    $seen
}

# ---------------------------------------------------------------- the manifest: what was put where, and what was there before

function Read-Manifest([string]$bin) {
    $f = Join-Path $bin 'BeamRT/manifest.json'
    $m = @{ version = ''; user = ''; rr = ''; items = New-Object Collections.ArrayList }
    if (Test-Path -LiteralPath $f) {
        $j = ConvertFrom-Json ([IO.File]::ReadAllText($f))
        $m.version = $j.version; $m.user = $j.user
        if ($j.PSObject.Properties['rr']) { $m.rr = $j.rr }   # the Ray Reconstruction file the user picked, empty: found by itself
        foreach ($i in $j.items) { [void]$m.items.Add(@{ root = $i.root; path = $i.path; sha = $i.sha; backup = $i.backup }) }
    }
    $m
}
function Save-Manifest([string]$bin, $m, [string]$backup) {
    $items = @($m.items | ForEach-Object { [pscustomobject]@{ root = $_.root; path = $_.path; sha = $_.sha; backup = $_.backup } })
    $text = ConvertTo-Json -Depth 4 ([pscustomobject]@{ version = $m.version; user = $m.user; rr = $m.rr; items = $items })
    [void](New-Item -ItemType Directory -Force (Join-Path $bin 'BeamRT'))
    Write-Text (Join-Path $bin 'BeamRT/manifest.json') $text
    if ($backup) { [void](New-Item -ItemType Directory -Force $backup); Write-Text (Join-Path $backup 'manifest.json') $text }
}
function Full($m, [string]$bin, [string]$root, [string]$path) { Join-Path $(if ($root -eq 'user') { $m.user } else { $bin }) $path }

# Puts one file in place. A different file that was there before is kept, and comes back on uninstall.
function Place($m, [string]$bin, [string]$backup, [string]$source, [string]$root, [string]$path) {
    $target = Full $m $bin $root $path
    $sha = Sha $source
    $ours = $m.items | Where-Object { $_.root -eq $root -and $_.path -eq $path } | Select-Object -First 1
    if (Test-Path -LiteralPath $target) {
        $have = Sha $target
        if ($have -eq $sha -and -not $ours) { return }   # the user's own, identical: stays the user's
        if (-not $ours -or ($have -ne $ours.sha -and $have -ne $sha)) {
            $keep = Join-Path $backup "$root/$path"
            [void](New-Item -ItemType Directory -Force (Split-Path -Parent $keep))
            Copy-Item -LiteralPath $target $keep
            if (-not $ours) { $ours = @{ root = $root; path = $path; sha = ''; backup = $keep.Substring($bin.Length).TrimStart('\', '/') }; [void]$m.items.Add($ours) }
        }
    }
    [void](New-Item -ItemType Directory -Force (Split-Path -Parent $target))
    Copy-Item -LiteralPath $source "$target.new" -Force   # next to it first, so a full disk never leaves half a file
    if ((Sha "$target.new") -ne $sha) { Remove-Item -LiteralPath "$target.new"; throw "Copying $path failed. Is the disk full?" }
    Move-Item -LiteralPath "$target.new" $target -Force
    if (-not $ours) { $ours = @{ root = $root; path = $path; sha = ''; backup = '' }; [void]$m.items.Add($ours) }
    $ours.sha = $sha
    Save-Manifest $bin $m $backup
}

# Takes one placed file away again and brings back what was there. False: something else changed it since, so it stays.
function Take-Back($m, [string]$bin, $i) {
    $f = Full $m $bin $i.root $i.path
    $gone = $true
    if (Test-Path -LiteralPath $f) {
        if ($i.sha -eq '*' -or (Sha $f) -eq $i.sha) { Remove-Item -LiteralPath $f -Force } else { $gone = $false }
    }
    if ($i.backup) {
        $keep = Join-Path $bin $i.backup
        if (-not (Test-Path -LiteralPath $f) -and (Test-Path -LiteralPath $keep)) { Copy-Item -LiteralPath $keep $f; Say "Put back $($i.path)" }
    }
    $gone
}

# ---------------------------------------------------------------- ReShade and Ray Reconstruction

function Get-ReShade {
    if ($ReShadeDll) { return $ReShadeDll }
    Say 'Downloading ReShade 6.9.1 with add-on support from reshade.me'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $tmp = Join-Path ([IO.Path]::GetTempPath()) "beamrt-$([guid]::NewGuid().ToString('N'))"
    [void](New-Item -ItemType Directory $tmp)
    $setup = Join-Path $tmp 'setup.exe'
    $ProgressPreference = 'SilentlyContinue'
    Invoke-WebRequest $ReShadeUrl -OutFile $setup -UseBasicParsing
    if ((Sha $setup) -ne $ReShadeSha) { throw "ReShade's download isn't the file this setup was made for, so it wasn't used." }
    # A program with a zip behind it. Offsets in that zip count from its own start.
    $all = [IO.File]::ReadAllBytes($setup)
    $end = $all.Length - 22
    while ($end -ge 0 -and [BitConverter]::ToUInt32($all, $end) -ne 0x06054b50) { $end-- }
    $start = $end - [BitConverter]::ToInt32($all, $end + 12) - [BitConverter]::ToInt32($all, $end + 16)
    Add-Type -AssemblyName System.IO.Compression
    $zip = New-Object IO.Compression.ZipArchive (New-Object IO.MemoryStream $all, $start, ($all.Length - $start))
    $dll = Join-Path $tmp 'ReShade64.dll'
    $in = $zip.GetEntry('ReShade64.dll').Open(); $out = [IO.File]::Create($dll)
    $in.CopyTo($out); $out.Close(); $in.Close(); $zip.Dispose()
    if ((Sha $dll) -ne $ReShadeDllSha) { throw "ReShade's file doesn't match the tested one." }
    $dll
}
function Install-ReShade($m, [string]$bin, [string]$backup) {
    foreach ($n in 'dxgi.dll', 'd3d12.dll', 'ReShade64.dll') {
        $f = Join-Path $bin $n
        if (-not (Test-ReShade $f)) { continue }
        if ($env:BEAMRT_TEST_STEAM) { Say "ReShade is there already ($n): left as it is"; return }
        $v = [version](Get-Version $f)
        if ($v -lt [version]'6.9.1') { throw "ReShade $v ($n) is too old for BeamRT. Install ReShade 6.9.1 or newer with full add-on support from reshade.me, then run this setup again. Nothing was changed." }
        if ((Get-AuthenticodeSignature -LiteralPath $f).Status -eq 'Valid') { throw "The installed ReShade ($n) is the edition without add-on support. Install the one with full add-on support from reshade.me, then run this setup again. Nothing was changed." }
        Say "ReShade $v with add-on support is there already ($n): left as it is"
        return
    }
    $slot = @('dxgi.dll', 'd3d12.dll') | Where-Object { -not (Test-Path -LiteralPath (Join-Path $bin $_)) } | Select-Object -First 1
    if (-not $slot) { throw 'dxgi.dll and d3d12.dll are both used by other mods, and neither is ReShade. BeamRT loads through ReShade and will not replace them. Nothing was changed.' }
    if ($slot -ne 'dxgi.dll') { Say 'dxgi.dll belongs to another mod and stays. ReShade goes into the free d3d12.dll slot' }
    $dll = Get-ReShade
    Place $m $bin $backup $dll 'game' $slot
    if (-not (Test-Path -LiteralPath (Join-Path $bin 'ReShade.ini'))) {
        $ini = Join-Path ([IO.Path]::GetTempPath()) "beamrt-$([guid]::NewGuid().ToString('N')).ini"
        # Its menu on Shift+F3: the default key, Home, recovers the car in BeamNG.
        Write-Text $ini "[INPUT]`r`nForceShortcutModifiers=1`r`nKeyOverlay=114,0,1,0`r`n`r`n[OVERLAY]`r`nTutorialProgress=4`r`n"
        Place $m $bin $backup $ini 'game' 'ReShade.ini'
        ($m.items | Where-Object { $_.path -eq 'ReShade.ini' }).sha = '*'   # ReShade writes to it
        Save-Manifest $bin $m $backup
        Remove-Item -LiteralPath $ini
    }
    Say "Installed ReShade 6.9.1 as $slot"
}

# Ray Reconstruction is NVIDIA's file. BeamRT doesn't come with it: it uses one that is on this PC already.
$RrName = 'nvngx_dlssd.dll'
$NotOurs = 'BeamRT_backup|PerfSuiteBackup|\$Recycle\.Bin'

# Folders without access and links are passed over, where Get-ChildItem or one AllDirectories call would stop or go in circles.
function Search-Folder([string]$root, $clock, [int]$limit, [int]$depth = 12) {
    $todo = New-Object Collections.Stack
    $todo.Push(@($root, 0))
    while ($todo.Count) {
        if ($clock.Elapsed.TotalSeconds -gt $limit) { $script:CutShort = $true; return }
        $at, $level = $todo.Pop()
        try {
            [IO.Directory]::GetFiles($at, $RrName)
            if ($level -lt $depth) { foreach ($d in [IO.Directory]::GetDirectories($at)) { if (-not ([IO.File]::GetAttributes($d) -band [IO.FileAttributes]::ReparsePoint)) { $todo.Push(@($d, ($level + 1))) } } }
        } catch { }
    }
}
# Every copy signed by NVIDIA, the best first.
function Get-RayReconstruction([string]$bin) {
    $script:CutShort = $false
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $files = @(Search-Folder $bin $clock 60)
    if ($OnWindows) {
        $files += @(Get-ChildItem "$env:ProgramData\NVIDIA\NGX\models\dlssd" -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.bin', '.dll' } | ForEach-Object { $_.FullName })
        $files += @(Get-ChildItem "$env:windir\System32\DriverStore\FileRepository\nv*" -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName $RrName } | Where-Object { Test-Path -LiteralPath $_ })
    }
    $roots = @(Get-SteamLibraries | ForEach-Object { Join-Path $_ 'steamapps/common' })
    if ($OnWindows -and -not $env:BEAMRT_TEST_STEAM) {
        $roots += @(Get-ChildItem "$env:ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item" -ErrorAction SilentlyContinue | ForEach-Object { if ([IO.File]::ReadAllText($_.FullName) -match '"InstallLocation"\s*:\s*"([^"]+)"') { $Matches[1] -replace '\\\\', '\' } })
        foreach ($d in @(Get-Drives)) { foreach ($n in 'Epic Games', 'XboxGames', 'GOG Games', 'EA Games', 'Games', 'Program Files\Epic Games', 'Program Files\EA Games', 'Program Files (x86)\GOG Galaxy\Games', 'Program Files (x86)\Ubisoft\Ubisoft Game Launcher\games') { $roots += (Join-Path $d $n) } }
        $roots += (Join-Path ([Environment]::GetFolderPath('UserProfile')) 'Downloads'), [Environment]::GetFolderPath('Desktop')
    }
    # With one in hand, a newer one is only worth a short wait.
    foreach ($r in @($roots | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique)) { $files += @(Search-Folder $r $clock $(if ($files.Count) { 40 } else { 120 })) }
    $good = @($files | Where-Object { $_ -and $_ -notmatch $NotOurs } | Select-Object -Unique | Where-Object { Test-Nvidia $_ } | ForEach-Object { [pscustomobject]@{ path = $_; version = [version](Get-Version $_) } })
    # The SDK's development build writes text over the picture. NGX's own store holds the same models under other names.
    $good | Sort-Object @{ e = { $_.path -match '[\\/]dev[\\/][^\\/]+$' } }, @{ e = { $_.version }; Descending = $true }, @{ e = { $_.path -notmatch '\.dll$' } }
}
function Get-RrItems($m) { @($m.items | Where-Object { $_.root -eq 'game' -and (Split-Path -Leaf $_.path) -eq $RrName }) }

function Test-Picked([string]$file) {
    if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "There is no file $file." }
    $name = Split-Path -Leaf $file
    if ($name -notmatch '^nvngx_dlssd.*\.dll$' -and -not ($name -match '\.bin$' -and $file -match '[\\/]dlssd[\\/]')) {
        if ($name -match '^nvngx_dlss') { throw "$name is another part of DLSS. Ray Reconstruction is $RrName, with a d at the end." }
        throw "$name isn't Ray Reconstruction. The file is called $RrName."
    }
    if (-not (Test-Nvidia $file)) { throw "$name isn't signed by NVIDIA, so it wasn't used. It may be damaged or changed." }
}

# $choice: a file, 'auto', or empty to go on with what was chosen before.
function Install-RayReconstruction($m, [string]$bin, [string]$backup, [string]$choice = '') {
    $file = $null
    if ($choice -and $choice -ne 'auto') { Test-Picked $choice; $file = $choice; $m.rr = $choice }
    elseif ($choice -eq 'auto') {
        $mine = @(Get-RrItems $m)
        $paths = @($mine | ForEach-Object { [IO.Path]::GetFullPath((Join-Path $bin $_.path)) })
        # Without another copy anywhere, the placed ones are all there is, and stay.
        if ($mine.Count -and (@($mine | Where-Object { $_.backup }).Count -or @(Get-RayReconstruction $bin | Where-Object { $paths -notcontains [IO.Path]::GetFullPath($_.path) }).Count)) {
            foreach ($i in $mine) { if (Take-Back $m $bin $i) { $m.items.Remove($i) } }
            Save-Manifest $bin $m ''
        }
        $m.rr = ''
    } elseif ($m.rr) {
        $placed = Join-Path $bin $RrName   # the copy: the original may be gone from where it was picked
        if (Test-Path -LiteralPath $placed) { $file = $placed } elseif (Test-Path -LiteralPath $m.rr) { $file = $m.rr }
        else { Say "The Ray Reconstruction file you picked is gone ($($m.rr)). Looking for another"; $m.rr = '' }
    }
    if (-not $file) {
        $best = @(Get-RayReconstruction $bin) | Select-Object -First 1
        if (-not $best) {
            Say "Ray Reconstruction ($RrName) was not found on this PC$(if ($script:CutShort) { ' in the time setup gives the search' }). BeamRT asks the driver for it when the game starts."
            Say 'If it then says it is missing: update the NVIDIA driver, or open the Performance Suite setup, press Files next to BeamRT, and pick the file.'
            return
        }
        $file = $best.path
    }
    Say "Ray Reconstruction $(Get-Version $file), signed by NVIDIA$(if ($m.rr) { ', picked by you' }): $file"
    # NGX looks next to the DLSS file that the game loads. Copies that were there stay as they are, unless the user picked one.
    $dirs = @(Get-ChildItem -LiteralPath $bin -Recurse -File -Filter 'nvngx_dlss.dll' -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch "$NotOurs|_disabled" } | ForEach-Object { $_.DirectoryName })
    foreach ($d in (@($bin) + $dirs | Select-Object -Unique)) {
        $rel = (Join-Path $d $RrName).Substring($bin.Length).TrimStart('\', '/')
        $mine = @($m.items | Where-Object { $_.path -eq $rel }).Count -gt 0
        if (-not $m.rr -and -not $mine -and (Test-Path -LiteralPath (Join-Path $bin $rel))) { continue }
        if ($file -ne (Join-Path $bin $rel)) { Place $m $bin $backup $file 'game' $rel }
    }
}

function Set-RayReconstruction([string]$bin, [string]$choice) {
    if (Test-Running) { throw 'BeamNG.drive is running. Close it, then try again.' }
    if (-not (Test-Path -LiteralPath (Join-Path $bin 'BeamRT/manifest.json'))) { throw "BeamRT isn't installed in $bin." }
    $m = Read-Manifest $bin
    $backup = Join-Path $bin "BeamRT_backup/$(Get-Date -Format 'yyyy-MM-dd_HHmmss')"
    while (Test-Path -LiteralPath $backup) { $backup += 'b' }
    Install-RayReconstruction $m $bin $backup $choice
    Save-Manifest $bin $m ''
    [IO.File]::AppendAllText((Join-Path $bin 'BeamRT/install.log'), "`r`n$(Get-Date -Format 'yyyy-MM-dd HH:mm')`r`n" + ($script:Lines -join "`r`n") + "`r`n")
}

# ---------------------------------------------------------------- install

$Card = @'

BeamRT is installed. In BeamNG, set these once:
  Options > Graphics
    Renderer                 DirectX 12 (not Vulkan)
    Lighting quality         Ultra
    Screen-space reflections Off        (BeamRT replaces them)
    Dynamic reflections      High/Ultra (only a fallback for what rays can't know)
    Ambient occlusion        Off or Low (it is part of BeamRT's GI)
    Anti-aliasing            your DLSS 5 mode, Quality or Balanced. No second upscaler.
  Frame generation: FrameWarp on, DLSS Frame Generation off, unless the base frame rate is above about 50.
  NVIDIA Smooth Motion stays off.
  Project NOVA Overhaul: turn off its screen-space GI and reflections.

In the game: Insert opens BeamRT, Shift+F6 switches it off and on at once.
  The DLSS 5 mod also listens to Shift+F6. To move BeamRT's: safeKey in Bin64\BeamRT\settings.json.
Single player only. Not tested with BeamMP.
'@

function Install-BeamRT([string]$bin, [string]$userDir, [string]$payload, [string]$rr = '') {
    if ($rr -and $rr -ne 'auto') { Test-Picked $rr }   # before anything changes
    if (Test-Running) { throw 'BeamNG.drive is running. Close it, then run this setup again.' }
    if (-not (Test-Path -LiteralPath $userDir)) { throw "BeamNG's settings folder doesn't exist yet ($userDir). Start the game once, close it, then run this setup again." }
    $probe = Join-Path $bin 'beamrt-write-test.tmp'
    try { Write-Text $probe 'x'; Remove-Item -LiteralPath $probe } catch { throw 'Windows does not allow changes to the game folder. Right-click the setup and choose "Run as administrator".' }
    $version = [IO.File]::ReadAllText((Join-Path $payload 'VERSION')).Trim()
    Say "BeamRT $version, $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
    Say "Game: $bin"
    Say "Settings: $userDir"
    $mods = @(Get-Mods $bin)
    Say "Graphics mods found: $($mods.Count)"
    foreach ($f in $mods) { Say ('  {0,-44} {1}' -f $f.FullName.Substring($bin.Length + 1), (Get-Version $f.FullName)) }
    $warp = @($mods | Where-Object { $_.Name -match 'warp.*\.addon64$' })
    if ($warp.Count -and @($mods | Where-Object { $_.Name -eq 'nvngx_dlssg.dll' }).Count) { Say 'FrameWarp and DLSS Frame Generation are both installed. Use FrameWarp alone unless the base frame rate is above about 50.' }
    foreach ($w in $warp) { if ([string]::Compare($w.Name, 'BeamRT.addon64', $true) -lt 0) { Say "Warning: $($w.Name) loads before BeamRT, because ReShade goes by file name. Ray Reconstruction then stays off." } }

    $m = Read-Manifest $bin
    $m.version = $version
    if ($m.user -and $m.user.TrimEnd('\', '/') -ne $userDir.TrimEnd('\', '/')) {
        # The game's settings folder moved. The game mod has to be where the game looks now.
        foreach ($i in @($m.items | Where-Object { $_.root -eq 'user' })) { [void](Take-Back $m $bin $i); $m.items.Remove($i) }
        Say "The settings folder was $($m.user) before"
        $m.user = $userDir
    }
    if (-not $m.user) { $m.user = $userDir }
    $backup = Join-Path $bin "BeamRT_backup/$(Get-Date -Format 'yyyy-MM-dd_HHmmss')"
    while (Test-Path -LiteralPath $backup) { $backup += 'b' }
    [void](New-Item -ItemType Directory -Force $backup)
    # Copies of the neighbours' settings. BeamRT doesn't change them; they are there for comparison.
    foreach ($n in 'ReShade.ini', 'BNGFrameWarp.ini', 'OptiScaler.ini', 'BeamNGNative.ini') { $f = Join-Path $bin $n; if (Test-Path -LiteralPath $f) { [void](New-Item -ItemType Directory -Force (Join-Path $backup 'untouched')); Copy-Item -LiteralPath $f (Join-Path $backup "untouched/$n") } }

    Install-ReShade $m $bin $backup
    Place $m $bin $backup (Join-Path $payload 'BeamRT.addon64') 'game' 'BeamRT.addon64'
    foreach ($f in Get-ChildItem -LiteralPath (Join-Path $payload 'presets') -Filter *.json) { Place $m $bin $backup $f.FullName 'game' "BeamRT/presets/$($f.Name)" }
    foreach ($f in 'beamrt-setup.ps1', 'README.md', 'THIRD_PARTY.md') { Place $m $bin $backup (Join-Path $payload $f) 'game' "BeamRT/$f" }
    Place $m $bin $backup (Join-Path $payload 'Uninstall-BeamRT.cmd') 'game' 'Uninstall-BeamRT.cmd'
    Place $m $bin $backup (Join-Path $payload 'beamrt.zip') 'user' 'mods/beamrt.zip'
    if (-not (Test-Path -LiteralPath (Join-Path $bin 'BeamRT/settings.json'))) { Write-Text (Join-Path $bin 'BeamRT/settings.json') "{ `"preset`": `"Quality`" }`n" }
    Install-RayReconstruction $m $bin $backup $rr
    if ($OnWindows -and -not $env:BEAMRT_TEST_STEAM) {
        $k = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\BeamRT'
        [void](New-Item -Force $k)
        $cmd = 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "{0}" -Uninstall -Bin64 "{1}"' -f (Join-Path $bin 'BeamRT\beamrt-setup.ps1'), $bin
        foreach ($p in @{ DisplayName = 'BeamRT for BeamNG.drive'; DisplayVersion = $version; Publisher = 'BeamRT'; InstallLocation = $bin; UninstallString = $cmd }.GetEnumerator()) { Set-ItemProperty $k $p.Key $p.Value }
        foreach ($p in 'NoModify', 'NoRepair') { Set-ItemProperty $k $p 1 -Type DWord }
    }
    Save-Manifest $bin $m $backup
    Say $Card
    Write-Text (Join-Path $bin 'BeamRT/install.log') (($script:Lines -join "`r`n") + "`r`n")
}

# ---------------------------------------------------------------- uninstall

function Remove-Empty([string]$dir) { if ((Test-Path -LiteralPath $dir) -and -not (Get-ChildItem -LiteralPath $dir -Force)) { Remove-Item -LiteralPath $dir } }

function Uninstall-BeamRT([string]$bin) {
    if (Test-Running) { throw 'BeamNG.drive is running. Close it, then uninstall.' }
    if (-not (Test-Path -LiteralPath (Join-Path $bin 'BeamRT/manifest.json'))) { throw "BeamRT isn't installed in $bin." }
    $m = Read-Manifest $bin
    $left = 0
    $slots = @('dxgi.dll', 'd3d12.dll', 'ReShade.ini')
    $others = @(Get-ChildItem -LiteralPath $bin -File | Where-Object { $_.Name -match '\.addon(64)?$' -and $_.Name -ne 'BeamRT.addon64' })
    foreach ($i in @($m.items)) {
        if ($others.Count -and -not $i.backup -and $slots -contains $i.path) { Say "Left $($i.path): $($others[0].Name) uses ReShade"; continue }
        if (-not (Take-Back $m $bin $i)) { $left++; Say "Left $($i.path): something else changed it since" }
    }
    # What BeamRT itself wrote while running, by name.
    foreach ($n in 'active.json', 'settings.json', 'calibration.json', 'gbuffer.json', 'starting.flag', 'install.log', 'manifest.json') { $f = Join-Path $bin "BeamRT/$n"; if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f } }
    foreach ($f in (Join-Path $bin 'beamrt.log'), (Join-Path $m.user 'beamrt.log'), (Join-Path $m.user 'settings/beamrt/status.json'), (Join-Path $m.user 'settings/beamrt/request.json')) { if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f } }
    foreach ($d in (Join-Path $bin 'BeamRT/presets'), (Join-Path $bin 'BeamRT'), (Join-Path $m.user 'settings/beamrt')) { Remove-Empty $d }
    if ($OnWindows -and -not $env:BEAMRT_TEST_STEAM) { Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\BeamRT' -Recurse -ErrorAction SilentlyContinue }
    Say "BeamRT is uninstalled. DLSS 5 and FrameWarp were not touched. The backups stay in $(Join-Path $bin 'BeamRT_backup'); delete that folder when you no longer need it."
    if ($left) { Say "$left file(s) were left, see above." }
}

# ----------------------------------------------------------------

$code = 0
try {
    if ($FindGame) { $p = Find-Bin64; if ($Report) { Write-Text $Report "$p" } else { $p }; exit 0 }
    if (-not ($Install -or $Uninstall -or $SetRr -or $ListRr)) { Say 'Use -Install, -Uninstall, -SetRr or -ListRr.'; exit 2 }
    $bin = if ($Bin64) { Resolve-Bin64 $Bin64 } else { Find-Bin64 }
    while (-not $bin -and -not $Bin64 -and -not $Report -and $OnWindows) {
        Add-Type -AssemblyName System.Windows.Forms
        $d = New-Object Windows.Forms.FolderBrowserDialog
        $d.Description = 'BeamNG.drive was not found through Steam. Pick its folder.'
        if ($d.ShowDialog() -ne 'OK') { break }
        $bin = Resolve-Bin64 $d.SelectedPath
    }
    if (-not $bin) { throw "BeamNG.drive ($Exe) was not found$(if ($Bin64) { " in $Bin64" })." }
    if ($ListRr) { foreach ($f in @(Get-RayReconstruction $bin)) { Say "$($f.version)|$($f.path)" } }
    elseif ($Uninstall) { Uninstall-BeamRT $bin }
    elseif ($SetRr -and -not $Install) { Set-RayReconstruction $bin $SetRr }
    else { Install-BeamRT $bin $(if ($User) { $User } else { Find-User $bin }) $(if ($Payload) { $Payload } else { Join-Path $PSScriptRoot 'payload' }) $SetRr }
} catch {
    $code = 1
    Say "BeamRT setup stopped: $($_.Exception.Message)"
}
if ($Report) { Write-Text $Report (($script:Lines -join "`r`n") + "`r`n") }
exit $code
