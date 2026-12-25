using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Media;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using Path = System.IO.Path;

namespace PerfSuite.Setup
{
    // The Sounds page: make an engine sound, listen to it, put it in the game.
    public partial class MainWindow
    {
        SoundSpec tone;                 // what the sliders show
        SoundPlayer player;
        int listening;                  // counts up, so a sound that was still being made when something changed isn't played

        // The user's own sound, null while there is none.
        static SoundSpec ReadOwn(Game g)
        {
            var d = g == null ? null : Json.Sub(new HubNotes(g).All, "sound");
            if (d == null) return null;
            int N(string key) => (int)Math.Max(-1, Math.Min(99999, Json.Num(d, key)));
            return new SoundSpec { Name = Json.Str(d, "name"), Cylinders = N("cylinders"), Redline = N("redline"), Uneven = Json.Get(d, "uneven") as bool? == true, Aggression = N("aggression"), Growl = N("growl"), Rasp = N("rasp"), Whine = N("whine"), Boom = N("boom"), Depth = d.ContainsKey("depth") ? N("depth") : new SoundSpec().Depth, Chop = d.ContainsKey("chop") ? N("chop") : new SoundSpec().Chop, Idle = d.ContainsKey("idle") ? N("idle") : new SoundSpec().Idle, Size = d.ContainsKey("size") ? N("size") : new SoundSpec().Size, Exhaust = d.ContainsKey("exhaust") ? N("exhaust") : new SoundSpec().Exhaust }.Clean();
        }

        static void WriteOwn(Game g, SoundSpec s)
        {
            var n = new HubNotes(g);
            n.All["sound"] = new Dictionary<string, object> { { "name", s.Name }, { "cylinders", s.Cylinders }, { "redline", s.Redline }, { "uneven", s.Uneven }, { "aggression", s.Aggression }, { "growl", s.Growl }, { "rasp", s.Rasp }, { "whine", s.Whine }, { "boom", s.Boom }, { "depth", s.Depth }, { "chop", s.Chop }, { "idle", s.Idle }, { "size", s.Size }, { "exhaust", s.Exhaust } };
            n.Save();
        }

        static string Script() { using (var r = new StreamReader(Util.Resource("data/pfsSound.lua"))) return r.ReadToEnd(); }

        // Where the sound that plays in the game is, from 1. The last place is the user's own.
        static Option PickOf => Options.Find("suite:sound.pick");
        static int Picked(Game g) { try { var v = Option.Number(new Options(g).Get(PickOf)); return double.IsNaN(v) ? 1 : (int)v; } catch (Exception) { return 1; } }

        // Makes the mod with every sound, puts it with the others and picks this one. An older one from here makes room.
        internal static void Install(Game g, SoundSpec s, IUi ui, System.Threading.CancellationToken stop)
        {
            var folder = Path.Combine(Path.GetTempPath(), "hub-sound-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(folder);
            try
            {
                var zip = Path.Combine(folder, SoundMod.File_);
                var place = SoundMod.Place(s);
                var all = SoundMod.All(place == 0 ? s : ReadOwn(g));
                SoundMod.Build(all, Script(), zip, ui.Step, stop.ThrowIfCancellationRequested);
                Mods.Add(g, zip);
                if (place == 0) { WriteOwn(g, s.Clean()); place = all.Count; }
                var o = new Options(g);
                o.Set(PickOf, place.ToString());
                o.Save();
                ui.Log(all.Count + " engine sounds in the game, playing: " + all[place - 1].Name);
            }
            finally { try { Directory.Delete(folder, true); } catch (IOException) { } }
        }

        void Quiet() { listening++; player?.Stop(); player?.Dispose(); player = null; soundListen.Content = "Listen"; }

        void ShowSound()
        {
            last = sound;
            Go(sound);
            var own = Program.Testing || game == null ? null : ReadOwn(game);
            var now = Program.Testing || game == null ? 1 : Picked(game);
            var playing = now <= SoundSpec.Presets.Length ? SoundSpec.Presets[now - 1] : own ?? SoundSpec.Presets[0];
            if (tone == null) tone = playing.Copy();
            var open = Game.Running && !Program.Testing;
            soundGo.IsEnabled = Installed && !open;
            var there = Program.Testing || game == null ? null : File.Exists(game.InUser(@"mods\" + SoundMod.File_)) ? (playing == own ? SoundMod.Own : playing.Name) : null;
            soundText.Text = open ? "BeamNG is running. Close it to put a sound in the game. You can still try them here." : there != null ? "In the game now: " + there + ". Cars keep their own sound until you press F3 in one and tick Use it in this car, under Sound." : "Pick one, press Listen, change what you like, and put it in the game. There, press F3 in a car and tick Use it in this car, under Sound.";
            soundRows.Children.Clear();

            void Changed() { Quiet(); }
            void Slide(string label, string hint, int now, int min, int max, int step, string unit, Action<int> put)
            {
                var value = new TextBlock { Text = now + unit, Width = 76, TextAlignment = TextAlignment.Right, FontFamily = (FontFamily)Resources["Display"], FontSize = 15, VerticalAlignment = VerticalAlignment.Center };
                var s = new Slider { Minimum = min, Maximum = max, Value = now, SmallChange = step, LargeChange = step * 5 };
                System.Windows.Automation.AutomationProperties.SetName(s, label);
                s.ValueChanged += (o, e) => { var v = Math.Max(min, Math.Min(max, (int)Math.Round(s.Value / step) * step)); value.Text = v + unit; put(v); Changed(); };
                soundRows.Children.Add(Line(null, label, hint, Side(s, value)));
            }
            void Choose(string label, string hint, IEnumerable<(string, bool, Action)> all)
            {
                var box = new StackPanel { Orientation = Orientation.Horizontal };
                foreach (var (name, on, act) in all) { var b = Chip(name, on, () => { act(); Changed(); ShowSound(); }); b.Margin = new Thickness(6, 0, 0, 0); box.Children.Add(b); }
                soundRows.Children.Add(Line(null, label, hint, Side(box)));
            }

            soundPresets.Children.Clear();
            foreach (var p in SoundSpec.Presets) soundPresets.Children.Add(Chip(p.Name, SoundMod.Key(tone) == SoundMod.Key(p), () => { tone = p.Copy(); Changed(); soundScroll.ScrollToTop(); ShowSound(); }));
            if (own != null) soundPresets.Children.Add(Chip(SoundMod.Own, SoundMod.Key(tone) == SoundMod.Key(own), () => { tone = own.Copy(); Changed(); soundScroll.ScrollToTop(); ShowSound(); }, "The one you made last"));
            soundRows.Children.Add(Head("Engine"));
            Choose("Cylinders", null, new[] { 4, 5, 6, 8, 10, 12 }.Select(n => (n.ToString(), tone.Cylinders == n, (Action)(() => tone.Cylinders = n))));
            Slide("Engine size", "Bigger sounds lower and slower, smaller higher and quicker", tone.Size, 1000, 9000, 100, " cc", v => tone.Size = v);
            Choose("Exhaust", "Its length and how open it is give the engine its voice", SoundSpec.Exhausts.Select((name, i) => (name, tone.Exhaust == i, (Action)(() => tone.Exhaust = i))));
            Choose("Firing", "Uneven is the burble of an old V8 or a boxer", new[] { ("Even", !tone.Uneven, (Action)(() => tone.Uneven = false)), ("Uneven", tone.Uneven, () => tone.Uneven = true) });
            Slide("Highest engine speed", "What the sound is made up to. Cars keep their own limit", tone.Redline, 5000, 11000, 100, " rpm", v => tone.Redline = v);
            soundRows.Children.Add(Head("Character"));
            Choose("Idle", "Deep rumbles, Big cam surges, Open pipe is raw", SoundSpec.Idles.Select((name, i) => (name, tone.Idle == i, (Action)(() => tone.Idle = i))));
            Slide("Idle chop", "The lope of a race cam, gone once you rev", tone.Chop, 0, 100, 5, "%", v => tone.Chop = v);
            Slide("Aggression", "How hard it is driven", tone.Aggression, 0, 100, 5, "%", v => tone.Aggression = v);
            Slide("Depth", "The bass you feel, all the way up", tone.Depth, 0, 100, 5, "%", v => tone.Depth = v);
            Slide("Growl", "How dark the exhaust is", tone.Growl, 0, 100, 5, "%", v => tone.Growl = v);
            Slide("Rasp", "Hiss and edge of an open exhaust", tone.Rasp, 0, 100, 5, "%", v => tone.Rasp = v);
            Slide("Gear whine", "Straight-cut race gears", tone.Whine, 0, 100, 5, "%", v => tone.Whine = v);
            Slide("Size of the bangs", "From a pop to a thump in the chest", tone.Boom, 0, 100, 5, "%", v => tone.Boom = v);
            if (Installed && Load())
            {
                soundRows.Children.Add(Head("In the game, also in the F3 menu"));
                foreach (var o in Options.All.Where(o => o.Page == "Sound" && o != PickOf)) soundRows.Children.Add(OptionRow(o, open));
            }
        }

        async void Listen(object o, RoutedEventArgs e)
        {
            if (player != null || (string)soundListen.Content != "Listen") { Quiet(); return; }
            Quiet();
            var mine = listening; var spec = tone.Copy();
            var pops = 0.8;
            if (Installed && Load()) { var v = Option.Number(set.Get(Options.Find("suite:sound.pops"))); if (!double.IsNaN(v)) pops = v; }
            soundListen.Content = "One moment";
            try
            {
                var wav = await Task.Run(() => SoundMaker.Wav(new SoundMaker(spec).Drive(pops)));
                if (mine != listening || page != sound) return;
                player = new SoundPlayer(new MemoryStream(wav));
                player.Play();
                soundListen.Content = "Stop";
                await Task.Delay(wav.Length / (SoundMaker.Rate * 2 / 1000) + 200);
                if (mine == listening) Quiet();
            }
            catch (Exception x) { if (mine == listening) { Quiet(); soundText.Text = "It can't be played: " + x.Message; } }
        }

        async void UseSound(object o, RoutedEventArgs e)
        {
            Quiet();
            if (!Flush()) return;
            var spec = tone.Copy();
            if (await Job("Making the engine sounds", c => Install(game, spec, this, c))) { set = null; Show(sound); }
        }

        async void SaveSound(object o, RoutedEventArgs e)
        {
            Quiet();
            var spec = tone.Copy();
            var d = new Microsoft.Win32.SaveFileDialog { Title = "Save the sound as a mod", Filter = "BeamNG mod|*.zip", FileName = spec.Name + " sound.zip", InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments) };
            if (d.ShowDialog(this) != true) return;
            if (await Job("Making the engine sound", c => SoundMod.Build(new[] { spec }, Script(), d.FileName, ((IUi)this).Step, c.ThrowIfCancellationRequested))) { Show(sound); soundText.Text = "Saved to " + d.FileName; }
        }
    }
}
