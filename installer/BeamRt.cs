using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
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

        public static void Install(Installer s)
        {
            if (!Possible) { s.Ui.Log("Left out ray tracing: it needs a GeForce RTX card"); return; }
            var have = Version(s.G);
            if (have != null && Newer(have)) { s.Ui.Log("BeamRT " + have + " is newer than the one in this setup, so it stays"); return; }
            var folder = Path.Combine(s.Temp, "beamrt");
            if (!Directory.Exists(folder)) using (var z = new ZipArchive(Util.Resource(Pack))) z.ExtractToDirectory(folder);
            Run(s, Path.Combine(folder, Script), "-Install -Payload \"" + folder + "\" -User \"" + s.G.User + "\"");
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

        static void Run(Installer s, string script, string what)
        {
            var report = Path.Combine(s.Temp, "beamrt-report.txt");
            File.Delete(report);
            var shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
            var start = new ProcessStartInfo(shell, "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File \"" + script + "\" " + what + " -Bin64 \"" + s.G.Bin64 + "\" -Report \"" + report + "\"") { UseShellExecute = false, CreateNoWindow = true };
            using (var p = Process.Start(start))
            {
                if (!p.WaitForExit(300000)) { p.Kill(); throw new Exception("BeamRT's part of setup didn't finish within 5 minutes."); }
                var said = File.Exists(report) ? File.ReadAllText(report).Trim() : "PowerShell couldn't run BeamRT's setup script (code " + p.ExitCode + ").";
                var card = said.IndexOf("BeamRT is installed. In BeamNG", StringComparison.Ordinal);   // the advice after it is on the last page
                s.Ui.Log((card > 0 ? said.Substring(0, card) : said).Trim());
                if (p.ExitCode != 0) throw new Exception("Everything else is done, but BeamRT's part stopped. " + said.Substring(said.LastIndexOf('\n') + 1).Trim());
            }
        }
    }
}
