# beamctl: controls BeamNG.drive on this PC through the Performance Suite's mod. Needs suite 1.3.0 or newer. Off on multiplayer servers.
# Works in Windows PowerShell 5.1 and newer. Prints JSON; exit code 0 when it worked. Run it without arguments for the list.
$ErrorActionPreference = 'Stop'
$words = @($args | ForEach-Object { [string]::Format([Globalization.CultureInfo]::InvariantCulture, '{0}', $_) })
$help = @'
beamctl <command>
  start                         start BeamNG through Steam and wait for it
  stop                          close BeamNG the normal way
  status                        map, car, camera, sun, DLSS mode, ray tracing state and timings, errors
  maps | cars                   names to use with map and car
  map <name>                    load a map and wait for it
  car <name> [configuration]    change the car
  reset                         put the car back
  teleport <x> <y> <z> [heading in degrees]
  drive <throttle 0..1> [brake 0..1] [steering -1..1] [seconds, 2]
  camera <orbit|driver|...>     the game's cameras
  look <x y z> <x y z>          free camera at the first point, looking at the second
  time <hour 0..24>             12 is noon; stops the clock
  pause [off]
  dlss <5|4.5>                  DLSS 5 for visuals, DLSS 4.5 for performance
  settings                      every setting and its value
  set <group.name> <value>      like: set rt.sunShadows off, set warp.enabled on
  fps [seconds, 5]              average and slowest one percent of rendered frames
  screenshot [file.png]         the game's window as it is on the screen
  log [lines, 60]               the end of BeamNG's and BeamRT's logs
'@
function Out($o) { ConvertTo-Json $o -Depth 12 }
function Game { Get-Process -Name 'BeamNG.drive.x64' -ErrorAction SilentlyContinue | Select-Object -First 1 }

# The user folder whose status file was written last. BEAMCTL_USER overrides it. This script sits inside one, too.
function UserFolder {
    if ($env:BEAMCTL_USER) { return $env:BEAMCTL_USER }
    $all = @(Split-Path $PSScriptRoot)
    $base = Join-Path $env:LOCALAPPDATA 'BeamNG\BeamNG.drive'
    if (Test-Path $base) { $all += @($base) + @(Get-ChildItem $base -Directory | ForEach-Object { $_.FullName }) }
    $best = $all | ForEach-Object { Join-Path $_ 'settings\perfsuite\suite_request.json' } | Where-Object { Test-Path $_ } | Sort-Object { (Get-Item $_).LastWriteTimeUtc } -Descending | Select-Object -First 1
    if (-not $best) { throw 'The Performance Suite has not run in BeamNG yet. Install it and start the game once.' }
    Split-Path (Split-Path (Split-Path $best))
}

function Ask([string]$cmd, [string[]]$words, [double]$wait = 15) {
    if (-not $env:BEAMCTL_USER -and -not (Game)) { throw 'BeamNG is not running. Use: beamctl start' }
    $dir = Join-Path (UserFolder) 'settings\perfsuite'
    $seq = [Guid]::NewGuid().ToString('N')
    $at = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
    $tmp = Join-Path $dir 'control_request.tmp'
    $json = ConvertTo-Json @{ seq = $seq; at = $at; cmd = $cmd; args = @($words) } -Compress
    [IO.File]::WriteAllText($tmp, $json)   # no byte order mark; moved into place whole
    # The game may be reading the old request at this moment. Windows then refuses to replace it, for a few milliseconds.
    for ($try = 1; ; $try++) {
        try { Move-Item $tmp (Join-Path $dir 'control_request.json') -Force -ErrorAction Stop; break }
        catch { if ($try -ge 40) { throw }; Start-Sleep -Milliseconds 25 }
    }
    $until = [DateTime]::UtcNow.AddSeconds($wait)
    while ([DateTime]::UtcNow -lt $until) {
        Start-Sleep -Milliseconds 100
        try { $r = [IO.File]::ReadAllText((Join-Path $dir 'control_result.json')) | ConvertFrom-Json } catch { continue }
        if ($r.seq -ne $seq) { continue }
        if (-not $r.ok) { throw $r.error }
        return $r.result
    }
    throw "BeamNG did not answer within $wait seconds. It may be loading, or the suite is older than 1.3.0."
}
function WaitFor([string]$what, [double]$seconds, [scriptblock]$test) {
    $until = [DateTime]::UtcNow.AddSeconds($seconds)
    while ([DateTime]::UtcNow -lt $until) {
        Start-Sleep -Seconds 2
        try { $s = Ask 'status' @() 5; if (& $test $s) { return $s } } catch { if (-not $env:BEAMCTL_USER -and -not (Game) -and $what -ne 'BeamNG') { throw 'BeamNG closed while waiting.' } }
    }
    throw "$what was not ready after $seconds seconds"
}

function Screenshot([string]$file) {
    $p = Game
    if (-not $p -or $p.MainWindowHandle -eq 0) { throw 'BeamNG has no window' }
    Add-Type -AssemblyName System.Drawing
    Add-Type @"
using System; using System.Runtime.InteropServices;
public static class BeamWin {
  public struct R { public int L, T, Ri, B; } public struct P { public int X, Y; }
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out R r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref P p);
}
"@
    [void][BeamWin]::SetProcessDPIAware()
    $h = $p.MainWindowHandle
    if ([BeamWin]::IsIconic($h)) { [void][BeamWin]::ShowWindow($h, 9) }
    [void][BeamWin]::SetForegroundWindow($h)
    Start-Sleep -Milliseconds 900
    # Never a picture of something else on the screen.
    if ([BeamWin]::GetForegroundWindow() -ne $h) { throw 'BeamNG is not in front. Click its window and try again.' }
    $r = New-Object BeamWin+R; $o = New-Object BeamWin+P
    [void][BeamWin]::GetClientRect($h, [ref]$r); [void][BeamWin]::ClientToScreen($h, [ref]$o)
    if (-not $file) {
        $dir = Join-Path (UserFolder) 'beamctl\pictures'
        [void](New-Item -ItemType Directory -Force $dir)
        $file = Join-Path $dir ((Get-Date -Format 'yyyyMMdd-HHmmss') + '.png')
    }
    $file = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($file)
    $b = New-Object Drawing.Bitmap $r.Ri, $r.B
    $g = [Drawing.Graphics]::FromImage($b)
    try { $g.CopyFromScreen($o.X, $o.Y, 0, 0, $b.Size); $b.Save($file, [Drawing.Imaging.ImageFormat]::Png) } finally { $g.Dispose(); $b.Dispose() }
    @{ file = $file; width = $r.Ri; height = $r.B }
}

function Logs([int]$lines) {
    foreach ($f in 'beamng.log', 'beamrt.log') { $f = Join-Path (UserFolder) $f; "== $f"; if (Test-Path $f) { Get-Content $f -Tail $lines } else { '(not there)' } }
}

try {
    $cmd = if ($words.Count) { $words[0].ToLowerInvariant() } else { 'help' }
    $rest = @($words | Select-Object -Skip 1)
    switch ($cmd) {
        { $_ -in 'help', '-h', '--help', '/?' } { $help; break }
        'start' { if (-not (Game)) { Start-Process 'steam://rungameid/284160' }; Out (WaitFor 'BeamNG' 240 { $true }); break }
        'stop' { $p = Game; if ($p) { [void]$p.CloseMainWindow(); if (-not $p.WaitForExit(30000)) { throw 'BeamNG is still open. It may be asking something.' } }; Out 'closed'; break }
        'map' { [void](Ask 'map' $rest 60); $want = $rest[0]; Out (WaitFor "The map $want" 240 { param($s) $s.map -eq $want -and $s.car }.GetNewClosure()); break }
        'drive' { $s = if ($rest.Count -gt 3) { [double]::Parse($rest[3], [Globalization.CultureInfo]::InvariantCulture) } else { 2 }; Out (Ask $cmd $rest ($s + 15)); break }
        'fps' { $s = if ($rest.Count) { [double]::Parse($rest[0], [Globalization.CultureInfo]::InvariantCulture) } else { 5 }; Out (Ask $cmd $rest ($s + 15)); break }
        'screenshot' { Out (Screenshot $(if ($rest.Count) { $rest[0] })); break }
        'log' { Logs $(if ($rest.Count) { [int]$rest[0] } else { 60 }); break }
        default { Out (Ask $cmd $rest) }
    }
    exit 0
} catch { [Console]::Error.WriteLine('beamctl: ' + $_.Exception.Message); exit 1 }
