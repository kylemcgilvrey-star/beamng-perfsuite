using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;

namespace PerfSuite.Setup
{
    // Imports Zip's DLSS 5 mod from the download the user picks. Its files are copied as they are and never repacked or shared.
    // There is one download per card series (Rtx2000 to Rtx5000), and only one of them may be installed.
    static class Dlss5
    {
        public const string Page = "https://www.nexusmods.com/beamngdrive/mods/472?tab=files";
        const string Streamline = @"BeamNGNative\streamline", BinPart = @"Game_files\Bin64\", ModPart = @"User_files\mods\";
        static readonly string[] Needed =
        {
            "BeamNGNative.dll", "version.dll", "nvngx.dll_BeamNGBridge.dll", "nvngx_dlss.dll", "nvngx_dlssnr.dll",
            Streamline + @"\sl.interposer.dll", Streamline + @"\sl.common.dll", Streamline + @"\sl.dlss_g.dll", Streamline + @"\sl.reflex.dll",
            Streamline + @"\nvngx_dlss.dll", Streamline + @"\nvngx_dlssg.dll",
        };
        // Only in the downloads for RTX 20 to 40 cards. They must not stay behind when the RTX 50 one takes over.
        static readonly string[] OlderCards = { "winmm.dll", "RTX40MFG-UI.ini", "RTXMFG-Universal.json" };

        public static bool Present(Game g) => Needed.All(f => File.Exists(g.In(f)));

        public static string DisabledLoader(Game g)
        {
            var f = g.In(@"_dlss5mod_disabled\version.dll");
            return File.Exists(f) && !File.Exists(g.In("version.dll")) ? f : null;
        }

        public static bool IsMod(string name) => name.Has("NativeDLSS") || name.Has("NativDLSS");

        // ---------------------------------------------------------------- what is installed

        static List<string> Mods(Game g) => new[] { "mods", @"mods\unpacked" }.Where(d => Directory.Exists(g.InUser(d)))
            .SelectMany(d => Directory.GetFileSystemEntries(g.InUser(d)).Select(Path.GetFileName).Where(IsMod).Select(n => d + "\\" + n)).ToList();

        static int Series(string text) { var m = Regex.Match(text ?? "", @"rtx\s*_?([2-5])000", RegexOptions.IgnoreCase); return m.Success ? int.Parse(m.Groups[1].Value) * 10 : 0; }
        static string VersionIn(string info) { var m = Regex.Match(info ?? "", "\"version_string\"\\s*:\\s*\"([^\"]+)\""); return m.Success ? m.Groups[1].Value : null; }

        // The card series the installed download is for, 0 when that isn't known.
        public static int SeriesOf(Game g) => Mods(g).Select(Series).FirstOrDefault(s => s > 0);

        public static string Version(Game g)
        {
            foreach (var m in Mods(g))
                try
                {
                    var path = g.InUser(m);
                    if (Directory.Exists(path))
                    {
                        var f = Util.FindFile(Path.Combine(path, "mod_info"), "info.json");
                        if (f != null) return VersionIn(File.ReadAllText(f));
                    }
                    else using (var z = ZipFile.OpenRead(path)) return Info(z);
                }
                catch (Exception) { }
            return null;
        }

        static string Info(ZipArchive z)
        {
            var e = z.Entries.FirstOrDefault(x => x.FullName.Replace('\\', '/').Has("mod_info/") && x.Name.Is("info.json"));
            if (e == null) return null;
            using (var r = new StreamReader(e.Open())) return VersionIn(r.ReadToEnd());
        }

        // ---------------------------------------------------------------- downloads

        [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
        static extern string SHGetKnownFolderPath([MarshalAs(UnmanagedType.LPStruct)] Guid id, uint flags, IntPtr token);

        public static string Downloads
        {
            get
            {
                try { return SHGetKnownFolderPath(new Guid("374DE290-123F-4565-9164-39C4925E467B"), 0, IntPtr.Zero); }
                catch (Exception) { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads"); }
            }
        }

        // Null when the zip is right, else what is wrong with it.
        public static string Problem(string zip, int card = 0)
        {
            try
            {
                using (var z = ZipFile.OpenRead(zip))
                {
                    var names = z.Entries.Select(e => e.FullName.Replace('/', '\\')).ToList();
                    if (!names.Any(n => n.Has(BinPart))) return "It has no Game_files\\Bin64 folder.";
                    if (!names.Any(n => n.Has(ModPart) && IsMod(TopOf(After(n, ModPart))))) return "It has no DLSS mod in User_files\\mods.";
                    var missing = Needed.FirstOrDefault(f => !names.Any(n => n.EndsWith(@"Bin64\" + f, StringComparison.OrdinalIgnoreCase)));
                    if (missing != null) return missing + " is missing from it.";
                    var series = names.Where(n => n.Has(ModPart)).Select(Series).FirstOrDefault(s => s > 0);
                    return card > 0 && series > 0 && series != card ? "It's the download for RTX " + series + " cards. Yours needs Rtx" + card + "00." : null;
                }
            }
            catch (Exception e) { return "It can't be opened: " + e.Message; }
        }

        // The newest right download in the Downloads folder, or null. "other" says so when there is only one for another card.
        public static string Suggest(int card, out string other)
        {
            other = null;
            try
            {
                foreach (var f in new DirectoryInfo(Downloads).GetFiles("*.zip").Where(f => f.Length > 1 << 20 && f.Name.Has("dlss")).OrderByDescending(f => f.LastWriteTime))
                {
                    var problem = Problem(f.FullName, card);
                    if (problem == null) return f.FullName;
                    if (other == null && problem.Has("download for RTX")) other = problem;
                }
            }
            catch (Exception) { }
            return null;
        }

        public static string ZipVersion(string zip) { try { using (var z = ZipFile.OpenRead(zip)) return Info(z); } catch (Exception) { return null; } }

        // A download with a higher version than the installed one.
        public static string Newer(Game g)
        {
            var zip = Suggest(Game.Series, out _);
            return zip != null && System.Version.TryParse(ZipVersion(zip), out var there) && System.Version.TryParse(Version(g), out var have) && there > have ? zip : null;
        }

        // ---------------------------------------------------------------- install

        static string After(string name, string part) { var i = name.IndexOf(part, StringComparison.OrdinalIgnoreCase); return i < 0 ? null : name.Substring(i + part.Length); }
        // "unpacked\Name\lua\x.lua" and "Name.zip" both belong to one mod: "unpacked\Name", "Name.zip".
        static string TopOf(string mod) { var p = mod.Split('\\'); return p[0].Is("unpacked") && p.Length > 1 ? p[0] + "\\" + p[1] : p[0]; }

        public static void Install(Installer s, string zip)
        {
            var problem = Problem(zip, Program.Testing ? 0 : Game.Series);
            if (problem != null) throw new Exception("That isn't the right DLSS 5 download. " + problem);
            using (var z = ZipFile.OpenRead(zip))
            {
                var files = z.Entries.Where(e => e.Name.Length > 0).ToList();
                long total = files.Sum(e => e.Length) + 1, done = 0;
                if (files.Any(e => e.FullName.Replace('/', '\\').Split('\\').Contains(".."))) throw new Exception("The zip has an unsafe path in it.");
                if (new DriveInfo(Path.GetPathRoot(s.G.Bin64)).AvailableFreeSpace < total * 2) throw new Exception("There isn't enough free space on the game's drive. DLSS 5 needs about " + (total * 2 >> 20) + " MB.");

                // Another copy of the same mod, packed, unpacked or for another card, would load as well.
                var mods = files.Select(e => After(e.FullName.Replace('/', '\\'), ModPart)).Where(n => n != null).Select(TopOf).Distinct(StringComparer.OrdinalIgnoreCase).ToList();
                foreach (var old in Mods(s.G).Where(m => !mods.Any(n => ("mods\\" + n).Is(m)))) s.Retire("user", old, "the other copy of Zip's mod");

                var mine = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                foreach (var e in files)
                {
                    var name = e.FullName.Replace('/', '\\');
                    string bin = After(name, BinPart), mod = After(name, ModPart);
                    if (bin != null) { s.Place(e.Open, "file", bin); mine.Add("file>" + bin); }
                    else if (mod != null) { s.Place(e.Open, "user", @"mods\" + mod); mine.Add(@"user>mods\" + mod); }
                    done += e.Length;
                    s.Ui.Step((int)(5 + 85 * done / total), "Copying DLSS 5, " + (done >> 20) + " of " + (total >> 20) + " MB");
                }
                // What an earlier download had and this one hasn't.
                foreach (var i in s.M.Items.Where(i => i[0] == "dlss5" && !mine.Contains(i[1])).ToList())
                {
                    var at = i[1].IndexOf('>');
                    s.TakeBack(i[1].Substring(0, at), i[1].Substring(at + 1));
                    s.M.Items.Remove(i);
                }
                if (File.Exists(s.G.In("RTXMFG-Universal.json")))
                    foreach (var f in OlderCards.Where(f => !mine.Contains("file>" + f))) s.Retire("file", f, "a file for another card");
                foreach (var m in mine) s.M.Set("dlss5", m);
            }
            s.M.Save();
            s.Ui.Log("Added Zip's DLSS 5 mod from " + Path.GetFileName(zip));
        }

        // What Zip's mod needs from the game's settings. With HDR its frame generation makes no frames; the rest is only set when nobody chose yet.
        public static void Settings(Installer s)
        {
            if (!Present(s.G)) return;
            if (s.G.Setting("GraphicHDREnabled") == "true") { s.SetGame("GraphicHDREnabled", "false"); s.Ui.Log("Turned off HDR in BeamNG, because frame generation makes no frames with it"); }
            if (!Program.Testing && Game.Series != 50) return;  // experimental on older cards, so it stays off until the user turns it on
            if (s.G.Setting("BeamNGNativeNR") == null) s.SetGame("BeamNGNativeNR", "true");
            if (s.G.Setting("BeamNGNativeFG") == null) { s.SetGame("BeamNGNativeFG", "4"); s.Ui.Log("Turned on DLSS 5 and 4x frame generation. Change them with F3"); }
        }

        // Empty folders of an unpacked mod, after its files are gone.
        public static void Tidy(Installer s)
        {
            foreach (var m in s.M.Items.Where(i => i[0] == "dlss5" && i[1].StartsWith(@"user>mods\unpacked\", StringComparison.OrdinalIgnoreCase)).Select(i => i[1].Split('\\')[2]).Distinct().ToList())
                s.Tidy(s.G.InUser(@"mods\unpacked\" + m));
        }

        public static void Enable(Installer s)
        {
            var f = DisabledLoader(s.G);
            if (f == null) return;
            File.Move(f, s.G.In("version.dll"));
            if (!Directory.EnumerateFileSystemEntries(Path.GetDirectoryName(f)).Any()) Directory.Delete(Path.GetDirectoryName(f));
            s.Ui.Log("Turned Zip's DLSS 5 loader back on");
        }
    }
}
