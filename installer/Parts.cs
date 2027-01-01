using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;

namespace PerfSuite.Setup
{
    enum Need { Ready, Update, Missing, Optional }

    // One thing the suite is made of: what is there now, and what setup would put there.
    class Part
    {
        public string Id, Name, Note, Have, Want;
        public Need Need;

        public string Versions => Need == Need.Update && Have != null && Want != null && Have != Want ? Have + "  \u2192  " + Want : Need == Need.Ready ? Have : Need == Need.Update ? Want ?? Have : Want;

        public static readonly string[] SuiteFiles = { "BNGPerfSuite.addon64", "BNGFrameWarp.addon64", "BNGFrameWarp_input.exe" };
        const string SuiteMod = @"mods\beamng_perfsuite.zip";

        public static List<Part> All(Game g)
        {
            var manifest = new Manifest(g.Bin64);
            return new List<Part> { Suite(g, manifest), Shade(g), Dlss(g), Warp(g), Rays(g), Runtime() };
        }

        static Part Suite(Game g, Manifest m)
        {
            var ours = Util.AppVersion;
            var p = new Part { Id = "suite", Name = "F3 menu, Reflex and Frame Warp", Want = ours.ToString(), Note = "The Performance Suite itself" };
            var have = g.Version();
            var old = OldVersions.Found(g, m.Existed);
            if (have == null)
            {
                p.Need = old.Count > 0 ? Need.Update : Need.Missing;
                if (old.Count > 0) p.Note = "Replaces " + string.Join(" and ", old) + ". Your settings are kept";
                return p;
            }
            p.Have = have;
            var v = Version.TryParse(have, out var parsed) ? parsed : new Version(0, 0, 0);
            if (v > ours) { p.Need = Need.Ready; p.Note = "Newer than this setup"; }
            else if (v < ours) { p.Need = Need.Update; p.Note = "A newer version is ready to install"; }
            else if (!Intact(g)) { p.Need = Need.Update; p.Note = "Some files are missing or changed. Update repairs them"; }
            else if (old.Count > 0) { p.Need = Need.Update; p.Note = "Parts of " + string.Join(" and ", old) + " are still there. Update removes them"; }
            else p.Need = Need.Ready;
            return p;
        }

        static bool Intact(Game g)
        {
            bool Same(string file, string resource)
            {
                if (!File.Exists(file)) return false;
                using (var s = Util.Resource("payload/" + resource)) return Util.Sha(s) == Util.Sha(file);
            }
            return SuiteFiles.All(f => Same(g.In(f), f)) && Same(g.InUser(SuiteMod), "beamng_perfsuite.zip");
        }

        static Part Shade(Game g)
        {
            var p = new Part { Id = "reshade", Name = "ReShade", Want = Installer.ReShadeVersion, Note = "Loads the add-ons into the game" };
            var dll = AddOns.File_(g);
            if (!Game.IsReShade(dll)) { p.Need = Need.Missing; return p; }
            var v = FileVersionInfo.GetVersionInfo(dll);
            p.Have = v.FileMajorPart + "." + v.FileMinorPart + "." + v.FileBuildPart;
            p.Need = Installer.ReShadeFine(dll) ? Need.Ready : Need.Update;
            if (p.Need == Need.Update) p.Note = p.Have == p.Want ? "This one can't load add-ons, so it's replaced" : "An older version is there";
            if (AddOns.Resting(g)) p.Note = "Switched off on the Play page: the game runs without the add-ons";
            return p;
        }

        static Part Dlss(Game g)
        {
            var series = Game.Series;
            var p = new Part { Id = "dlss5", Name = "DLSS 5 and frame generation", Note = "Zip's mod. You download it from Nexus Mods, setup does the rest", Need = series == 50 ? Need.Missing : Need.Optional };
            if (series != 50 && series > 0) p.Note = "Zip's mod. Experimental on RTX " + series + " cards";
            if (series == 0) p.Note = "Zip's mod has no version for this card";
            if (Dlss5.DisabledLoader(g) != null) { p.Need = Need.Update; p.Note = "Switched off. Update turns it back on"; }
            if (!Dlss5.Present(g)) return p;
            p.Have = Dlss5.Version(g) ?? "Installed";
            p.Need = Need.Ready;
            p.Note = "Zip's mod";
            var made = Dlss5.SeriesOf(g);
            if (made > 0 && series > 0 && made != series) { p.Need = Need.Update; p.Want = "RTX " + series; p.Have = "RTX " + made; p.Note = "This is the download for another card"; }
            else if (Dlss5.Newer(g) is string zip) { p.Need = Need.Update; p.Want = Dlss5.ZipVersion(zip); p.Note = "A newer download is in your Downloads folder"; }
            return p;
        }

        static Part Rays(Game g)
        {
            var have = BeamRt.Version(g);
            var p = new Part { Id = "beamrt", Name = "BeamRT ray tracing", Have = have, Want = BeamRt.Packed(), Note = "Ray traced reflections, light and shadows", Need = Need.Ready };
            if (!BeamRt.Possible) { p.Need = have != null ? Need.Ready : Need.Optional; p.Note = "Needs a GeForce RTX card"; }
            else if (have == null) p.Need = Need.Missing;
            else if (BeamRt.Older(have)) { p.Need = Need.Update; p.Note = "A newer version is ready to install"; }
            else if (have == p.Want && !BeamRt.Intact(g)) { p.Need = Need.Update; p.Note = "Some files are missing or changed. Update repairs them"; }
            else if (BeamRt.RrVersion(g) is string rr) p.Note += ". Ray Reconstruction " + rr + (BeamRt.Picked(g) != null ? ", picked by you" : "");
            return p;
        }

        static Part Warp(Game g)
        {
            var p = new Part { Id = "latewarp", Name = "NVIDIA's Frame Warp file", Note = "About 1 MB, from Steam", Need = g.HasLatewarp ? Need.Ready : Need.Missing };
            if (g.HasLatewarp) { p.Have = VersionOf(g.In(Game.Latewarp)); p.Note = "Makes the camera answer sooner"; }
            return p;
        }

        static Part Runtime()
        {
            var have = VcRuntime.Installed();
            return new Part
            {
                Id = "runtime", Name = "Microsoft C++ runtime", Have = have?.ToString(2), Want = VcRuntime.Offered.ToString(2),
                Need = VcRuntime.Fine ? Need.Ready : have == null ? Need.Missing : Need.Update, Note = "DLSS 5 needs it",
            };
        }

        public static string VersionOf(string file)
        {
            var v = FileVersionInfo.GetVersionInfo(file);
            return v.FileMajorPart > 0 ? v.FileMajorPart + "." + v.FileMinorPart + "." + v.FileBuildPart : "Installed";
        }
    }

    // Everything earlier versions left behind, by the name people know them by.
    static class OldVersions
    {
        public static readonly string[] Files =
        {
            "FrameWarpHub.addon64", "FrameWarpHub.ini", "reflex2warp.addon64", "reflex2warp_input.exe", "BNGFrameWarp.control.ini", "get-framewarp-runtime.cmd", "latewarp-filelist.txt", "FrameWarpInstaller.manifest.txt",
        };
        // These names are still in use, so they only count as old when this setup hasn't installed them.
        public static readonly string[] SameNames = { "BNGPerfSuite.addon64", "BNGFrameWarp.addon64", "BNGFrameWarp_input.exe" };
        public static readonly string[] Bridges = { "framewarp_bridge.zip", "framewarpbridge.zip", "frame_warp_bridge.zip" };
        public static readonly string[] Folders = { @"mods\", @"mods\repo\" };

        public static List<string> Found(Game g, bool installed)
        {
            var names = new List<string>();
            bool Any(params string[] files) => files.Any(f => File.Exists(g.In(f)));
            if (Any("FrameWarpHub.addon64", "FrameWarpInstaller.manifest.txt", "FrameWarpHub.ini") || Folders.Any(d => Bridges.Any(b => File.Exists(g.InUser(d + b))))) names.Add("FrameWarp for BeamNG");
            if (Any("reflex2warp.addon64", "reflex2warp_input.exe")) names.Add("Reflex2Warp");
            if (!installed && Any("BNGPerfSuite.addon64", "BNGFrameWarp.addon64")) names.Add("an older Performance Suite");
            return names;
        }
    }

    // Zip's files are built with Microsoft's C++ runtime. Most PCs have it from some game, a fresh one may not.
    static class VcRuntime
    {
        public static readonly Version Offered = new Version(14, 44, 35211);
        static readonly Version Oldest = new Version(14, 40);
        const string Url = "https://download.visualstudio.microsoft.com/download/pr/ced55bd0-7b56-4221-832d-ba87f2f40e8c/CC0FF0EB1DC3F5188AE6300FAEF32BF5BEEBA4BDD6E8E445A9184072096B713B/VC_redist.x64.exe";
        const string Sha = "CC0FF0EB1DC3F5188AE6300FAEF32BF5BEEBA4BDD6E8E445A9184072096B713B";

        // The oldest of the three files, or null when one is missing.
        public static Version Installed()
        {
            Version oldest = null;
            foreach (var f in new[] { "vcruntime140.dll", "vcruntime140_1.dll", "msvcp140.dll" })
            {
                var path = Path.Combine(Environment.SystemDirectory, f);
                if (!File.Exists(path)) return null;
                var i = FileVersionInfo.GetVersionInfo(path);
                var v = new Version(i.FileMajorPart, i.FileMinorPart, i.FileBuildPart);
                if (oldest == null || v < oldest) oldest = v;
            }
            return oldest;
        }

        public static bool Fine => Installed() is Version v && v >= Oldest;

        // Shows Microsoft's own progress window, after Windows asks for permission. Never stops the rest of setup.
        public static void Install(Installer s)
        {
            if (Fine) return;
            if (Program.Testing) { s.Ui.Log("Skipped Microsoft's C++ runtime (test)"); return; }
            try
            {
                s.Ui.Step(28, "Getting Microsoft's C++ runtime. Windows will ask for permission");
                using (var p = Process.Start(new ProcessStartInfo(s.Fetch(Url, Sha), "/install /passive /norestart") { UseShellExecute = true, Verb = "runas" }))
                {
                    p.WaitForExit();
                    if (!Fine) s.Ui.Log("Microsoft's C++ runtime wasn't installed (code " + p.ExitCode + "). DLSS 5 may not start without it");
                    else s.Ui.Log("Installed Microsoft's C++ runtime" + (p.ExitCode == 3010 ? ". Restart Windows before you play" : ""));
                }
            }
            catch (System.ComponentModel.Win32Exception) { s.Ui.Log("Skipped Microsoft's C++ runtime. DLSS 5 may not start without it. Run setup again to add it"); }
        }
    }
}
