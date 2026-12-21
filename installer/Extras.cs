using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;

namespace PerfSuite.Setup
{
    // Imports Zip's DLSS 5 mod from the download the user picks. Its files are copied as they are and never repacked or shared.
    static class Dlss5
    {
        const string Streamline = @"BeamNGNative\streamline";
        static readonly string[] Needed =
        {
            "BeamNGNative.dll", "version.dll", "nvngx.dll_BeamNGBridge.dll", "nvngx_dlss.dll", "nvngx_dlssnr.dll",
            Streamline + @"\sl.interposer.dll", Streamline + @"\sl.common.dll", Streamline + @"\sl.dlss_g.dll", Streamline + @"\sl.reflex.dll",
            Streamline + @"\nvngx_dlss.dll", Streamline + @"\nvngx_dlssg.dll",
        };

        public static bool Present(Game g) => Needed.All(f => File.Exists(g.In(f)));

        public static string DisabledLoader(Game g)
        {
            var f = g.In(@"_dlss5mod_disabled\version.dll");
            return File.Exists(f) && !File.Exists(g.In("version.dll")) ? f : null;
        }

        static bool IsMod(string name) => name.Has("NativeDLSS") || name.Has("NativDLSS");

        // Null when the zip is right, else what is wrong with it.
        public static string Problem(string zip)
        {
            try
            {
                using (var z = ZipFile.OpenRead(zip))
                {
                    var names = z.Entries.Select(e => e.FullName.Replace('/', '\\')).ToList();
                    if (!names.Any(n => n.Has(@"Game_files\Bin64\"))) return "It has no Game_files\\Bin64 folder.";
                    if (!names.Any(n => n.Has(@"User_files\mods\") && n.EndsWith(".zip", StringComparison.OrdinalIgnoreCase))) return "It has no mod in User_files\\mods.";
                    var missing = Needed.FirstOrDefault(f => !names.Any(n => n.EndsWith(@"Bin64\" + f, StringComparison.OrdinalIgnoreCase)));
                    return missing == null ? null : missing + " is missing from it.";
                }
            }
            catch (Exception e) { return "It can't be opened: " + e.Message; }
        }

        // A likely download, to start the file picker on.
        public static string Suggest()
        {
            try
            {
                var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Downloads");
                return new DirectoryInfo(dir).GetFiles("*.zip").Where(f => f.Length > 1 << 20 && f.Name.Has("dlss")).OrderByDescending(f => f.LastWriteTime).Select(f => f.FullName).FirstOrDefault(f => Problem(f) == null);
            }
            catch (Exception) { return null; }
        }

        public static void Install(Installer s, string zip)
        {
            var problem = Problem(zip);
            if (problem != null) throw new Exception("That isn't Zip's DLSS 5 download. " + problem + " Pick the zip as you downloaded it.");
            using (var z = ZipFile.OpenRead(zip))
            {
                var files = z.Entries.Where(e => e.Name.Length > 0).ToList();
                long total = files.Sum(e => e.Length) + 1, done = 0;
                foreach (var e in files)
                {
                    var name = e.FullName.Replace('/', '\\');
                    if (name.Split('\\').Contains("..")) throw new Exception("The zip has an unsafe path in it: " + name);
                    int bin = name.IndexOf(@"Game_files\Bin64\", StringComparison.OrdinalIgnoreCase), mod = name.IndexOf(@"User_files\mods\", StringComparison.OrdinalIgnoreCase);
                    if (bin >= 0) s.Place(e.Open, "file", name.Substring(bin + @"Game_files\Bin64\".Length));
                    else if (mod >= 0)
                    {
                        // An older copy of the same mod, packed or unpacked, would load as well.
                        foreach (var dir in new[] { "mods", @"mods\unpacked" })
                            if (Directory.Exists(s.G.InUser(dir)))
                                foreach (var old in Directory.GetFileSystemEntries(s.G.InUser(dir)).Where(p => IsMod(Path.GetFileName(p)) && !Path.GetFileName(p).Is(e.Name)))
                                    s.Retire("user", dir + "\\" + Path.GetFileName(old), "the other copy of Zip's mod");
                        s.Place(e.Open, "user", @"mods\" + e.Name);
                    }
                    done += e.Length;
                    s.Ui.Step((int)(5 + 85 * done / total), "Copying DLSS 5 (" + (done >> 20) + " of " + (total >> 20) + " MB)");
                }
            }
            s.Ui.Log("Added Zip's DLSS 5 mod from " + Path.GetFileName(zip));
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

    // Optional: NiceGuy Lighting (CC0) with Vortigern's motion vectors (MIT), from GitHub at fixed commits.
    static class RayTracing
    {
        class Item { public string Url, Rel, Sha; }
        static readonly List<Item> Files = Util.Table("raytracing.txt").Select(f => new Item
        {
            Url = "https://raw.githubusercontent.com/" + f[0] + "/" + f[1] + "/" + f[2], Rel = @"reshade-shaders\" + f[3], Sha = f[4],
        }).ToList();

        static readonly string[,] Paths = { { "EffectSearchPaths", "Shaders" }, { "TextureSearchPaths", "Textures" } };

        public static bool Installed(Game g) => Files.All(f => File.Exists(g.In(f.Rel)));

        public static void Install(Installer s)
        {
            var got = new List<string>();
            foreach (var f in Files)
            {
                s.Ui.Step(5 + 80 * got.Count / Files.Count, "Downloading ray tracing (" + (got.Count + 1) + " of " + Files.Count + ")");
                got.Add(s.Fetch(f.Url, f.Sha));
            }
            for (int i = 0; i < got.Count; i++) { var file = got[i]; s.Place(() => File.OpenRead(file), "file", Files[i].Rel); }
            var ini = s.G.In("ReShade.ini");
            var lines = Ini.Read(ini);
            for (int i = 0; i < 2; i++)
            {
                var have = Ini.Get(lines, "GENERAL", Paths[i, 0]) ?? "";
                var all = @".\reshade-shaders\" + Paths[i, 1] + @"\**";
                if (!have.Has(@"reshade-shaders\" + Paths[i, 1] + @"\**")) Ini.Set(lines, "GENERAL", Paths[i, 0], have.Length > 0 ? have + "," + all : all);
            }
            Ini.Set(lines, "GENERAL", "SkipLoadingDisabledEffects", "1");  // costs nothing until it's switched on
            File.WriteAllLines(ini, lines, Util.Utf8);
            s.Ui.Log("Ray tracing added. In the game, open ReShade (Shift+F3) and tick vort_MotionEffects, then NGLighting");
        }

        public static void Remove(Installer s)
        {
            foreach (var f in Files) s.TakeBack("file", f.Rel);
            s.Tidy(@"reshade-shaders");
            s.Ui.Log("Ray tracing removed");
        }
    }
}
