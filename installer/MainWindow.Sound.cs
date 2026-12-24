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

        static SoundSpec ReadTone(Game g)
        {
            var d = g == null ? null : Json.Sub(new HubNotes(g).All, "sound");
            if (d == null) return SoundSpec.Presets[0].Copy();
            int N(string key) => (int)Math.Max(-1, Math.Min(99999, Json.Num(d, key)));
            return new SoundSpec { Name = Json.Str(d, "name"), Cylinders = N("cylinders"), Redline = N("redline"), Uneven = Json.Get(d, "uneven") as bool? == true, Aggression = N("aggression"), Growl = N("growl"), Rasp = N("rasp"), Whine = N("whine"), Boom = N("boom") }.Clean();
        }

        static void WriteTone(Game g, SoundSpec s)
        {
            var n = new HubNotes(g);
            n.All["sound"] = new Dictionary<string, object> { { "name", s.Name }, { "cylinders", s.Cylinders }, { "redline", s.Redline }, { "uneven", s.Uneven }, { "aggression", s.Aggression }, { "growl", s.Growl }, { "rasp", s.Rasp }, { "whine", s.Whine }, { "boom", s.Boom } };
            n.Save();
        }

        static string Script() { using (var r = new StreamReader(Util.Resource("data/pfsSound.lua"))) return r.ReadToEnd(); }

        // Makes the mod and puts it with the others. An older sound from here makes room.
        internal static void Install(Game g, SoundSpec s, IUi ui, System.Threading.CancellationToken stop)
        {
            var folder = Path.Combine(Path.GetTempPath(), "hub-sound-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(folder);
            try
            {
                var zip = Path.Combine(folder, SoundMod.File_);
                SoundMod.Build(s, Script(), zip, ui.Step, stop.ThrowIfCancellationRequested);
                Mods.Add(g, zip);
                WriteTone(g, s.Clean());
                ui.Log("Engine sound in the game: " + s.Clean().Name);
            }
            finally { try { Directory.Delete(folder, true); } catch (IOException) { } }
        }

        void Quiet() { listening++; player?.Stop(); player?.Dispose(); player = null; soundListen.Content = "Listen"; }

        void ShowSound()
        {
            last = sound;
            Go(sound);
            if (tone == null) tone = ReadTone(game);
            var open = Game.Running && !Program.Testing;
            soundGo.IsEnabled = Installed && !open;
            var there = Program.Testing || game == null ? null : File.Exists(game.InUser(@"mods\" + SoundMod.File_)) ? ReadTone(game).Name : null;
            soundText.Text = open ? "BeamNG is running. Close it to put a sound in the game. You can still try them here." : there != null ? "In the game now: " + there + ". Every petrol car you drive has it." : "Pick one, press Listen, change what you like, and put it in the game. Every petrol car you drive then sounds like it.";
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
            foreach (var p in SoundSpec.Presets) soundPresets.Children.Add(Chip(p.Name, tone.Name == p.Name, () => { tone = p.Copy(); Changed(); soundScroll.ScrollToTop(); ShowSound(); }));
            soundRows.Children.Add(Head("Engine"));
            Choose("Cylinders", null, new[] { 4, 5, 6, 8, 10, 12 }.Select(n => (n.ToString(), tone.Cylinders == n, (Action)(() => tone.Cylinders = n))));
            Choose("Firing", "Uneven is the burble of an old V8 or a boxer", new[] { ("Even", !tone.Uneven, (Action)(() => tone.Uneven = false)), ("Uneven", tone.Uneven, () => tone.Uneven = true) });
            Slide("Highest engine speed", "What the sound is made up to. Cars keep their own limit", tone.Redline, 5000, 11000, 100, " rpm", v => tone.Redline = v);
            soundRows.Children.Add(Head("Character"));
            Slide("Aggression", "How hard it is driven", tone.Aggression, 0, 100, 5, "%", v => tone.Aggression = v);
            Slide("Growl", "Low end", tone.Growl, 0, 100, 5, "%", v => tone.Growl = v);
            Slide("Rasp", "Hiss and edge of an open exhaust", tone.Rasp, 0, 100, 5, "%", v => tone.Rasp = v);
            Slide("Gear whine", "Straight-cut race gears", tone.Whine, 0, 100, 5, "%", v => tone.Whine = v);
            Slide("Size of the bangs", "From a crackle to a gunshot", tone.Boom, 0, 100, 5, "%", v => tone.Boom = v);
            if (Installed && Load())
            {
                soundRows.Children.Add(Head("In the game, also in the F3 menu"));
                foreach (var o in Options.All.Where(o => o.Page == "Sound")) soundRows.Children.Add(OptionRow(o, open));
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
            if (await Job("Making the engine sound", c => Install(game, spec, this, c))) Show(sound);
        }

        async void SaveSound(object o, RoutedEventArgs e)
        {
            Quiet();
            var spec = tone.Copy();
            var d = new Microsoft.Win32.SaveFileDialog { Title = "Save the sound as a mod", Filter = "BeamNG mod|*.zip", FileName = spec.Name + " sound.zip", InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments) };
            if (d.ShowDialog(this) != true) return;
            if (await Job("Making the engine sound", c => SoundMod.Build(spec, Script(), d.FileName, ((IUi)this).Step, c.ThrowIfCancellationRequested))) { Show(sound); soundText.Text = "Saved to " + d.FileName; }
        }
    }
}
