using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Management;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace PerfSuite.Setup
{
    enum State { Ok, Info, Warn, Fail }

    class Check
    {
        public string Name, Text;
        public State State;
        public Check(string name, State state, string text) { Name = name; State = state; Text = text; }
    }

    // Finds the game and its user folder, and looks at the PC. Changes nothing.
    class Game
    {
        public const string Exe = "BeamNG.drive.x64.exe";
        public const string Latewarp = "nvngx_latewarp.dll";
        public const string LatewarpSha = "4CD075C1602458F731480DB39C8C84965FB15C36E77C5ECC3304A6C199A893D2";
        public static readonly string[] Hooks = { "d3d12.dll", "d3d11.dll", "dinput8.dll", "opengl32.dll", "version.dll" };

        public readonly string Bin64, User;

        public Game(string bin64, string user = null) { Bin64 = bin64; User = user ?? FindUser(bin64); }

        public string In(string rel) => Path.Combine(Bin64, rel);
        public string InUser(string rel) => Path.Combine(User, rel);
        public string SettingsFile => InUser("settings\\settings.json");
        public string Setting(string key) => File.Exists(SettingsFile) ? FlatJson.Get(File.ReadAllText(SettingsFile), key) : null;

        public static bool Running => Process.GetProcessesByName(Path.GetFileNameWithoutExtension(Exe)).Length > 0;
        public bool Installed => File.Exists(In(Manifest.Name)) && File.Exists(In("BNGPerfSuite.addon64")) && File.Exists(In("BNGFrameWarp.addon64"));
        public bool HasLatewarp => File.Exists(In(Latewarp));

        // ---------------------------------------------------------------- finding things

        public static List<string> SteamLibraries()
        {
            var steam = new List<string>();
            foreach (var k in new[] { @"HKEY_CURRENT_USER\Software\Valve\Steam|SteamPath", @"HKEY_LOCAL_MACHINE\SOFTWARE\WOW6432Node\Valve\Steam|InstallPath", @"HKEY_LOCAL_MACHINE\SOFTWARE\Valve\Steam|InstallPath" })
            {
                try { if (Registry.GetValue(k.Split('|')[0], k.Split('|')[1], null) is string s && s.Length > 0) steam.Add(s.Replace('/', '\\')); }
                catch (Exception) { }
            }
            var all = new List<string>(steam);
            foreach (var s in steam)
                foreach (var f in new[] { @"steamapps\libraryfolders.vdf", @"config\libraryfolders.vdf" })
                    try { if (File.Exists(Path.Combine(s, f))) all.AddRange(ParseLibraries(File.ReadAllText(Path.Combine(s, f)))); } catch (Exception) { }
            try
            {
                foreach (var d in DriveInfo.GetDrives().Where(d => d.DriveType == DriveType.Fixed && d.IsReady))
                    all.AddRange(new[] { "SteamLibrary", "Steam", @"Program Files (x86)\Steam", @"Games\SteamLibrary" }.Select(p => Path.Combine(d.RootDirectory.FullName, p)));
            }
            catch (Exception) { }
            return all.Select(p => p.TrimEnd('\\')).Distinct(StringComparer.OrdinalIgnoreCase).Where(p => Directory.Exists(Path.Combine(p, "steamapps"))).ToList();
        }

        public static IEnumerable<string> ParseLibraries(string vdf) =>
            Regex.Matches(vdf, "\"path\"\\s+\"([^\"]+)\"").Cast<Match>().Select(m => m.Groups[1].Value.Replace("\\\\", "\\"));

        // Every copy of the game, the one Steam itself knows first: a folder left behind in another library can still hold an old one.
        public static List<string> FindAll() =>
            SteamLibraries().OrderBy(l => !File.Exists(Path.Combine(l, @"steamapps\appmanifest_284160.acf"))).Select(l => Path.Combine(l, @"steamapps\common\BeamNG.drive\Bin64")).Where(b => File.Exists(Path.Combine(b, Exe))).ToList();
        public static string Find() => Chosen ?? FindAll().FirstOrDefault();

        // The folder the user picked in setup, for the next time it runs.
        const string Key = @"HKEY_CURRENT_USER\Software\BeamNG Performance Suite";
        public static string Chosen
        {
            get { try { return Program.Testing ? null : Normalize(Registry.GetValue(Key, "Game", null) as string); } catch (Exception) { return null; } }
            set { try { if (!Program.Testing) Registry.SetValue(Key, "Game", value); } catch (Exception) { } }
        }
        public static void Forget() { try { if (!Program.Testing) Registry.CurrentUser.DeleteSubKeyTree(@"Software\BeamNG Performance Suite", false); } catch (Exception) { } }

        // Accepts the game folder, Bin64, or a file in either.
        public static string Normalize(string path)
        {
            if (string.IsNullOrWhiteSpace(path)) return null;
            try
            {
                path = path.Trim().Trim('"');
                if (File.Exists(path)) path = Path.GetDirectoryName(path);
                foreach (var p in new[] { path, Path.Combine(path, "Bin64"), Path.Combine(Path.GetDirectoryName(path) ?? path, "Bin64") })
                    if (File.Exists(Path.Combine(p, Exe))) return Path.GetFullPath(p).TrimEnd('\\');
            }
            catch (Exception) { }
            return null;
        }

        public static string FindUser(string bin64)
        {
            var root = Path.GetDirectoryName(bin64);
            try
            {
                var set = Ini.Get(Ini.Read(Path.Combine(root, "startup.ini")), "filesystem", "UserPath");
                if (!string.IsNullOrEmpty(set))
                {
                    var p = Path.GetFullPath(Path.Combine(root, set.Trim('"')));
                    return Directory.Exists(Path.Combine(p, "settings")) && !Directory.Exists(Path.Combine(p, "current")) ? p : Path.Combine(p, "current");
                }
            }
            catch (Exception) { }
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"BeamNG\BeamNG.drive\current");
        }

        // ---------------------------------------------------------------- the PC

        public static string Gpu, Driver;

        static void ReadGpu()
        {
            if (Gpu != null) return;
            try
            {
                using (var q = new ManagementObjectSearcher("SELECT Name, DriverVersion FROM Win32_VideoController"))
                    foreach (ManagementBaseObject o in q.Get())
                    {
                        var name = o["Name"] as string ?? "";
                        if (!name.Has("NVIDIA")) continue;
                        if (Gpu != null && (Gpu.Has("RTX") || !name.Has("RTX"))) continue;   // of two cards, the one that can do it
                        Gpu = name;
                        var digits = (o["DriverVersion"] as string ?? "").Replace(".", "");
                        if (digits.Length >= 5) Driver = digits.Substring(digits.Length - 5, 3) + "." + digits.Substring(digits.Length - 2);
                    }
            }
            catch (Exception) { }
        }

        // The generation, 20 to 50, also for the workstation cards with the same chips. 0 without RT cores. Zip has one download for each.
        public static int Series { get { ReadGpu(); return SeriesFrom(Gpu); } }
        public static int SeriesFrom(string gpu) 
        {
            gpu = gpu ?? "";
            var m = Regex.Match(gpu, @"GeForce RTX\s*([2-9]0)\d\d", RegexOptions.IgnoreCase);
            if (m.Success) return int.Parse(m.Groups[1].Value);
            if (Regex.IsMatch(gpu, @"RTX PRO \d", RegexOptions.IgnoreCase)) return 50;
            if (Regex.IsMatch(gpu, @"RTX \d{3,4}\b.*\bAda", RegexOptions.IgnoreCase)) return 40;
            if (Regex.IsMatch(gpu, @"RTX A\d{3,4}", RegexOptions.IgnoreCase)) return 30;
            return gpu.Has("TITAN RTX") || gpu.Has("Quadro RTX") ? 20 : 0;
        }

        // DLSS 5 came with this driver.
        static readonly Version Dlss5Driver = new Version(616, 64);

        public string GameVersion() { var v = FileVersionInfo.GetVersionInfo(In(Exe)); return v.FileMajorPart + "." + v.FileMinorPart; }

        public string Renderer()
        {
            try
            {
                using (var r = new StreamReader(Util.Open(InUser("beamng.log"))))
                {
                    var m = Regex.Matches(r.ReadToEnd(), @"GFX device \d+: .*?\((D3D12|D3D11|Vulkan)\)", RegexOptions.IgnoreCase);
                    return m.Count > 0 ? m[m.Count - 1].Groups[1].Value.ToUpperInvariant() : null;
                }
            }
            catch (Exception) { return null; }
        }

        public bool Writable()
        {
            try
            {
                var f = In("perfsuite-write-test.tmp");
                File.WriteAllText(f, "");
                File.Delete(f);
                return true;
            }
            catch (Exception) { return false; }
        }

        public static bool IsReShade(string dll)
        {
            if (!File.Exists(dll)) return false;
            try { var v = FileVersionInfo.GetVersionInfo(dll); return v.ProductName.Has("ReShade") || v.FileDescription.Has("ReShade"); }
            catch (Exception) { return false; }
        }

        // Files the game would load in place of a Windows one, other than ReShade's and Zip's own.
        public List<string> Clashes()
        {
            var found = Hooks.Where(h => File.Exists(In(h)) && !(h == "version.dll" && Dlss5.Present(this))).ToList();
            if (File.Exists(In("dxgi.dll")) && !IsReShade(In("dxgi.dll"))) found.Add("dxgi.dll");
            return found;
        }

        // The PC and the game. What setup itself puts in place is in Part.
        public static List<Check> CheckAll(Game g)
        {
            var c = new List<Check>();
            var v = Environment.OSVersion.Version;
            c.Add(Environment.Is64BitOperatingSystem && v.Major >= 10 ? new Check("Windows", State.Ok, (v.Build >= 22000 ? "Windows 11" : "Windows 10") + ", 64-bit") : new Check("Windows", State.Fail, "64-bit Windows 10 or 11 is needed"));
            ReadGpu();
            if (Gpu == null) c.Add(new Check("Graphics card", State.Fail, "No NVIDIA card found. An RTX card is needed"));
            else if (!Gpu.Has("RTX")) c.Add(new Check("Graphics card", State.Fail, Gpu + " can't run this. An RTX card is needed"));
            else if (System.Version.TryParse(Driver, out var d) && d < Dlss5Driver) c.Add(new Check("Graphics driver", State.Warn, "Driver " + Driver + " is older than DLSS 5. Update it to " + Dlss5Driver + " or newer"));
            else c.Add(new Check("Graphics card", State.Ok, Gpu.Replace("NVIDIA ", "") + (Driver != null ? ", driver " + Driver : "")));
            if (g == null) { c.Add(new Check("BeamNG.drive", State.Fail, "BeamNG.drive wasn't found. Pick its folder")); return c; }
            var version = g.GameVersion();
            c.Add(System.Version.TryParse(version, out var game) && game > new Version(0, 1) && game < new Version(0, 41)
                ? new Check("BeamNG.drive", State.Warn, "BeamNG " + version + " is older than this was made for. Update it to 0.41 on Steam") : new Check("BeamNG.drive", State.Ok, "Version " + version));
            if (!Directory.Exists(g.User)) c.Add(new Check("First start", State.Fail, "Start BeamNG once and close it, then check again. It has to make its settings folder"));
            if (!g.Writable()) c.Add(new Check("Game folder", State.Fail, "Windows doesn't allow changes to the game folder"));
            if (Running && !Program.Testing) c.Add(new Check("Game open", State.Fail, "BeamNG is running. Close it, then check again"));
            var r = g.Renderer();
            if (r != null && r != "D3D12") c.Add(new Check("Renderer", State.Warn, "BeamNG runs on " + r + ". Pick Direct3D 12 in its launcher"));
            if (g.Setting("GraphicHDREnabled") == "true" && Dlss5.Present(g)) c.Add(new Check("HDR", State.Warn, "HDR is on in BeamNG, so frame generation makes no frames. Setup turns it off"));
            if (g.Setting("GraphicAntialiasType") == "\"dlss\"" && g.Setting("GraphicUpscalingQuality") is string q && q.StartsWith("1"))
                c.Add(new Check("Upscaling", State.Warn, "DLSS runs at full resolution (DLAA), which is slower than the game without DLSS. Pick Quality under Settings for more frames"));
            if (BeamRt.Version(g) != null && BeamRt.Possible)
            {
                var said = BeamRt.RrInGame(g);
                if (said != null && (said.Has("Couldn't start") || said.Has("Stopped"))) c.Add(new Check("Ray Reconstruction", State.Warn, "Ray tracing had a problem in the game: " + said.TrimEnd('.')));
                else if (said != "Running" && BeamRt.RrVersion(g) == null) c.Add(new Check("Ray Reconstruction", State.Warn, "NVIDIA's " + BeamRt.RrName + " wasn't found, so ray tracing depends on the driver having it. Pick the file if ray tracing doesn't show"));
            }
            var clash = g.Clashes();
            if (clash.Count > 0) c.Add(new Check("Other mods", State.Warn, string.Join(", ", clash) + " would clash. Setup moves " + (clash.Count == 1 ? "it" : "them") + " to a backup"));
            return c;
        }
        public string Version() { var i = new Manifest(Bin64).Find("version", "suite"); return i != null && i.Length > 2 ? i[2] : null; }
    }
}
