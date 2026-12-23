using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Windows;

namespace PerfSuite.Setup
{
    static class Program
    {
        // Set by /test: the fake game folders in the automated tests may be used while the real game runs, and Steam is never asked.
        public static bool Testing;

        // Without a window: Setup.exe /install | /uninstall | /dlss5 <zip> | /raytracing | /remove-raytracing | /rayfile <nvngx_dlssd.dll, a zip with it, or auto> | /rayfiles | /beammp-server <its folder> | /beammp-files <folder to copy the mods to> | /switch-on | /update | /finish-update | /check | /selftest | /pictures <folder>
        //   [/game <folder>] [/user <folder>] [/log <file>]
        [STAThread]
        static int Main(string[] args)
        {
            string Value(string name) { var i = Array.FindIndex(args, a => a.Is(name)); return i >= 0 && i + 1 < args.Length ? args[i + 1] : null; }
            bool Flag(string name) => args.Any(a => a.Is(name));
            Testing = Flag("/test") || Flag("/selftest") || Flag("/pictures");
            var action = args.FirstOrDefault(a => new[] { "/install", "/uninstall", "/dlss5", "/raytracing", "/remove-raytracing", "/rayfile", "/rayfiles", "/beammp-server", "/beammp-files", "/switch-on", "/update", "/finish-update", "/check", "/selftest", "/pictures" }.Any(a.Is))?.ToLowerInvariant();
            if (action == null || action == "/pictures")
            {
                var app = new Application();
                if (action == null) app.DispatcherUnhandledException += (o, e) => { e.Handled = true; MessageBox.Show(e.Exception.Message + "\n\nIf this keeps happening, download setup again.", "BeamNG Performance Suite Setup", MessageBoxButton.OK, MessageBoxImage.Error); };
                var w = new MainWindow(Value("/game"), Value("/user"));
                if (action == null) { app.Run(w); return 0; }
                w.Pictures(Value("/pictures"));
                return 0;
            }
            var ui = new FileUi(Value("/log"));
            try
            {
                if (action == "/selftest") { SelfTest.Run(ui); return 0; }
                var bin = Game.Normalize(Value("/game")) ?? (Value("/game") == null ? Game.Find() : null) ?? throw new Exception("BeamNG.drive wasn't found.");
                var game = new Game(bin, Value("/user"));
                if (action == "/check") { foreach (var c in Game.CheckAll(game)) ui.Log(c.State + "  " + c.Name + ": " + c.Text); foreach (var p in Part.All(game)) ui.Log(p.Need + "  " + p.Name + ": " + p.Versions + ". " + p.Note); return 0; }
                if (action == "/rayfiles") { foreach (var f in BeamRt.Found(game)) ui.Log(f[0] + "  " + f[1]); return 0; }
                if (action == "/beammp-files") { ui.Log(BeamMp.Copy(game, Value(action) ?? throw new Exception("Which folder?")) + " copied"); return 0; }
                if (action == "/switch-on") { ui.Log("Switched on: " + string.Join(", ", BeamMp.SwitchOn(game))); return 0; }
                if (action == "/update") { Updater.Run(game, ui); return 0; }
                if (action == "/finish-update") { Updater.Finish(game, ui); return 0; }
                using (var s = new Installer(game, ui))
                    switch (action)
                    {
                        case "/install": s.Install(); break;
                        case "/uninstall": s.Uninstall(); break;
                        case "/dlss5": s.AddDlss5(Value("/dlss5")); break;
                        case "/rayfile": BeamRt.SetRr(s, Value("/rayfile") ?? throw new Exception("Which file?")); break;
                        case "/beammp-server": BeamMp.SetServer(s, Value("/beammp-server") ?? throw new Exception("Which folder?")); break;
                        case "/raytracing": RayTracing.Install(s); s.M.Save(); break;
                        case "/remove-raytracing": RayTracing.Remove(s); s.M.Save(); break;
                    }
                return 0;
            }
            catch (Exception e) { ui.Log("FAILED: " + e.Message); if (Testing) ui.Log(e.ToString()); return 1; }
        }
    }

    class FileUi : IUi
    {
        readonly string file;
        public FileUi(string file) { this.file = file; }
        public void Step(int percent, string text) { if (percent == 100) Log(text); }
        public void Log(string text) { if (file != null) File.AppendAllText(file, text + Environment.NewLine); }
        public void ShowQr(bool[,] qr) { }
    }

    static class SelfTest
    {
        public static void Run(IUi ui)
        {
            int passed = 0;
            var failed = new List<string>();
            void Is(bool ok, string what) { if (ok) passed++; else failed.Add(what); }

            // settings.json
            var j = "{\n  \"a\":1,\n  \"GraphicAntialias\":2,\n  \"s\":\"x, y\"\n}";
            Is(FlatJson.Get(j, "GraphicAntialias") == "2" && FlatJson.Get(j, "s") == "\"x, y\"" && FlatJson.Get(j, "b") == null, "json get");
            Is(FlatJson.Set(j, "GraphicAntialias", "4") == j.Replace(":2", ":4"), "json set keeps the rest");
            Is(FlatJson.Get(FlatJson.Set(j, "s", "\"z\""), "s") == "\"z\"", "json set text");
            var added = FlatJson.Set(j, "new", "true");
            Is(FlatJson.Get(added, "new") == "true" && FlatJson.Get(added, "a") == "1", "json add");
            Is(FlatJson.Remove(added, "new") == j, "json remove undoes add");
            Is(FlatJson.Remove("{\"a\":1,\"b\":2}", "b") == "{\"a\":1}", "json remove last");
            Is(FlatJson.Set("{}", "a", "1").Replace("\n", "").Replace(" ", "") == "{\"a\":1}", "json add to empty");

            // the game's list of mods
            var db = "{\"mods\":{\"beamrt\":{\"modData\":{\"active\":false,\"t\":\"a } b\"},\"active\" : false,\"x\":1},\"other\":{\"active\":false}}}";
            Is(BeamMp.Activate(db, "beamrt") == db.Replace("\"active\" : false", "\"active\" : true") && BeamMp.Activate(db, "none") == db && BeamMp.Activate("{\"a\":{},\"other\":{\"active\":false}}", "a") == "{\"a\":{},\"other\":{\"active\":false}}", "a mod is switched on, and only that one");

            // ini
            var ini = new List<string> { "[A]", "x=1", "", "[B]", "x=2" };
            Ini.Set(ini, "A", "y", "3"); Ini.Set(ini, "B", "x", "4"); Ini.Set(ini, "C", "z", "5");
            Is(string.Join("|", ini) == "[A]|x=1|y=3||[B]|x=4||[C]|z=5", "ini: " + string.Join("|", ini));
            Is(Ini.Get(ini, "B", "X") == "4" && Ini.Get(ini, "B", "y") == null, "ini get");

            // Steam
            Is(Game.ParseLibraries("\"0\" { \"path\"  \"C:\\\\Steam\" } \"1\" { \"path\" \"B:\\\\SteamLibrary\" }").SequenceEqual(new[] { @"C:\Steam", @"B:\SteamLibrary" }), "libraryfolders.vdf");

            // QR codes in both ways they are printed, light on dark and dark on light
            var qr = new bool[25, 25];
            var random = new Random(1);
            for (int y = 0; y < 25; y++)
                for (int x = 0; x < 25; x++)
                {
                    bool Finder(int fy, int fx) => fx == 0 || fx == 6 || fy == 0 || fy == 6 || (fx > 1 && fx < 5 && fy > 1 && fy < 5);
                    qr[y, x] = y < 7 && x < 7 ? Finder(y, x) : y < 7 && x > 17 ? Finder(y, x - 18) : y > 17 && x < 7 ? Finder(y - 18, x) : random.Next(2) == 0 || y == 24 || x == 24;
                }
            bool Same(bool[,] got) => got != null && got.GetLength(0) == 25 && Enumerable.Range(0, 625).All(i => got[i / 25, i % 25] == qr[i / 25, i % 25]);
            foreach (var light in new[] { false, true })
            {
                bool Ink(int y, int x) { bool dark = y >= 0 && x >= 0 && y < 25 && x < 25 && qr[y, x]; return dark != light; }
                int pad = light ? 4 : 0;
                var full = new List<string>();
                for (int y = -pad; y < 25 + pad; y++) full.Add(string.Concat(Enumerable.Range(-pad, 25 + 2 * pad).Select(x => Ink(y, x) ? "\u2588\u2588" : "  ")));
                Is(Same(Qr.Parse(full)), "QR, two characters per square, light=" + light);
                foreach (var set in new[] { System.Text.Encoding.UTF8, System.Text.Encoding.GetEncoding(437), System.Text.Encoding.GetEncoding(850), System.Text.Encoding.ASCII })
                {
                    var read = full.Select(l => Qr.Decode(Qr.Bytes.GetString(set.GetBytes(l)))).ToList();
                    Is(Same(Qr.Parse(read)) && Qr.IsLine(read[pad]), "QR printed in " + set.WebName + ", light=" + light);
                }
                var half = new List<string>();
                for (int y = -pad; y < 25 + pad; y += 2)
                    half.Add(string.Concat(Enumerable.Range(-pad, 25 + 2 * pad).Select(x => { bool t = Ink(y, x), b = y + 1 < 25 + pad && Ink(y + 1, x); return t && b ? "\u2588" : t ? "\u2580" : b ? "\u2584" : " "; })));
                Is(Same(Qr.Parse(half)), "QR, half blocks, light=" + light);
            }
            Is(!Qr.IsLine("Connecting to Steam3... Done, and more text"), "a normal line isn't a QR code");

            // which card, which release
            Is(Game.SeriesFrom("NVIDIA GeForce RTX 5070") == 50 && Game.SeriesFrom("NVIDIA GeForce RTX 4060 Laptop GPU") == 40 && Game.SeriesFrom("NVIDIA GeForce RTX 2080 Ti") == 20, "card series");
            Is(Game.SeriesFrom("NVIDIA TITAN RTX") == 20 && Game.SeriesFrom("Quadro RTX 4000") == 20 && Game.SeriesFrom("NVIDIA RTX A2000 12GB") == 30 && Game.SeriesFrom("NVIDIA RTX 4000 SFF Ada Generation") == 40 && Game.SeriesFrom("NVIDIA RTX PRO 6000 Blackwell Workstation Edition") == 50 && Game.SeriesFrom("NVIDIA GeForce RTX 3050 6GB Laptop GPU") == 30, "workstation and laptop cards");
            Is(Game.SeriesFrom("NVIDIA GeForce GTX 1660") == 0 && Game.SeriesFrom("AMD Radeon RX 9070") == 0 && Game.SeriesFrom("NVIDIA T1000") == 0, "no series for other cards");
            Is(Equals(SelfUpdate.Newer("{\"tag_name\": \"v1.2.0\"}", new Version(1, 1, 0)), new Version(1, 2, 0)) && SelfUpdate.Newer("{\"tag_name\":\"v1.1.0\"}", new Version(1, 1, 0)) == null && SelfUpdate.Newer("{}", new Version(1, 1, 0)) == null, "newer release");
            Is(SelfUpdate.ShaFrom(new string('a', 64) + "  BeamNG-Performance-Suite-Setup.exe\r\n") == new string('A', 64) && SelfUpdate.ShaFrom("Not Found") == null, "checksum of a release");

            // signatures
            Is(Signature.Valid(Path.Combine(Environment.SystemDirectory, "wintrust.dll")) || Signature.Valid(typeof(object).Assembly.Location), "a signed Windows file is valid");
            Is(!Signature.IsNvidia(System.Reflection.Assembly.GetExecutingAssembly().Location), "this file isn't NVIDIA's");

            // what is packed inside
            foreach (var f in new[] { "BNGPerfSuite.addon64", "BNGFrameWarp.addon64", "BNGFrameWarp_input.exe", "beamng_perfsuite.zip", "beamctl.ps1", "beamrt-parts.zip" })
                using (var s = Util.Resource("payload/" + f)) Is(s.Length > 1000, f + " is packed");
            Is(System.Version.TryParse(BeamRt.Packed(), out _), "BeamRT's version");
            Is(Util.Table("raytracing.txt").Count == 19 && Util.Table("raytracing.txt").All(r => r.Length == 5 && r[4].Length == 64), "ray tracing list");
            Is(Util.Table("reshade_theme.txt").All(r => r.Length == 3), "ReShade theme");

            ui.Log(passed + " passed, " + failed.Count + " failed");
            if (failed.Count > 0) throw new Exception(string.Join("; ", failed));
        }
    }
}
