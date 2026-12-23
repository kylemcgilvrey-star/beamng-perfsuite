using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.RegularExpressions;

namespace PerfSuite.Setup
{
    // Ray tracing. Its files are packed inside this setup together with BeamRT's own setup script, which does the work. That script
    // keeps its own list of what it placed and replaced, so a BeamRT that was installed on its own is simply updated.
    static class BeamRt
    {
        const string Pack = "payload/beamrt-parts.zip";
        const string Script = "beamrt-setup.ps1";

        // It needs an RTX card. The automated tests have none and install it all the same.
        public static bool Possible => Program.Testing || Game.Series > 0;

        public static string Version(Game g)
        {
            var f = g.In(@"BeamRT\manifest.json");
            if (!File.Exists(f)) return null;
            var m = Regex.Match(File.ReadAllText(f), "\"version\"\\s*:\\s*\"([0-9.]+)\"");
            return m.Success ? m.Groups[1].Value : "0.0.0";
        }

        public static string Packed()
        {
            using (var z = new ZipArchive(Util.Resource(Pack))) using (var r = new StreamReader(z.GetEntry("VERSION").Open())) return r.ReadToEnd().Trim();
        }

        static Version Number(string v) => System.Version.TryParse(v, out var n) ? n : new Version(0, 0, 0);
        public static bool Older(string have) => Number(have) < Number(Packed());
        static bool Newer(string have) => Number(have) > Number(Packed());

        static bool Same(ZipArchive z, string entry, string file)
        {
            if (!File.Exists(file)) return false;
            using (var s = z.GetEntry(entry).Open()) using (var m = new MemoryStream()) { s.CopyTo(m); m.Position = 0; return Util.Sha(m) == Util.Sha(file); }
        }
        public static bool Intact(Game g)
        {
            using (var z = new ZipArchive(Util.Resource(Pack))) return Same(z, "BeamRT.addon64", g.In("BeamRT.addon64")) && Same(z, "beamrt.zip", g.InUser(@"mods\beamrt.zip"));
        }

        // ---------------------------------------------------------------- NVIDIA's Ray Reconstruction file

        public const string RrName = "nvngx_dlssd.dll";
        public static string Choice;   // picked before BeamRT is installed: a file, or "auto"

        // The file the user picked, null when it was found by itself.
        public static string Picked(Game g)
        {
            var f = g.In(@"BeamRT\manifest.json");
            var m = File.Exists(f) ? Regex.Match(File.ReadAllText(f), "\"rr\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)+)\"") : Match.Empty;
            return m.Success ? Regex.Unescape(m.Groups[1].Value) : null;
        }
        public static string RrVersion(Game g) => File.Exists(g.In(RrName)) ? Part.VersionOf(g.In(RrName)) : null;

        // What BeamRT said about it the last time the game ran, when that was after the last change.
        public static string RrInGame(Game g)
        {
            try
            {
                var status = g.InUser(@"settings\beamrt\status.json");
                if (!File.Exists(status) || File.GetLastWriteTime(status) < File.GetLastWriteTime(g.In(@"BeamRT\manifest.json"))) return null;
                var said = (FlatJson.Get(File.ReadAllText(status), "rr") ?? "").Trim('"');
                return said.Length > 0 ? said : null;
            }
            catch (Exception) { return null; }
        }

        // Every copy on this PC that NVIDIA signed, the best first: version and path. Takes a while.
        public static List<string[]> Found(Game g)
        {
            var temp = Path.Combine(Path.GetTempPath(), "BeamNGPerfSuite-" + Guid.NewGuid().ToString("N").Substring(0, 8));
            Directory.CreateDirectory(temp);
            try
            {
                var script = Path.Combine(temp, Script);
                using (var z = new ZipArchive(Util.Resource(Pack))) z.GetEntry(Script).ExtractToFile(script);
                var code = Shell(script, "-ListRr", g, Path.Combine(temp, "report.txt"), out var said);
                if (code != 0) throw new Exception(said);
                return said.Split('\n').Select(l => l.Trim().Split(new[] { '|' }, 2)).Where(l => l.Length == 2 && System.Version.TryParse(l[0], out _)).ToList();
            }
            finally { try { Directory.Delete(temp, true); } catch (Exception) { } }
        }

        // A file, a zip with it inside, or "auto" for the newest one on this PC.
        public static void SetRr(Installer s, string choice)
        {
            if (choice.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))
            {
                // Kept next to BeamRT's backups, because the temporary folder is deleted.
                var to = s.G.In(@"BeamRT_backup\picked\" + RrName);
                using (var z = ZipFile.OpenRead(choice))
                {
                    var e = z.Entries.Where(x => x.Name.Is(RrName)).OrderBy(x => x.FullName.Replace('\\', '/').Has("/dev/")).FirstOrDefault() ?? throw new Exception("There is no " + RrName + " in " + Path.GetFileName(choice) + ".");
                    Directory.CreateDirectory(Path.GetDirectoryName(to));
                    e.ExtractToFile(to, true);
                }
                choice = to;
            }
            if (Version(s.G) == null)
            {
                Choice = choice;
                s.Ui.Log("BeamRT will use " + choice + " once it is installed");
                return;
            }
            Run(s, Unpack(s), "-SetRr \"" + choice + "\"");
        }

        // ----------------------------------------------------------------

        static string Unpack(Installer s)
        {
            var folder = Path.Combine(s.Temp, "beamrt");
            if (!Directory.Exists(folder)) using (var z = new ZipArchive(Util.Resource(Pack))) z.ExtractToDirectory(folder);
            return Path.Combine(folder, Script);
        }

        public static void Install(Installer s)
        {
            if (!Possible) { s.Ui.Log("Left out ray tracing: it needs a GeForce RTX card"); return; }
            var have = Version(s.G);
            if (have != null && Newer(have)) { s.Ui.Log("BeamRT " + have + " is newer than the one in this setup, so it stays"); return; }
            var script = Unpack(s);
            Run(s, script, "-Install -Payload \"" + Path.GetDirectoryName(script) + "\" -User \"" + s.G.User + "\"" + (Choice != null ? " -SetRr \"" + Choice + "\"" : ""));
            Choice = null;
        }

        // With the script that came with the installed version: it knows its own list.
        public static void Remove(Installer s)
        {
            var own = s.G.In(@"BeamRT\" + Script);
            if (Version(s.G) == null || !File.Exists(own)) return;
            var copy = Path.Combine(s.Temp, "remove-" + Script);   // it deletes the one in the game folder
            File.Copy(own, copy, true);
            Run(s, copy, "-Uninstall");
        }

        static int Shell(string script, string what, Game g, string report, out string said)
        {
            File.Delete(report);
            var shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
            var start = new ProcessStartInfo(shell, "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\" " + what + " -Bin64 \"" + g.Bin64 + "\" -Report \"" + report + "\"") { UseShellExecute = false, CreateNoWindow = true };
            using (var p = Process.Start(start))
            {
                if (!p.WaitForExit(300000)) { p.Kill(); throw new Exception("BeamRT's part of setup didn't finish within 5 minutes."); }
                said = File.Exists(report) ? File.ReadAllText(report).Trim() : "PowerShell couldn't run BeamRT's setup script (code " + p.ExitCode + ").";
                return p.ExitCode;
            }
        }

        static void Run(Installer s, string script, string what)
        {
            var code = Shell(script, what, s.G, Path.Combine(s.Temp, "beamrt-report.txt"), out var said);
            var card = said.IndexOf("BeamRT is installed. In BeamNG", StringComparison.Ordinal);   // the advice after it is on the last page
            if (said.Length > 0) s.Ui.Log((card > 0 ? said.Substring(0, card) : said).Trim());
            if (code != 0) throw new Exception((what.StartsWith("-Install") ? "Everything else is done, but BeamRT's part stopped. " : "") + said.Substring(said.LastIndexOf('\n') + 1).Trim());
        }
    }
}
