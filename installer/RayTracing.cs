using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;

namespace PerfSuite.Setup
{
    // The optional screen-space fallback, for PCs without BeamRT: NiceGuy Lighting (CC0) with Vortigern's motion vectors (MIT), from GitHub at fixed commits.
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
                s.Ui.Step(5 + 80 * got.Count / Files.Count, "Downloading the screen-space fallback, " + (got.Count + 1) + " of " + Files.Count);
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
            Ini.Set(lines, "GENERAL", "SkipLoadingDisabledEffects", "1");
            Installer.DepthSearch(lines, true);   // the effects need it. It costs some frame rate even while they are off
            File.WriteAllLines(ini, lines, Util.Utf8);
            s.Ui.Log("Screen-space fallback added. In the game, open ReShade (Shift+F3) and tick vort_MotionEffects, then NGLighting");
        }

        public static void Remove(Installer s)
        {
            foreach (var f in Files) s.TakeBack("file", f.Rel);
            s.Tidy(s.G.In("reshade-shaders"));
            var ini = s.G.In("ReShade.ini");
            if (File.Exists(ini)) { var lines = Ini.Read(ini); Installer.DepthSearch(lines, s.HasEffects()); File.WriteAllLines(ini, lines, Util.Utf8); }
            s.Ui.Log("Screen-space fallback removed");
        }
    }
}
