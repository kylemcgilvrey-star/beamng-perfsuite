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

        public static string Find() =>
            SteamLibraries().Select(l => Path.Combine(l, @"steamapps\common\BeamNG.drive\Bin64")).FirstOrDefault(b => File.Exists(Path.Combine(b, Exe)));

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
                        Gpu = name;
                        var digits = (o["DriverVersion"] as string ?? "").Replace(".", "");
                        if (digits.Length >= 5) Driver = digits.Substring(digits.Length - 5, 3) + "." + digits.Substring(digits.Length - 2);
                        return;
                    }
            }
            catch (Exception) { }
        }

        public static bool Rtx50 { get { ReadGpu(); return Regex.IsMatch(Gpu ?? "", @"RTX\s*50\d\d", RegexOptions.IgnoreCase); } }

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

        public static List<Check> CheckAll(Game g)
        {
            var c = new List<Check>();
            var v = Environment.OSVersion.Version;
            c.Add(Environment.Is64BitOperatingSystem && v.Major >= 10 ? new Check("Windows", State.Ok, (v.Build >= 22000 ? "Windows 11" : "Windows 10") + ", 64-bit") : new Check("Windows", State.Fail, "64-bit Windows 10 or 11 is needed"));
            ReadGpu();
            var driver = Driver != null ? ", driver " + Driver : "";
            if (Gpu == null) c.Add(new Check("Graphics card", State.Fail, "No NVIDIA card found. An RTX card is needed"));
            else if (!Gpu.Has("RTX")) c.Add(new Check("Graphics card", State.Fail, Gpu + ". An RTX card is needed"));
            else c.Add(new Check("Graphics card", Rtx50 ? State.Ok : State.Info, Gpu + driver + (Rtx50 ? "" : ". DLSS 5 and multi frame generation need an RTX 50 card")));
            if (g == null) { c.Add(new Check("BeamNG.drive", State.Fail, "Not found. Click Change folder and pick the game's folder")); return c; }
            c.Add(new Check("BeamNG.drive", State.Ok, Path.GetDirectoryName(g.Bin64)));
            c.Add(g.Writable() ? new Check("Game folder", State.Ok, "Can be changed") : new Check("Game folder", State.Fail, "Windows doesn't allow changes. Restart setup as administrator"));
            var r = g.Renderer();
            c.Add(r == null ? new Check("Renderer", State.Info, "Not known until the game has run once. Direct3D 12 is needed")
                : r == "D3D12" ? new Check("Renderer", State.Ok, "Direct3D 12") : new Check("Renderer", State.Warn, r + ". Pick Direct3D 12 in the BeamNG launcher"));
            c.Add(Dlss5.Present(g) ? new Check("DLSS 5", State.Ok, "Zip's DLSS 5 mod is installed")
                : Dlss5.DisabledLoader(g) != null ? new Check("DLSS 5", State.Info, "Installed but switched off. Install turns it back on")
                : new Check("DLSS 5", State.Info, Rtx50 ? "Not installed. Use Add DLSS 5 with Zip's download" : "Needs an RTX 50 card. The game's own DLSS works"));
            if (g.Setting("GraphicHDREnabled") == "true" && Dlss5.Present(g)) c.Add(new Check("HDR", State.Warn, "On in BeamNG, so frame generation makes no frames. Turn it off with F3 in the game"));
            c.Add(g.HasLatewarp ? new Check("Frame Warp file", State.Ok, "NVIDIA's " + Latewarp + " is in place") : new Check("Frame Warp file", State.Info, "Setup gets it from Steam with a QR sign-in"));
            var clash = g.Clashes();
            c.Add(clash.Count == 0 ? new Check("Other hooks", State.Ok, "Nothing that clashes") : new Check("Other hooks", State.Warn, string.Join(", ", clash) + ". Moved to a backup when you install"));
            c.Add(g.Installed ? new Check("Performance Suite", State.Ok, "Installed" + (g.Version() is string iv ? ", version " + iv : "")) : new Check("Performance Suite", State.Info, "Not installed"));
            return c;
        }

        public string Version() { var i = new Manifest(Bin64).Find("version", "suite"); return i != null && i.Length > 2 ? i[2] : null; }
    }
}
