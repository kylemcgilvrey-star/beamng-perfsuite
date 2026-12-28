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

        // Without a window: Setup.exe /install | /uninstall | /dlss5 <zip> | /raytracing | /remove-raytracing | /rayfile <nvngx_dlssd.dll, a zip with it, or auto> | /rayfiles | /beammp-server <its folder> | /beammp-files <folder to copy the mods to> | /switch-on | /update | /finish-update | /check
        //   | /mods | /add-mod <zip> | /remove-mod <name> | /mod-on <name> | /mod-off <name> | /get <owner/name on GitHub, kart:name or app:name> | /maker | /split-report | /update-mods | /set <setting>=<value> | /look <preset> | /export <file> | /import <file> | /sound <name of a sound on the Sounds page> | /engines
        //   | /selftest | /pictures <folder>
        //   [/game <folder>] [/user <folder>] [/log <file>]
        [STAThread]
        static int Main(string[] args)
        {
            string Value(string name) { var i = Array.FindIndex(args, a => a.Is(name)); return i >= 0 && i + 1 < args.Length ? args[i + 1] : null; }
            bool Flag(string name) => args.Any(a => a.Is(name));
            Testing = Flag("/test") || Flag("/selftest") || Flag("/pictures");
            var action = args.FirstOrDefault(a => new[] { "/install", "/uninstall", "/dlss5", "/raytracing", "/remove-raytracing", "/rayfile", "/rayfiles", "/beammp-server", "/beammp-files", "/switch-on", "/update", "/finish-update", "/mods", "/add-mod", "/remove-mod", "/mod-on", "/mod-off", "/get", "/maker", "/split-report", "/update-mods", "/set", "/look", "/export", "/import", "/sound", "/engines", "/check", "/selftest", "/pictures" }.Any(a.Is))?.ToLowerInvariant();
            if (action == null || action == "/pictures")
            {
                var app = new Application();
                if (action == null) app.DispatcherUnhandledException += (o, e) => { e.Handled = true; MessageBox.Show(e.Exception.Message + "\n\nIf this keeps happening, download setup again.", "BeamNG Performance Suite Setup", MessageBoxButton.OK, MessageBoxImage.Error); };
                // One hub at a time. One that is just closing, to restart itself, gets a moment.
                var one = new System.Threading.Mutex(false, "BeamNGModsHub");
                if (action == null)
                    try { if (!one.WaitOne(4000)) { MainWindow.ToFront(); return 0; } } catch (System.Threading.AbandonedMutexException) { }
                var w = new MainWindow(Value("/game"), Value("/user"), Flag("/go") ? "/go" : Flag("/removing") ? "/removing" : null);
                if (action == null) { app.Run(w); GC.KeepAlive(one); return 0; }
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
                if (Hub(action, action == null ? null : Value(action), game, ui)) return 0;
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

        // The hub's own work without its window. False when it's something else.
        static bool Hub(string action, string value, Game g, IUi ui)
        {
            string Need() => string.IsNullOrEmpty(value) || value[0] == '/' ? throw new Exception(action + " needs something after it.") : value;
            Mod One() => Mods.List(g).FirstOrDefault(m => m.Key.Is(Need())) ?? throw new Exception("There is no mod " + value + ".");
            switch (action)
            {
                case "/mods": foreach (var m in Mods.List(g)) ui.Log((m.Active == true ? "on   " : m.Active == false ? "off  " : "new  ") + m.Key + "  " + m.Kind + "  " + m.Title + "  " + m.Version + (m.Suite ? "  suite" : "")); return true;
                case "/add-mod": foreach (var f in Mods.Add(g, Need())) ui.Log("Added " + Path.GetFileName(f)); return true;
                case "/remove-mod": Mods.Remove(One()); return true;
                case "/mod-on": case "/mod-off": Mods.Switch(g, new Dictionary<string, bool> { { One().Key, action == "/mod-on" } }); return true;
                case "/get":
                    if (Need().StartsWith("kart:")) { Karts.Install(g, Karts.Online().FirstOrDefault(k => k.Id == value.Substring(5)) ?? throw new Exception("There is no such kart."), ui, default); return true; }
                    if (Need().StartsWith("app:")) { Apps.Install(Apps.Online().FirstOrDefault(a => a.Id == value.Substring(4)) ?? throw new Exception("There is no such app."), ui, default); return true; }
                    var repo = Releases.RepoFrom(Need()) ?? throw new Exception("That isn't a GitHub project.");
                    var r = Releases.Of(repo).FirstOrDefault(x => !x.Early) ?? throw new Exception("There is no release.");
                    Releases.Install(g, repo, r, r.Files.FirstOrDefault(a => a.Name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) ?? throw new Exception("The release has no zip."), ui, default);
                    return true;
                case "/sound":
                    MainWindow.Install(g, SoundSpec.Presets.FirstOrDefault(p => p.Name.Is(Need())) ?? throw new Exception("Sounds: " + string.Join(", ", SoundSpec.Presets.Select(p => p.Name))), ui, default);
                    return true;
                case "/engines": MainWindow.InstallEngines(g, ui, default); return true;
                case "/split-report": ui.Log(MainWindow.SplitReport(g) ?? "Nothing to report"); return true;
                case "/maker":
                    try { foreach (var k in Karts.Online()) ui.Log("kart  " + k.Name + "  " + k.Version + string.Concat(k.Cars.Select(c => ", " + c.Name))); } catch (Exception) { }
                    try { foreach (var a in Apps.Online()) ui.Log("app  " + a.Name + "  " + a.Version + "  " + (Apps.Here(a)?.Version.ToString() ?? "-")); } catch (Exception) { }
                    foreach (var m in Maker.All(g)) ui.Log((m.Outdated ? "update  " : m.Have != null ? "have  " : "new  ") + m.Name + "  " + (m.New?.Tag ?? "-") + "  " + (m.Repo ?? m.Link) + "  " + m.About); return true;
                case "/update-mods": foreach (var m in Maker.Update(g, Maker.All(g), ui, default)) ui.Log("Updated " + m); return true;
                case "/set": case "/look": case "/export": case "/import":
                    var o = new Options(g);
                    if (action == "/set") { var at = Need().IndexOf('='); var id = at < 0 ? value : value.Substring(0, at); var opt = Options.All.FirstOrDefault(x => x.Id.Is(id)) ?? throw new Exception("There is no setting " + id + "."); if (at > 0) o.Set(opt, value.Substring(at + 1)); ui.Log(opt.Id + "=" + o.Get(opt)); }
                    else if (action == "/look") o.Look(Options.Presets.FirstOrDefault(p => p.Is(Need())) ?? throw new Exception("Looks: " + string.Join(", ", Options.Presets)));
                    else if (action == "/export") File.WriteAllText(Need(), o.Export(), Util.Utf8);
                    else ui.Log(o.Import(File.ReadAllText(Need())) + " settings");
                    o.Save();
                    return true;
            }
            return false;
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
        // One engine bay with a V8 that has an intake of its own, a turbo for it, and electronics, written as loosely as the game's own files are.
        const string Car = @"{
""car_engine_v8"": { ""information"":{""name"":""V8"",""value"":1000}, ""slotType"":""car_engine"", // comment
  ""slots"":[ [""type"",""default"",""description""], [""car_intake"",""car_intake_v8"",""Intake"",{""coreSlot"":true}] [""car_ecu"",""car_ecu_stock"",""ECU""], [""car_gearbox"",""car_gearbox_5"",""Transmission""], ],
  ""powertrain"":[ [""type"",""name"",""inputName"",""inputIndex""], [""combustionEngine"",""mainEngine"",""dummy"",0], ],
  ""mainEngine"":{ ""torque"":[[""rpm"",""torque""],[0,0],[1000,200],[5000,300],], ""requiredEnergyType"":""gasoline"", ""maxRPM"":5500, ""inertia"":0.2, ""friction"":20, ""soundConfig"":""soundConfig"", ""torqueReactionNodes:"":[""e1"",""e2"",""e3""], },
  ""soundConfig"":{ ""fundamentalFrequencyCylinderCount"":8 },
  ""nodes"":[ [""id"",""posX"",""posY"",""posZ""], {""nodeWeight"":50}, [""e1"",0.1,-1,0.5], [""e2"",-0.1,-1,0.5], [""e3"",0,-1.2,0.8], {""nodeWeight"":3}, ],
},
/* its parts */
""car_intake_v8"": { ""slotType"":""car_intake"", ""mainEngine"":{ ""torqueModIntake"":[[""rpm"",""torque""],[0,0],[5000,10]] }, ""flexbodies"":[[""mesh"",""[group]:""],[""car_intake"",[""car_engine""]]] },
""car_intake_turbo"": { ""slotType"":""car_intake"", ""mainEngine"":{ ""turbocharger"":""turbocharger"" }, ""turbocharger"":{ ""wastegateStart"":7, ""bovSoundFileName"":""bov"" }, ""flexbodies"":[[""mesh"",""[group]:""],[""car_turbo"",[""car_engine""]]] },
""car_ecu_stock"": { ""slotType"":""car_ecu"", ""mainEngine"":{ ""revLimiterRPM"":5400 } }
}";

        static void Engines(string folder, Action<bool, string> Is)
        {
            Is(EngineSpec.All.Select(s => s.Sound).SequenceEqual(SoundSpec.Presets.Select(p => p.Name)) && EngineSpec.All.All(s => SoundSpec.Presets.First(p => p.Name == s.Sound).Cylinders == s.Cylinders), "an engine for every sound");
            foreach (var s in EngineSpec.All) Is(EngineMod.Power(s, false) is int hp && hp > 250 && hp < 700 && EngineMod.Power(s, true) is int most && most > 1.8 * hp && most < 2000, s.Name + ": " + EngineMod.Power(s, false) + " to " + EngineMod.Power(s, true) + " hp");
            var cars = Directory.CreateDirectory(Path.Combine(folder, "vehicles")).FullName; var zip = Path.Combine(folder, EngineMod.File_);
            using (var z = System.IO.Compression.ZipFile.Open(Path.Combine(cars, "car.zip"), System.IO.Compression.ZipArchiveMode.Create))
            {
                foreach (var f in new[] { new[] { "vehicles/car/engine.jbeam", Car }, new[] { "vehicles/car/broken.jbeam", "{ \"mainEngine\"" } })
                    using (var w = new StreamWriter(z.CreateEntry(f[0]).Open())) w.Write(f[1]);
            }
            Is(EngineMod.Build(cars, zip) == 1, "the engines fit the car");
            var all = new Dictionary<string, JMap>();
            using (var z = System.IO.Compression.ZipFile.OpenRead(zip))
                foreach (var e in z.Entries.Where(e => e.FullName.EndsWith(".jbeam")))
                    using (var r = new StreamReader(e.Open())) foreach (var p in JBeam.Parse(r.ReadToEnd()).Items) all.Add(p.Key, (JMap)p.Value);
            foreach (var s in EngineSpec.All)
            {
                var part = all["hub_" + s.Key + "_car_engine"]; var engine = part.Map("mainEngine");
                Is(engine.Str("pfsSound") == s.Sound && engine.Num("maxRPM") == s.MaxRpm && engine.List("torqueReactionNodes:").Count == 3 && part.Str("slotType") == "car_engine", s.Name + " sits where the car's own does");
                var slots = part.List("slots").Skip(1).Cast<List<object>>().ToList();
                Is(slots.Any(r => (string)r[0] == "car_gearbox") && !slots.Any(r => (string)r[0] == "car_ecu" || (string)r[0] == "car_intake"), s.Name + " keeps the gearbox and brings its own electronics");
                Is(slots.Where(r => (string)r[0] != "car_gearbox").All(r => all.TryGetValue((string)r[1], out var d) && d.Str("slotType") == (string)r[0] && all.Values.Count(p => p.Str("slotType") == (string)r[0]) >= 3), s.Name + ": something to choose in every slot");
                foreach (var f in s.Feeds) Is(all["hub_" + s.Key + "_car_engine_intake_" + f.Id] is JMap i && i.Has("turbocharger") == (f.Kind == FeedSpec.How.Turbo) && i.Has("supercharger") == (f.Kind == FeedSpec.How.Roots || f.Kind == FeedSpec.How.Centrifugal), s.Name + ": " + f.Name);
            }
            Is(all["hub_ts6_car_engine_intake_stock"].Map("turbocharger").Str("bovSoundFileName") == "bov", "a turbo looks and hisses like the car's own");
        }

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

            // the hub
            Is(BeamMp.Activate("{\"a\":{\"active\":true}}", "a", false) == "{\"a\":{\"active\":false}}", "a mod is switched off");
            Is(Mods.KeyOf(@"repo\Big_Truck.ZIP") == "big_truck" && Mods.KeyOf(@"unpacked\Thing") == "thing" && Mods.KeyOf("a.b.zip") == "a.b", "the game's names for mods");
            Is(Releases.RepoFrom("https://github.com/some-one/a.mod/releases/tag/v1") == "some-one/a.mod" && Releases.RepoFrom("a/b.git") == "a/b" && Releases.RepoFrom("https://evil.com/a/b") == null && Releases.RepoFrom("a/..") == null && Releases.RepoFrom("nothing") == null, "GitHub links");
            Is(Releases.TagFrom("https://github.com/a/b/releases/tag/v1.0%2B2") == "v1.0+2" && Releases.TagFrom("https://github.com/a/b/releases") == null, "the newest release's name");
            var shop = Maker.Pick("[{\"full_name\":\"k/beamng-big_truck\",\"name\":\"beamng-big_truck\",\"description\":\"T\"},{\"full_name\":\"k/hill\",\"name\":\"hill\",\"topics\":[\"beamng-mod\"]},{\"full_name\":\"k/other\",\"name\":\"other\",\"topics\":[]},{\"full_name\":\"k/beamng-fork\",\"name\":\"beamng-fork\",\"fork\":true},{\"full_name\":\"" + Releases.Own + "\",\"name\":\"beamng-perfsuite\"},{\"full_name\":\"k/beamng-framewarp\",\"name\":\"beamng-framewarp\"}]", "{\"maker\":{\"mods\":[{\"repo\":\"k/hill\",\"name\":\"The hill\"},{\"link\":\"https://www.beamng.com/x\",\"name\":\"Old one\"},{\"link\":\"file://x\"}]}}");
            Is(string.Join("|", shop.Select(m => m.Name)) == "Big truck|The hill|Old one" && shop[2].Repo == null && Maker.Pick(null, null).Count == 0, "which projects are the maker's mods");
            Is(MainWindow.Plain("# A\r\n\r\n- **b** [c](https://d)\n![x](y)") == "A\n\n\u2022 b c", "release notes");
            var rel = Releases.Read("[{\"tag_name\":\"v2\",\"draft\":true},{\"tag_name\":\"v1\",\"name\":\"\",\"published_at\":\"2026-12-20T10:00:00Z\",\"assets\":[{\"name\":\"m.zip\",\"size\":5,\"browser_download_url\":\"https://x\",\"digest\":\"sha256:ab\"}]}]");
            Is(rel.Count == 1 && rel[0].Title == "v1" && rel[0].Files[0].Sha == "ab" && rel[0].Files[0].Size == 5 && rel[0].Date.Year == 2026, "releases are read");
            string KartFeed(string karts) => "{\"tag_name\":\"karts\",\"prerelease\":true,\"body\":" + Json.Text("Hello\n<!-- karts:" + karts + "-->") + ",\"assets\":[{\"name\":\"a-2.0.zip\",\"size\":5,\"digest\":\"sha256:ab\"},{\"name\":\"nosum.zip\"}]}";
            var kart = Karts.Read(KartFeed("[{\"id\":\"a_b\",\"name\":\"A\",\"version\":\"2.0\",\"file\":\"a-2.0.zip\",\"cars\":[{\"id\":\"c_d\",\"name\":\"C\"},{\"id\":\"../y\",\"name\":\"Y\"}]},{\"id\":\"../x\",\"version\":\"1.0\",\"file\":\"a-2.0.zip\"},{\"id\":\"b\",\"version\":\"1.0\",\"file\":\"nosum.zip\"},{\"id\":\"c\",\"version\":\"new\",\"file\":\"a-2.0.zip\"}]"));
            Is(kart[0].Cars.Count == 1 && kart[0].Cars[0].Name == "C", "the other cars in the same mod");
            string AppFeed(string from, string sum) => "{\"tag_name\":\"apps\",\"body\":" + Json.Text("<!-- apps:[{\"id\":\"lab\",\"name\":\"Lab\",\"version\":\"1.2.0\",\"file\":\"lab-1.2.0-setup.exe\"}]-->") + ",\"assets\":[{\"name\":\"lab-1.2.0-setup.exe\",\"browser_download_url\":\"https://github.com/" + from + "/releases/download/apps/lab-1.2.0-setup.exe\"" + sum + "}]}";
            Is(Apps.Read(AppFeed(Releases.Own, ",\"digest\":\"sha256:ab\"")).Count == 1 && Apps.Read(AppFeed(Releases.Own, "")).Count == 0 && Apps.Read(AppFeed("some/one", ",\"digest\":\"sha256:ab\"")).Count == 0 && Apps.Read("{\"message\":\"Not Found\"}").Count == 0, "apps only come from this project, with a checksum");
            Is(Apps.Installed("Lab", "Lab 1.2.0", "1.2.0", "C:\\x\\Lab.exe,0")?.Exe == @"C:\x\Lab.exe" && Apps.Installed("Lab", "Laboratory", "1.2.0", "C:\\x\\Lab.exe") == null && Apps.Installed("Lab", "Lab", "1.2.0", "C:\\x\\un.ico") == null, "an installed app is found");
            Is(kart.Count == 1 && kart[0].Id == "a_b" && kart[0].File.Size == 5 && Karts.Read("{\"message\":\"Not Found\"}").Count == 0, "karts are read, and only whole ones");
            Is(Karts.Older(new Mod { Version = "1.10" }, kart[0]) && !Karts.Older(new Mod { Version = "2.0" }, kart[0]) && !Karts.Older(new Mod { Version = "3.0" }, kart[0]) && !Karts.Older(new Mod { Version = "" }, kart[0]) && !Karts.Older(new Mod { Version = "1.0", Folder = true }, kart[0]) && !Karts.Older(null, kart[0]), "only an older kart with a number is updated");
            Is(Releases.News("{\"appnews\":{\"newsitems\":[{\"title\":\"T\",\"url\":\"https://s\",\"date\":1766000000},{\"title\":\"bad\",\"url\":\"file://x\"}]}}").Count == 1, "news are read, and only web addresses");
            Is(Options.All.Select(o => o.Id).Distinct().Count() == Options.All.Count && Options.All.All(o => Options.Pages.Contains(o.Page) && (o.Default == null || o.Clean(o.Default) == o.Default) && (o.Kind != Kind.Slider || o.Max > o.Min)), "the list of settings");
            var slide = Options.Find("suite:warp.reduction"); var pick = Options.Find("game:GraphicUpscalingQuality");
            Is(slide.Clean("7") == "1" && slide.Clean("\"x\"") == null && slide.Clean("NaN") == null && pick.Clean("0.66") == null && pick.Clean("0.6666") == "0.667" && Options.Find("ray:gi").Clean("1") == null, "values from outside stay within their limits");

            // engine sounds
            foreach (var spec in SoundSpec.Presets)
            {
                var maker = new SoundMaker(spec); var speeds = maker.Speeds();
                Is(spec.Clean().Cylinders == spec.Cylinders && spec.Clean().Redline == spec.Redline && speeds.First() < 900 && speeds.Last() > spec.Redline && speeds.Zip(speeds.Skip(1), (a, b) => b > a).All(x => x), spec.Name + ": engine speeds");
                foreach (var part in SoundMaker.Parts)
                    foreach (var rpm in new[] { speeds.First(), speeds[speeds.Length / 2], speeds.Last() })
                    {
                        var x = maker.Loop(part, rpm); var jump = Enumerable.Range(1, x.Length - 1).Max(i => Math.Abs(x[i] - x[i - 1]));
                        Is(x.All(v => Math.Abs(v) < 0.99f) && x.Max() > 0.05f && Math.Abs(x[0] - x[x.Length - 1]) <= jump, spec.Name + ": " + part + " at " + rpm + " is a loop without a click");
                    }
                Is(SoundMaker.BangCounts.Select((n, k) => maker.Bang(k, n - 1)).All(x => x.Max(v => Math.Abs(v)) < 0.99f && x.Take(400).Max(v => Math.Abs(v)) > 0.2f && Math.Abs(x.Last()) < 0.001f), spec.Name + ": bangs start at once and end in silence");
                double Loud(float[] x, double from, double to) => Math.Sqrt(x.Skip((int)(from * SoundMaker.Rate)).Take((int)((to - from) * SoundMaker.Rate)).Average(v => (double)v * v));
                Is(Enumerable.Range(0, SoundMaker.BangCounts[1]).Select(i => maker.Bang(1, i)).All(x => Loud(x, 0, 0.03) > 2.5 * Loud(x, 0.08, 0.11)), spec.Name + ": a pop is one short hit");
                double Swing(int rpm, double cycles) { var x = maker.Loop(SoundMaker.Part.ExhaustOff, rpm); double part = 120.0 / rpm * cycles; var all = Enumerable.Range(0, (int)(x.Length / part / SoundMaker.Rate)).Select(i => Loud(x, i * part, (i + 1) * part)).ToArray(); return all.Max() / all.Min(); }
                Is(Swing(speeds[1], 0.25) > 1.25 && Swing(speeds.First(r => r > spec.Redline / 2), 1) < 1.15, spec.Name + ": chops at idle and runs smooth above it (" + Swing(speeds[1], 0.25).ToString("0.00") + ", " + Swing(speeds.First(r => r > spec.Redline / 2), 1).ToString("0.00") + ")");
                // What is left under about 150 Hz at the top of the rev counter.
                double Bass(int depth) { var deep = spec.Copy(); deep.Depth = depth; double low = 0, low2 = 0; return Math.Sqrt(new SoundMaker(deep).Loop(SoundMaker.Part.ExhaustOn, speeds.Last()).Average(v => { low += 0.021 * (v - low); low2 += 0.021 * (low - low2); return low2 * low2; })); }
                Is(Bass(100) > 2 * Bass(0), spec.Name + ": depth is heard at the redline too");
            }
            for (int i = 0; i < SoundSpec.Idles.Length; i++)
            {
                // Two halves of an idle loop: as loud as each other, and not the same sound twice.
                var x = new SoundMaker(new SoundSpec { Idle = i }).Loop(SoundMaker.Part.ExhaustOff, 750); int half = x.Length / 2;
                double Sum(Func<int, double> v) => Enumerable.Range(0, half).Sum(v);
                double a = Math.Sqrt(Sum(k => x[k] * x[k])), b = Math.Sqrt(Sum(k => x[half + k] * x[half + k]));
                Is(x.Length > 3 * SoundMaker.Rate && Math.Abs(a / b - 1) < 0.15 && Sum(k => x[k] * x[half + k]) / a / b < 0.97 && a / Math.Sqrt(half) > 0.18, SoundSpec.Idles[i] + ": an idle with weight that doesn't repeat");
            }
            // The middle of the sound, where half of the energy between 20 Hz and 1 kHz lies below: by size and by exhaust.
            double Middle(int size, int exhaust)
            {
                var x = new SoundMaker(new SoundSpec { Size = size, Exhaust = exhaust }).Loop(SoundMaker.Part.ExhaustOff, 750).Take(SoundMaker.Rate).ToArray(); double sum = 0, all = 0;
                for (int hz = 25; hz < 1000; hz += 5)
                {
                    double c = 0, s = 0, turn = 2 * Math.PI * hz / SoundMaker.Rate;
                    for (int i = 0; i < x.Length; i += 4) { c += x[i] * Math.Cos(turn * i); s += x[i] * Math.Sin(turn * i); }
                    var e = Math.Sqrt(c * c + s * s); sum += hz * e; all += e;
                }
                return sum / all;
            }
            Is(Middle(8500, 3) * 1.15 < Middle(5000, 3) && Middle(5000, 3) * 1.15 < Middle(2000, 3), "a bigger engine sounds lower");
            Is(Middle(5000, 0) * 1.1 < Middle(5000, 4), "a short open exhaust sounds brighter than the stock one");
            Is(new SoundSpec { Name = " ", Cylinders = 7, Redline = 1, Rasp = -5, Boom = 900 }.Clean() is SoundSpec odd && odd.Name.Length > 0 && (odd.Cylinders == 6 || odd.Cylinders == 8) && odd.Redline == 5000 && odd.Rasp == 0 && odd.Boom == 100, "a sound from outside stays within its limits");
            Is(SoundSpec.Presets.Select(SoundMod.Key).Distinct().Count() == SoundSpec.Presets.Length && SoundMod.Place(SoundSpec.Presets[3]) == 4 && SoundMod.Place(new SoundSpec { Growl = 5 }) == 0 && SoundMod.All(new SoundSpec { Growl = 5 }).Last().Name == SoundMod.Own, "every sound has its own folder and place");

            // engines, for a car made up here
            var trial = Path.Combine(Path.GetTempPath(), "hub-engines-" + Guid.NewGuid().ToString("N"));
            try { Engines(trial, Is); } finally { try { Directory.Delete(trial, true); } catch (IOException) { } }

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
