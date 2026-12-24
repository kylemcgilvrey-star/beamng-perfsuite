using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Windows;
using Path = System.IO.Path;

namespace PerfSuite.Setup
{
    // The Engines page: engines to fit to the game's cars, one for each sound.
    public partial class MainWindow
    {
        // The script in the installed sounds has to know that an engine can bring its own sound. One from an older hub doesn't.
        static bool SoundsReady(Game g)
        {
            var file = g.InUser(@"mods\" + SoundMod.File_);
            if (!File.Exists(file)) return false;
            try
            {
                using (var z = ZipFile.OpenRead(file))
                {
                    var e = z.GetEntry("lua/vehicle/extensions/auto/pfsSound.lua");
                    if (e == null) return false;
                    using (var r = new StreamReader(e.Open())) return r.ReadToEnd().Contains("pfsSound')");
                }
            }
            catch (InvalidDataException) { return false; }
        }

        // Makes the engines from the cars of the installed game and puts them with the mods, and the sounds with them when they aren't there yet.
        internal static void InstallEngines(Game g, IUi ui, System.Threading.CancellationToken stop)
        {
            var folder = Path.Combine(Path.GetTempPath(), "hub-engines-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(folder);
            try
            {
                var zip = Path.Combine(folder, EngineMod.File_);
                var bays = EngineMod.Build(Path.GetFullPath(g.In(@"..\content\vehicles")), zip, (p, t) => ui.Step(Math.Min(99, p), t), stop.ThrowIfCancellationRequested);
                Mods.Add(g, zip);
                var n = new HubNotes(g);
                n.All["engines"] = g.GameVersion();
                n.Save();
                ui.Log(EngineSpec.All.Length + " engines for " + bays + " kinds of engine bay");
            }
            finally { try { Directory.Delete(folder, true); } catch (IOException) { } }
            if (SoundsReady(g)) { ui.Step(100, "Done"); return; }
            var now = Picked(g);
            Install(g, now >= 1 && now <= SoundSpec.Presets.Length ? SoundSpec.Presets[now - 1] : ReadOwn(g) ?? SoundSpec.Presets[0], ui, stop);
        }

        void ShowEngines()
        {
            last = engines;
            Go(engines);
            var open = Game.Running && !Program.Testing;
            var there = !Program.Testing && game != null && File.Exists(game.InUser(@"mods\" + EngineMod.File_));
            string made = null, now = null;
            if (there) try { made = Json.Str(new HubNotes(game).All, "engines"); now = game.GameVersion(); } catch (IOException) { }
            var old = !string.IsNullOrEmpty(made) && made != now;
            enginesGo.IsEnabled = Installed && !open;
            enginesGo.Content = there ? "Make them again" : "Put them in the game";
            enginesText.Text = open ? "BeamNG is running. Close it to put the engines in the game."
                : old ? "Your engines were made for BeamNG " + made + ", and the game is " + now + " now. Make them again, so they fit its cars."
                : there ? "They are in the game. In the game open Vehicle Config, then Parts, and pick one under Engine. Its upgrades are below it, and boost, rev limit and launch control are under Tuning."
                : "Five engines for the game's petrol cars, each with its own sound, and parts to build it up. They are fitted to the cars of your own game.";
            enginesRows.Children.Clear();
            foreach (var s in EngineSpec.All)
            {
                enginesRows.Children.Add(Head(s.Title));
                enginesRows.Children.Add(Line(null, EngineMod.Power(s, false) + " hp, up to " + EngineMod.Power(s, true) + " hp built", s.About + ". Up to " + s.Redline + " rpm as it comes", null));
                enginesRows.Children.Add(Line(null, "Intake and boost", string.Join(", ", s.Feeds.Select(f => f.Name)), null));
                enginesRows.Children.Add(Line(null, "Block", string.Join(", ", s.Blocks.Select(b => b.Name)), null));
            }
            enginesRows.Children.Add(Head("For all of them"));
            enginesRows.Children.Add(Line(null, "Heads, electronics and flywheels", "Three steps of heads and camshafts, a sport and an adjustable race ECU, lighter flywheels, and anti-lag for the turbos", null));
            enginesRows.Children.Add(Line(null, "The exhaust stays the car's own", "The power above is with a free one. A factory exhaust costs up to a seventh of it, so change it as well", null));
            enginesRows.Children.Add(Line(null, "Too much boost breaks a stock block", "Each block has a limit for torque. The forged and race blocks take more", null));
        }

        async void UseEngines(object o, RoutedEventArgs e)
        {
            if (!Flush()) return;
            if (await Job("Building the engines", c => InstallEngines(game, this, c))) { set = null; Show(engines); }
        }
    }
}
