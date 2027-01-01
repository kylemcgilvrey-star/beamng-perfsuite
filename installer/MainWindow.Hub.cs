using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;
using Path = System.IO.Path;

namespace PerfSuite.Setup
{
    // The hub's own pages: play, my mods, new mods and settings. Setup's pages are in MainWindow.xaml.cs.
    public partial class MainWindow
    {
        static readonly Color White = Color.FromRgb(0xEA, 0xEC, 0xF0);
        readonly DispatcherTimer saving = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(400) };
        readonly DispatcherTimer around = new DispatcherTimer { Interval = TimeSpan.FromSeconds(3) };
        Grid last;   // the page in the sidebar the user is on; steps like downloads come back to it
        Grid[] Pages => new[] { start, mods, maker, fresh, lab, engines, options, home, files, mp, busy, dlss, steam, done, ask };
        bool Installed => sample || (game != null && File.Exists(game.In(Manifest.Name)));

        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int how);
        public static void ToFront()
        {
            var me = Process.GetCurrentProcess();
            foreach (var p in Process.GetProcesses().Where(p => p.Id != me.Id && p.MainWindowTitle == "BeamNG Mods Hub")) { ShowWindow(p.MainWindowHandle, 9); SetForegroundWindow(p.MainWindowHandle); }
        }

        // ---------------------------------------------------------------- the sidebar

        void Mark()
        {
            foreach (var (b, p) in new[] { (navStart, start), (navMods, mods), (navMaker, maker), (navFresh, fresh), (navLab, lab), (navEngines, engines), (navOptions, options), (navMp, mp), (navHome, home) })
            {
                b.Tag = p == last ? "on" : null;
                b.IsEnabled = page != busy && (p == home || Installed || p == fresh || p == maker || p == lab || p == engines);
            }
        }

        void Navigate(object o, RoutedEventArgs e)
        {
            if (running != null || !Flush()) return;
            if (o != navMaker) madeSaid = null;
            walking = false;
            Show(o == navStart ? start : o == navMods ? mods : o == navMaker ? maker : o == navFresh ? fresh : o == navLab ? lab : o == navEngines ? engines : o == navOptions ? options : o == navMp ? mp : home);
        }

        // Changes when the game, or anyone else, changed what the pages show. Otherwise coming back to the window leaves them alone.
        string stamp;
        string Stamp() => game == null ? "" : (Game.Running ? "1" : "0") + string.Concat(new[] { game.InUser("mods"), game.InUser(@"mods\db.json"), game.SettingsFile, game.InUser(@"settings\perfsuite\suite.json"), game.In(@"BeamRT\active.json") }.Select(f => "|" + File.GetLastWriteTimeUtc(f).Ticks));

        async void Show(Grid to)
        {
            last = to;
            stamp = Stamp();
            if (to != home) Parts();   // a step that failed left its own mark on the counter
            if (to == start) ShowStart();
            else if (to == mods) await ShowMods();
            else if (to == maker) ShowMaker();
            else if (to == fresh) await ShowFresh();
            else if (to == lab) ShowLab();
            else if (to == engines) ShowEngines();
            else if (to == options) ShowOptions();
            else if (to == mp) ShowMp();
            else { Go(home); await Recheck(); }
        }

        // Runs something that isn't setup's own work, with the busy page when it can take a while. True when it finished.
        async Task<bool> Job(string title, Action<CancellationToken> work, bool busyPage = true)
        {
            if (running != null || game == null) return false;
            running = new CancellationTokenSource();
            var token = running.Token;
            if (busyPage) { doneList.Children.Clear(); busyTitle.Text = title; busyText.Text = ""; cancel.IsEnabled = true; Go(busy); Meter(0, "0%", "", Green); }
            Exception failed = null;
            try { await Task.Run(() => work(token)); } catch (Exception e) { failed = (e as AggregateException)?.InnerException ?? e; }
            running = null;
            if (closing) { Close(); return false; }
            if (failed is OperationCanceledException) { Show(last); return false; }
            if (failed == null) return true;
            ((IUi)this).Log("Failed: " + failed);
            Meter(gauge.Value, "Stopped", "", Red);
            Ask("That didn't work", failed.Message, "Back", () => Show(last), "Go to setup");
            onNo = () => Show(home);
            return false;
        }
        Action onNo;

        // An automatic update put a newer hub in place of this one while it was open.
        bool Replaced()
        {
            var me = System.Reflection.Assembly.GetExecutingAssembly().Location;
            if (Program.Testing || running != null || game == null || !me.Is(game.InUser(Updater.Copy)) || !File.Exists(me)) return false;
            try
            {
                if (!Version.TryParse(FileVersionInfo.GetVersionInfo(me).FileVersion, out var v) || new Version(v.Major, v.Minor, Math.Max(0, v.Build)) <= Util.AppVersion || !Flush()) return false;
                Process.Start(new ProcessStartInfo(me, "/game \"" + game.Bin64 + "\" /user \"" + game.User + "\"") { UseShellExecute = false });
                Close();
                return true;
            }
            catch (Exception) { return false; }
        }

        static StackPanel Side(params UIElement[] what) { var s = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(16, 0, 0, 0) }; foreach (var w in what) if (w != null) s.Children.Add(w); return s; }
        Button Small(string text, Action act, string tip = null) { var b = new Button { Style = (Style)Resources["Plain"], Height = 32, FontSize = 13, Padding = new Thickness(14, 0, 14, 0), Content = text, Margin = new Thickness(0, 0, 0, 0), ToolTip = tip }; b.Click += (o, e) => act(); return b; }
        Button Word(string text, Action act, string tip = null) { var b = new Button { Style = (Style)Resources["Link"], Content = text, Margin = new Thickness(0, 0, 18, 0), VerticalAlignment = VerticalAlignment.Center, ToolTip = tip }; b.Click += (o, e) => act(); return b; }
        Button Chip(string text, bool on, Action act, string tip = null) { var b = new Button { Style = (Style)Resources["Segment"], Content = text, Tag = on ? "on" : null, Margin = new Thickness(0, 0, 6, 6), ToolTip = tip }; b.Click += (o, e) => act(); return b; }
        CheckBox Switch(bool on, string name, Action<bool> act)
        {
            var c = new CheckBox { Style = (Style)Resources["Switch"], IsChecked = on };
            System.Windows.Automation.AutomationProperties.SetName(c, name);
            c.Click += (o, e) => act(c.IsChecked == true);
            return c;
        }
        FrameworkElement Head(string t) { var h = Text(t, 13, (Brush)Resources["Accent"], FontWeights.SemiBold); h.Margin = new Thickness(0, 16, 0, 2); return h; }

        FrameworkElement Line(UIElement left, string title, string note, UIElement right)
        {
            var d = new DockPanel { Margin = new Thickness(0, 9, 8, 9) };
            if (left != null) d.Children.Add(left);
            if (right != null) { DockPanel.SetDock(right, Dock.Right); d.Children.Add(right); }
            var t = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            t.Children.Add(Text(title, 14.5, Paint(White), FontWeights.SemiBold));
            if (!string.IsNullOrEmpty(note)) t.Children.Add(Text(note, 12.5, (Brush)Resources["Muted"]));
            d.Children.Add(t);
            return new Border { Child = d, BorderBrush = (Brush)Resources["Line"], BorderThickness = new Thickness(0, 0, 0, 1) };
        }

        // ---------------------------------------------------------------- play

        List<string[]> news = new List<string[]>();
        int modUpdates;

        void ShowStart()
        {
            last = start;
            Go(start);
            startRows.Children.Clear();
            var open = Game.Running && !Program.Testing;
            startTitle.Text = open ? "BeamNG is running" : "Ready to drive";
            var card = checks.FirstOrDefault(c => c.Name == "Graphics card" && c.State == State.Ok);
            startText.Text = open ? "Press F3 in the game to change settings there." : (card != null ? card.Text + ". " : "") + "F3 opens the menu in the game.";
            startMpText.Text = MpLauncher != null ? "Through BeamMP, with the mods its server allows" : "Needs BeamMP, which is free";
            startMp.Content = MpLauncher != null ? "Start BeamMP" : "Set up BeamMP";
            if (updated) startRows.Children.Add(Notice(Green, "The hub updated itself to version " + Util.AppVersion + ".", "What's new", () => Open("https://github.com/" + Releases.Own + "/releases/tag/v" + Util.AppVersion)));
            if (newer != null) startRows.Children.Add(Notice(Green, "Version " + newer + " of the hub is out.", "Get it", () => UpdateSelf()));
            var todo = parts.Count(p => p.Need == Need.Update);
            if (todo > 0) startRows.Children.Add(Notice(Amber, todo == 1 ? "One part has an update." : todo + " parts have updates.", "Look", () => Show(home)));
            if (modUpdates > 0) startRows.Children.Add(Notice(Green, modUpdates == 1 ? "A mod you follow has a new release." : modUpdates + " mods you follow have new releases.", "Look", () => Show(fresh)));

            var out_ = MakerNews().ToList();
            if (out_.Count > 0) startRows.Children.Add(Notice(Green, string.Join(" ", out_), "Look", () => Show(maker)));

            if (SplitReport(game) is string report) startRows.Children.Add(Notice(Amber, "Frame generation didn't run in your last split screen.", "Copy report", () =>
            {
                try { Clipboard.SetText(report); startText.Text = "The report is copied. Paste it where you want to send it."; } catch (Exception) { startText.Text = "Windows didn't let the hub copy the report. Try again."; }
            }));

            if (Installed && Load())
            {
                startRows.Children.Add(Head("Before you start"));
                var looks = new StackPanel { Orientation = Orientation.Horizontal };
                foreach (var n in Options.Presets) looks.Children.Add(Chip(n, set.LookNow() == n, () => { set.Look(n); if (Flush(true)) ShowStart(); }));
                looks.IsEnabled = !open;
                startRows.Children.Add(Line(null, "Look", "Ray tracing, detail and upscaling together", looks));
                foreach (var id in new[] { "ray:enabled", "game:BeamNGNativeNR", "game:BeamNGNativeFG", "suite:warp.enabled" })
                {
                    var o = Options.Find(id);
                    if (set.Shown(o) && set.Get(o) != null) startRows.Children.Add(OptionRow(o, open));
                }
                bool Runs(string id) { var o = Options.Find(id); return set.Shown(o) && (set.Get(o) ?? "true") != "false"; }
                if (!open && new[] { "\"Quality\"", "\"Ultra\"" }.Contains(set.Get(Options.Find("suite:lod.preset"))) && (AddOns.Resting(game) || !Runs("ray:enabled") && !Runs("suite:warp.enabled")))
                    startRows.Children.Add(Notice(Amber, "Detail is still set higher than the game's own, which costs a lot of speed also with everything else off.", "Use the game's", () => { set.Set(Options.Find("suite:lod.preset"), "\"Game\""); if (Flush(true)) ShowStart(); }));
                if (!Program.Testing && Game.IsReShade(AddOns.File_(game)))
                {
                    var two = new StackPanel { Orientation = Orientation.Horizontal, IsEnabled = !open };
                    var resting = AddOns.Resting(game);
                    void Rest(bool rest) { try { AddOns.Rest(game, rest); ShowStart(); } catch (Exception e) { startText.Text = "That didn't work: " + e.Message; } }
                    two.Children.Add(Chip("On", !resting, () => Rest(false)));
                    two.Children.Add(Chip("Off", resting, () => Rest(true)));
                    startRows.Children.Add(Line(null, "Add-ons", resting ? "Off: the game draws exactly as without the suite. No ray tracing, Frame Warp, Reflex or split screen frame generation" : "Off draws exactly as the base game, to compare the speed or when you use none of them", two));
                }
                startRows.Children.Add(Line(null, "Everything else", "Reflections, light, shadows, DLSS, Frame Warp, detail and the overlay", Side(Small("Settings", () => Show(options)))));
            }
            if (news.Count > 0) startRows.Children.Add(Head("News from BeamNG"));
            foreach (var n in news) startRows.Children.Add(Line(null, n[0], n[2], Side(Small("Read", () => Open(n[1])))));
            Parts();
        }

        // Written by the F3 mod (split.lua). Null when it ran, or that was long ago.
        internal static string SplitReport(Game g)
        {
            var file = g?.InUser(@"settings\perfsuite\split_report.json");
            var r = file != null && File.Exists(file) && File.GetLastWriteTimeUtc(file) > DateTime.UtcNow.AddDays(-14) ? Json.File_(file) : null;
            return r != null && Json.Get(r, "works") as bool? == false && Json.Str(r, "text").Length > 0 ? Json.Str(r, "text") : null;
        }

        void Parts()
        {
            var todo = parts.Count(p => p.Need == Need.Update);
            var wanted = parts.Count(p => p.Need != Need.Optional); var ready = Math.Min(wanted, parts.Count(p => p.Need == Need.Ready));
            if (wanted > 0) Meter((double)ready / wanted, ready + " of " + wanted, "parts in place", todo > 0 ? Amber : Green);
        }

        async void LookForNews()
        {
            var g = game;
            var got = await Task.Run(() =>
            {
                var n = 0;
                // Only projects a mod was installed from: the rest is looked at when the page opens.
                if (g != null) foreach (var p in Releases.Projects(g)) try { if (Releases.Installed(g, p.Repo) is string tag && Newest(Releases.Of(p.Repo)) is Release r && r.Tag != tag) n++; } catch (Exception) { }
                return (Releases.News(), n);
            });
            (news, modUpdates) = got;
            if (page == start) ShowStart();
        }

        // After the game started. The hub stays: its window is where one comes back to.
        void Started() { played = true; WindowState = WindowState.Minimized; }
        bool played;

        // ---------------------------------------------------------------- settings

        Options set;
        string optionPage = Options.Pages[0];

        bool Load()
        {
            if (set != null && saving.IsEnabled) return true;   // not written yet
            try { set = new Options(game); return true; }
            catch (Exception e) { ((IUi)this).Log("The settings can't be read: " + e.Message); set = null; return false; }
        }

        // Writes what was changed. False when that failed; the page then says why.
        bool Flush(bool now = false)
        {
            if (!saving.IsEnabled && !now) return true;
            saving.Stop();
            try { set?.Save(); if (page == options) optionsText.Text = "Saved. They count from the next start of the game."; stamp = Stamp(); return true; }
            catch (Exception e)
            {
                ((IUi)this).Log("Failed: " + e.Message);
                var admin = e is UnauthorizedAccessException;
                set = null;
                Ask("The settings weren't saved", e.Message, admin ? "Restart as administrator" : "Try again", () => { if (admin) Elevate(); else Show(last); }, "Back");
                return false;
            }
        }
        void Change(Option o, string raw) { if (set == null) return; set.Set(o, raw); saving.Stop(); saving.Start(); }

        void ShowOptions()
        {
            last = options;
            Go(options);
            var open = Game.Running && !Program.Testing;
            optionPages.Children.Clear(); optionRows.Children.Clear();
            optionReset.IsEnabled = optionLoad.IsEnabled = !open;
            if (!Load()) { optionsText.Text = "The settings can't be read. Start and close BeamNG once, then try again."; return; }
            optionsText.Text = open ? "" : "The same settings as in the F3 menu. They count from the next start of the game.";
            foreach (var p in Options.Pages) optionPages.Children.Add(Chip(p, p == optionPage, () => { if (!Flush()) return; optionPage = p; optionScroll.ScrollToTop(); ShowOptions(); }));
            if (open) optionRows.Children.Add(Notice(Amber, "BeamNG is running. Change settings there with F3, or close it first.", null, null));
            if (optionPage == "Ray tracing" && set.HasRay)
            {
                var presets = new StackPanel { Orientation = Orientation.Horizontal, IsEnabled = !open };
                foreach (var n in Options.Presets) presets.Children.Add(Chip(n, set.PresetKnown && set.Preset == n, () => { set.UsePreset(n); if (Flush(true)) ShowOptions(); }));
                optionRows.Children.Add(Line(null, "Preset", set.PresetKnown ? "Replaces the settings below" : "The first start of the game picks one for your card", presets));
            }
            string group = null;
            foreach (var o in Options.All.Where(o => o.Page == optionPage && set.Shown(o)))
            {
                if (set.Get(o) == null && o.Kind != Kind.Choice) continue;   // the game doesn't have it yet
                if (o.Group != group) optionRows.Children.Add(Head(group = o.Group));
                optionRows.Children.Add(OptionRow(o, open));
            }
            if (optionPage == "Ray tracing" && !set.HasRay) optionRows.Children.Add(Notice(Amber, "Ray tracing isn't installed.", "Setup", () => Show(home)));
            if (optionPage == "DLSS" && !set.HasZip) optionRows.Children.Add(Notice(Amber, "DLSS 5 and frame generation need Zip's mod.", "Setup", () => Show(home)));
            if (optionPage == "Frame Warp" && !set.HasWarp) optionRows.Children.Add(Text("More settings show up here after the first start of the game.", 13, (Brush)Resources["Muted"]));
        }

        FrameworkElement OptionRow(Option o, bool locked)
        {
            var now = set.Get(o);
            UIElement right;
            if (o.Kind == Kind.Check) right = Switch(now == "true", o.Label, on => Change(o, on ? "true" : "false"));
            else if (o.Kind == Kind.Slider)
            {
                var value = new TextBlock { Text = o.Show(Option.Number(now)), Width = 76, TextAlignment = TextAlignment.Right, FontFamily = (FontFamily)Resources["Display"], FontSize = 15, VerticalAlignment = VerticalAlignment.Center };
                var s = new Slider { Minimum = o.Min, Maximum = o.Max, Value = Option.Number(now), SmallChange = o.Step, LargeChange = o.Step * 5 };
                System.Windows.Automation.AutomationProperties.SetName(s, o.Label);
                s.ValueChanged += (x, e) => { var v = Math.Max(o.Min, Math.Min(o.Max, Math.Round(s.Value / o.Step) * o.Step)); value.Text = o.Show(v); Change(o, Option.Raw(v)); };
                right = Side(s, value);
            }
            else if (o.Choices.Length > 6 || o.Choices.Sum(c => c[1].Length) > 50)
            {
                var at = Array.FindIndex(o.Choices, c => c[0] == now);
                var name = new TextBlock { Text = at < 0 ? "?" : o.Choices[at][1], Width = o.Choices.Max(c => c[1].Length) > 12 ? 140 : 90, TextAlignment = TextAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
                void Step(int by) { at = (at + by + o.Choices.Length) % o.Choices.Length; name.Text = o.Choices[at][1]; Change(o, o.Choices[at][0]); }
                right = Side(Small("\u2039", () => Step(at < 0 ? 1 : -1), "Previous"), name, Small("\u203A", () => Step(1), "Next"));
            }
            else
            {
                var box = new StackPanel { Orientation = Orientation.Horizontal };
                foreach (var c in o.Choices)
                {
                    Button b = null;
                    b = Chip(c[1], c[0] == now, () => { foreach (Button x in box.Children) x.Tag = null; b.Tag = "on"; Change(o, c[0]); if (o.Key == "lod.preset") { if (Flush()) ShowOptions(); } });
                    b.Margin = new Thickness(6, 0, 0, 0);
                    box.Children.Add(b);
                }
                right = Side(box);
            }
            if (locked) right.IsEnabled = false;
            return Line(null, o.Label, o.Hint, right);
        }

        void ResetOptions(object o, RoutedEventArgs e) { if (set == null) return; set.Reset(optionPage); if (Flush(true)) { ShowOptions(); optionsText.Text = "This page is back to its defaults. The game's own settings stay as they were."; } }

        void ExportOptions(object o, RoutedEventArgs e)
        {
            if (set == null || !Flush()) return;
            var d = new Microsoft.Win32.SaveFileDialog { Title = "Save these settings", Filter = "Hub settings|*.json", FileName = "My BeamNG settings.json", InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments) };
            if (d.ShowDialog(this) != true) return;
            try { File.WriteAllText(d.FileName, set.Export(), Util.Utf8); optionsText.Text = "Saved to " + d.FileName; } catch (Exception x) { optionsText.Text = "That file can't be written: " + x.Message; }
        }

        void ImportOptions(object o, RoutedEventArgs e)
        {
            if (set == null || !Flush()) return;
            var d = new Microsoft.Win32.OpenFileDialog { Title = "Load settings saved by the hub", Filter = "Hub settings|*.json" };
            if (d.ShowDialog(this) != true) return;
            try { var n = set.Import(File.ReadAllText(d.FileName)); if (Flush(true)) { ShowOptions(); optionsText.Text = "Loaded " + n + " settings from " + Path.GetFileName(d.FileName) + "."; } }
            catch (Exception x) { optionsText.Text = x.Message; }
        }

        // ---------------------------------------------------------------- my mods

        List<Mod> list = new List<Mod>();
        string modKind = "All", modOrder = "Name";
        int asked;

        async Task ShowMods()
        {
            last = mods;
            Go(mods);
            if (!Program.Testing)
            {
                if (list.Count == 0) modsText.Text = "Looking through your mods folder";
                var g = game; var mine = ++asked;
                try { var l = await Task.Run(() => { var all = Mods.List(g); all.AsParallel().ForAll(m => Pictured(m)); return all; }); if (mine != asked) return; list = l; } catch (Exception e) { modsText.Text = "The mods folder can't be read: " + e.Message; return; }
                if (page != mods) return;
            }
            ModRows();
        }

        // Once for each icon, not again for every letter in the search field.
        static readonly System.Runtime.CompilerServices.ConditionalWeakTable<byte[], BitmapSource> icons = new System.Runtime.CompilerServices.ConditionalWeakTable<byte[], BitmapSource>();
        static BitmapSource Pictured(Mod m)
        {
            if (m.Icon == null) return null;
            try
            {
                return icons.GetValue(m.Icon, bytes =>
                {
                    var i = new BitmapImage();
                    i.BeginInit(); i.CacheOption = BitmapCacheOption.OnLoad; i.DecodePixelHeight = 92; i.StreamSource = new MemoryStream(bytes); i.EndInit(); i.Freeze();
                    return i;
                });
            }
            catch (Exception) { m.Icon = null; return null; }
        }

        int typed;
        async void SearchMods(object o, TextChangedEventArgs e)
        {
            var mine = ++typed;
            if (!Program.Testing) await Task.Delay(120);
            if (mine == typed && page == mods) ModRows();
        }

        // A few rows at once and the rest while the window stays usable.
        int rowsFor;
        async void Fill(List<Mod> shown, bool open, Action last)
        {
            var mine = ++rowsFor;
            var server = game != null ? BeamMp.Server(game) : null;
            for (int i = 0; i < shown.Count; i++)
            {
                if (i >= 20 && i % 10 == 0 && !Program.Testing) { await Dispatcher.Yield(DispatcherPriority.Background); if (mine != rowsFor) return; }
                modRows.Children.Add(ModRow(shown[i], open, server));
            }
            last();
        }

        void ModRows()
        {
            modRows.Children.Clear(); modSets.Children.Clear(); modKinds.Children.Clear(); modSort.Children.Clear();
            var open = Game.Running && !Program.Testing;
            var own = list.Where(m => !m.Suite).ToList();
            modsText.Text = own.Count == 0 ? "No mods of your own yet. Drop a zip on this window, or look under New mods." : own.Count + (own.Count == 1 ? " mod, " : " mods, ") + own.Count(m => m.Active == true) + " on, " + Size(own.Sum(m => m.Size)) + ". Drop a zip on this window to add one.";
            if (open) modRows.Children.Add(Notice(Amber, "BeamNG is running. Close it to change mods here.", null, null));
            foreach (var twice in list.Where(m => m.Id.Length > 0).GroupBy(m => m.Id.ToLowerInvariant()).Where(x => x.Count(m => m.Active != false) > 1))
                modRows.Children.Add(Notice(Amber, twice.First().Title + " is there twice: " + string.Join(" and ", twice.Select(m => m.Rel)) + ". Keep one of them.", null, null));

            void Set(string name, Func<IEnumerable<string>> keys, string tip, bool saved = false)
            {
                var c = Chip(name, false, () => UseSet(name, keys()), tip);
                c.IsEnabled = !open && own.Any(m => m.Active != null);
                if (saved)
                {
                    var menu = new ContextMenu(); var item = new MenuItem { Header = "Delete this set" };
                    item.Click += (o, e) => { var n = new HubNotes(game); n.Part("sets").Remove(name); n.Save(); ModRows(); };
                    menu.Items.Add(item); c.ContextMenu = menu;
                }
                modSets.Children.Add(c);
            }
            if (own.Count > 0)
            {
                modSets.Children.Add(new TextBlock { Text = "Switch on", FontSize = 13, Foreground = (Brush)Resources["Muted"], VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(2, 0, 12, 6) });
                Set("Only the suite", () => new string[0], "Switches your other mods off. Good for finding out which mod causes a problem");
                Set("All on", () => own.Select(m => m.Key), "Switches every mod on");
                var sets = game != null ? new HubNotes(game).Part("sets") : new Dictionary<string, object> { { "Offroad with friends", new object[0] } };
                foreach (var s in sets) Set(s.Key == Mods.Before ? "Undo the last change" : s.Key, () => Json.List(s.Value).OfType<string>(), s.Key == Mods.Before ? "The mods that were on before the last set" : "Switches exactly these mods on. Right-click to delete the set", s.Key != Mods.Before);
            }

            if (own.Count > 1)
            {
                var kinds = new[] { "All" }.Concat(own.Select(m => m.Kind).Distinct().OrderBy(k => k)).Concat(own.Any(m => m.Active == false) ? new[] { "Switched off" } : new string[0]).ToList();
                if (!kinds.Contains(modKind)) modKind = "All";
                foreach (var k in kinds) modKinds.Children.Add(Chip(k == "Vehicle" || k == "Map" || k == "Script" ? k + "s" : k, modKind == k, () => { modKind = k; ModRows(); }));
                foreach (var k in new[] { "Name", "Newest", "Largest" }) modSort.Children.Add(Chip(k, modOrder == k, () => { modOrder = k; ModRows(); }, "Sort by this"));
            }
            var find = modSearch.Text.Trim();
            var some = modKind == "All" ? list : modKind == "Switched off" ? list.Where(m => m.Active == false) : list.Where(m => m.Kind == modKind && !m.Suite);
            if (modOrder != "Name") some = modOrder == "Newest" ? some.OrderByDescending(m => m.Changed) : some.OrderByDescending(m => m.Size);
            var shown = some.Where(m => find.Length == 0 || m.Title.Has(find) || m.Author.Has(find) || m.Kind.Has(find) || m.Rel.Has(find)).ToList();
            Fill(shown.Take(400).ToList(), open, () =>
            {
            if (shown.Count > 400) modRows.Children.Add(Text("And " + (shown.Count - 400) + " more. Search for them by name.", 13, (Brush)Resources["Muted"]));
            if (shown.Count == 0 && find.Length > 0) modRows.Children.Add(Text("Nothing found for \u201C" + find + "\u201D.", 13.5, (Brush)Resources["Muted"]));
            });
        }

        static string Size(long b) => b >= 1L << 30 ? (b / (double)(1L << 30)).ToString("0.0") + " GB" : b >= 1 << 20 ? (b >> 20) + " MB" : Math.Max(1, b >> 10) + " KB";

        FrameworkElement ModRow(Mod m, bool locked, string server)
        {
            var box = new Border { Width = 46, Height = 46, CornerRadius = new CornerRadius(7), Margin = new Thickness(0, 0, 14, 0), VerticalAlignment = VerticalAlignment.Center, Background = (Brush)Resources["Raised"] };
            if (Pictured(m) is BitmapSource icon) box.Background = new ImageBrush(icon) { Stretch = Stretch.UniformToFill };
            if (m.Icon == null) box.Child = new TextBlock { Text = m.Kind.Substring(0, 1), FontFamily = (FontFamily)Resources["Display"], FontSize = 20, Foreground = (Brush)Resources["Muted"], HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            var shared = server != null && !m.Folder && !m.Suite && Mods.Shared(game, m);
            var note = string.Join("  \u00B7  ", new[] { m.Suite ? "Part of the suite" : m.Kind, m.Author, m.Version, m.Folder ? "Unpacked" : Size(m.Size), shared ? "On your server" : "", m.Active == null ? "New: the game switches it on at the next start" : "" }.Where(x => x.Length > 0));
            var act = new List<UIElement>();
            if (!m.Suite && !m.Folder)
            {
                if (server != null) act.Add(Word(shared ? "Take off server" : "Put on server", () => { try { Mods.Share(game, m, !shared); } catch (Exception e) { ((IUi)this).Log("Failed: " + e.Message); } ModRows(); }, "Your BeamMP server hands it to everyone who joins"));
                act.Add(Word("Remove", () => { Ask("Remove " + m.Title + "?", Path.GetFileName(m.File) + " goes to the Recycle Bin.", "Remove", async () => { if (await Job(null, c => Mods.Remove(m), false)) Show(mods); }, "Keep it"); }));
            }
            else act.Add(Word("Open", () => Open(m.Folder ? m.File : Path.GetDirectoryName(m.File))));
            if (!m.Suite && m.Active != null) act.Add(Switch(m.Active == true, m.Title, async on => { if (await Job(null, c => Mods.Switch(game, new Dictionary<string, bool> { { m.Key, on } }), false)) { m.Active = on; ModRows(); } }));
            var side = Side(act.ToArray());
            if (locked) side.IsEnabled = false;
            return Line(box, m.Title, note + (m.About.Length > 0 ? "\n" + (m.About.Length > 110 ? m.About.Substring(0, 107) + "..." : m.About) : ""), side);
        }

        async void UseSet(string name, IEnumerable<string> keys) { var k = keys.ToList(); if (await Job(null, c => Mods.UseSet(game, k), false)) { ((IUi)this).Log("Mods switched: " + name); await ShowMods(); } }

        void SaveSet(object o, RoutedEventArgs e)
        {
            var name = setName.Text.Trim();
            if (name.Length == 0 || name.Is(Mods.Before) || game == null) { setName.Focus(); return; }
            try { Mods.SaveSet(game, name); setName.Clear(); ModRows(); } catch (Exception x) { modsText.Text = "The set wasn't saved: " + x.Message; }
        }

        void OpenMods(object o, RoutedEventArgs e) { if (game != null) Open(game.InUser("mods")); }

        void PickMods(object o, RoutedEventArgs e)
        {
            var d = new Microsoft.Win32.OpenFileDialog { Title = "Pick one or more mod zips", Filter = "Mods|*.zip", Multiselect = true, InitialDirectory = Dlss5.Downloads };
            if (d.ShowDialog(this) == true) AddMods(d.FileNames);
        }

        void DragFiles(object o, DragEventArgs e) { e.Effects = running == null && Installed && e.Data.GetDataPresent(DataFormats.FileDrop) ? DragDropEffects.Copy : DragDropEffects.None; e.Handled = true; }
        void DropFiles(object o, DragEventArgs e) { if (running == null && Installed && e.Data.GetData(DataFormats.FileDrop) is string[] f) AddMods(f); }

        async void AddMods(string[] zips)
        {
            if (!Flush()) return;
            if (zips.FirstOrDefault(z => Dlss5.IsMod(Path.GetFileName(z))) is string zip) { await AddZip(zip); return; }
            if (last != fresh && last != maker) last = mods;
            var good = new List<string>(); var bad = new List<string>();
            if (!await Job(zips.Length == 1 ? "Adding the mod" : "Adding " + zips.Length + " mods", c =>
            {
                for (int i = 0; i < zips.Length; i++)
                {
                    c.ThrowIfCancellationRequested();
                    ((IUi)this).Step(5 + 90 * i / zips.Length, Path.GetFileName(zips[i]));
                    try { foreach (var f in Mods.Add(game, zips[i])) { good.Add(f); ((IUi)this).Log("Added " + Path.GetFileName(f)); } }
                    catch (Exception e) when (zips.Length > 1) { bad.Add(e.Message); }
                }
                ((IUi)this).Step(100, "Done");
            })) return;
            if (bad.Count > 0) { Ask(good.Count + " added, " + bad.Count + " left out", string.Join("\n\n", bad.Take(6)), "My mods", () => Show(mods), "Back"); return; }
            Show(mods);
        }

        // ---------------------------------------------------------------- new mods

        class Found { public Project P; public List<Release> All; public string Problem, Have; public bool Notes; }
        List<Found> projects;
        List<FileInfo> downloads = new List<FileInfo>();
        Found suiteNews;

        // The newest one that isn't a test version, or the newest at all.
        static Release Newest(List<Release> all) => all?.FirstOrDefault(r => !r.Early) ?? all?.FirstOrDefault();

        async Task ShowFresh(bool again = false)
        {
            last = fresh;
            Go(fresh);
            FreshRows();
            if (Program.Testing) return;
            LookAround();
            if (projects != null && !again) return;
            var g = game;
            var got = await Task.Run(() => (g == null ? new List<Project>() : Releases.Projects(g)).Concat(new[] { new Project { Repo = Releases.Own } }).AsParallel().AsOrdered().WithDegreeOfParallelism(6).Select(p =>
            {
                var f = new Found { P = p };
                try { f.All = Releases.Of(p.Repo); f.Have = g != null ? Releases.Installed(g, p.Repo) : null; } catch (Exception e) { f.Problem = (e as AggregateException)?.InnerException?.Message ?? e.Message; }
                return f;
            }).ToList());
            suiteNews = got.Last();
            projects = got.Take(got.Count - 1).ToList();
            modUpdates = projects.Count(p => p.Have != null && Newest(p.All) is Release r && r.Tag != p.Have);
            if (page == fresh) FreshRows();
        }

        bool lookingAround;
        async void LookAround()
        {
            if (lookingAround || game == null || Program.Testing) return;
            lookingAround = true;
            var g = game;
            List<FileInfo> now;
            try { now = await Task.Run(() => Mods.Downloaded(g, Dlss5.Downloads)); } catch (Exception) { now = downloads; }
            lookingAround = false;
            if (now.Select(f => f.FullName + f.Length).SequenceEqual(downloads.Select(f => f.FullName + f.Length))) return;
            downloads = now;
            if (page == fresh) FreshRows();
        }

        void FreshRows()
        {
            freshRows.Children.Clear();
            var ready = Installed;
            freshRows.Children.Add(Head("In your Downloads folder"));
            if (downloads.Count == 0) freshRows.Children.Add(Line(null, "Nothing new", "Finished downloads that are BeamNG mods show up here by themselves", null));
            foreach (var f in downloads) freshRows.Children.Add(Line(null, f.Name, Size(f.Length) + "  \u00B7  " + f.LastWriteTime.ToString("g"), ready ? Side(Small("Install", () => AddMods(new[] { f.FullName }))) : null));

            freshRows.Children.Add(Head("Find mods"));
            freshRows.Children.Add(Line(null, "BeamNG's own mod site", "Checked by BeamNG's team. Opens in your browser", Side(Word("Newest", () => Open("https://www.beamng.com/find-new/resources")), Small("Open", () => Open("https://www.beamng.com/resources/")))));
            freshRows.Children.Add(Line(null, "Nexus Mods", "Needs a free account", Side(Small("Open", () => Open("https://www.nexusmods.com/beamngdrive")))));

            freshRows.Children.Add(Head("Releases"));
            if (suiteNews != null || projects != null) freshRows.Children.Add(ProjectRow(suiteNews, true));
            else freshRows.Children.Add(Line(null, "Looking for new releases", "", null));
            var todo = ready && game != null ? (projects ?? new List<Found>()).Where(p => p.Have != null && Newest(p.All) is Release r && Releases.Outdated(game, p.P.Repo, r)).Select(p => Todo(p.P.Repo, p.P.Name, Newest(p.All))).Where(x => x.Item2 != null).ToList() : new List<(string, Action<CancellationToken>)>();
            if (todo.Count > 1) freshRows.Children.Add(Notice(Green, todo.Count + " mods have updates.", "Update all", async () => await GetAll(todo, fresh)));
            foreach (var p in projects ?? new List<Found>()) freshRows.Children.Add(ProjectRow(p, false));
        }

        FrameworkElement ProjectRow(Found f, bool suite)
        {
            var r = Newest(f.All);
            var act = new List<UIElement>();
            if (r != null) act.Add(Word(f.Notes ? "Hide notes" : "What's new", () => { f.Notes = !f.Notes; FreshRows(); }));
            if (f.P.Mine) act.Add(Word("Unfollow", () => { Releases.Follow(game, f.P.Repo, false); projects.Remove(f); FreshRows(); }, "The mod stays installed"));
            string state;
            if (f.Problem != null) state = f.Problem;
            else if (r == null) state = "No releases yet";
            else state = r.Tag + ", " + r.Date.ToString("d MMMM yyyy") + (suite ? "" : f.Have == r.Tag ? ". Installed" : f.Have != null ? ". You have " + f.Have : "");
            if (suite && r != null)
            {
                var v = Version.TryParse(r.Tag.TrimStart('v'), out var x) ? x : Util.AppVersion;
                if (v > Util.AppVersion) { newer = v; act.Add(Small("Update", () => UpdateSelf())); } else state += ". Installed";
            }
            else if (r != null && Installed)
            {
                var zips = r.Files.Where(a => a.Name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)).ToList();
                if (zips.Count == 0) state += ". This release has no zip to install";
                if (f.Have != r.Tag) foreach (var a in zips.Take(3)) act.Add(Small(zips.Count > 1 ? a.Name : f.Have != null ? "Update" : "Install", () => Get(f, r, a), a.Name + ", " + Size(a.Size)));
            }
            var line = Line(null, suite ? "BeamNG Performance Suite and this hub" : string.IsNullOrEmpty(f.P.Name) ? f.P.Repo : f.P.Name, state + (suite || string.IsNullOrEmpty(f.P.About) ? "" : "\n" + f.P.About + "  \u00B7  github.com/" + f.P.Repo), Side(act.ToArray()));
            if (!f.Notes || r == null) return line;
            var all = new StackPanel();
            all.Children.Add(line);
            foreach (var one in f.All.Where(o => !o.Early || o == r).Take(5))
            {
                var t = Text(one.Title + "\n\n" + Plain(one.Notes), 13, Paint(Color.FromRgb(0xD5, 0xDA, 0xE2)));
                t.LineHeight = 20;
                all.Children.Add(new Border { Child = t, Background = (Brush)Resources["Raised"], CornerRadius = new CornerRadius(6), Padding = new Thickness(16, 12, 16, 12), Margin = new Thickness(0, 8, 8, 0) });
            }
            return all;
        }

        // Release notes without their markup.
        public static string Plain(string md)
        {
            md = Regex.Replace((md ?? "").Replace("\r", ""), @"!\[[^\]]*\]\([^)]*\)|<[^>\n]{1,200}>", "");
            md = Regex.Replace(md, @"\[([^\]]+)\]\([^)]*\)", "$1");
            md = Regex.Replace(md, @"^\s{0,3}#{1,6}\s*", "", RegexOptions.Multiline);
            md = Regex.Replace(md, @"^(\s*)[-*+]\s+", "$1\u2022 ", RegexOptions.Multiline);
            md = Regex.Replace(md, @"\*\*|__|`", "");
            md = Regex.Replace(md, "\n{3,}", "\n\n").Trim();
            return md.Length > 4000 ? md.Substring(0, 4000) + "..." : md;
        }

        async void Get(Found f, Release r, Asset a)
        {
            if (!await Job("Installing " + f.P.Name, c => Releases.Install(game, f.P.Repo, r, a, this, c))) return;
            f.Have = r.Tag;
            await ShowFresh();
        }

        async void Follow(object o, RoutedEventArgs e)
        {
            var repo = Releases.RepoFrom(followName.Text);
            if (repo == null || game == null || !Installed) { followName.Focus(); followName.SelectAll(); return; }
            followName.Clear();
            try { Releases.Follow(game, repo, true); } catch (Exception x) { ((IUi)this).Log("Failed: " + x.Message); return; }
            await ShowFresh(true);
        }

        // ---------------------------------------------------------------- the user's server

        async void StartServer(string exe)
        {
            // A console program: it needs its own folder and its own window.
            try { using (Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(exe) })) { } }
            catch (Exception e) { Ask("The server didn't start", e.Message, "Back", () => Show(mp), "Go to setup"); onNo = () => Show(home); return; }
            await Task.Delay(1500);
            if (page == mp) ShowMp();
        }

        // ---------------------------------------------------------------- pictures

        void HubPictures(Action<string> shot)
        {
            var had = game;
            news = new List<string[]> { new[] { "BeamNG.drive update released", "https://", "18 December" } };
            var tmp = Path.Combine(Path.GetTempPath(), "hub-pictures-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path.Combine(tmp, @"Bin64\BeamRT\presets"));
            try
            {
                var g = new Game(Path.Combine(tmp, "Bin64"), Path.Combine(tmp, "user"));
                foreach (var f in new[] { g.In(@"BeamRT\presets\Quality.json"), g.In(@"BeamRT\active.json") })
                    File.WriteAllText(f, "{\"name\":\"Quality\",\"enabled\":true,\"reflections\":true,\"reflectionScale\":1,\"reflectionRange\":600,\"reflectionStrength\":1,\"maxRoughness\":0.4,\"bothLobes\":false,\"gi\":true,\"giScale\":2,\"giRays\":1,\"giDarkRays\":2,\"giHistory\":16}");
                File.WriteAllText(g.In(@"BeamRT\settings.json"), "{\"preset\":\"Quality\"}");
                File.WriteAllText(g.In(@"BeamRT\manifest.json"), "{\"version\": \"" + BeamRt.Packed() + "\"}");
                File.WriteAllText(g.In("BeamRT.addon64"), "x");
                Directory.CreateDirectory(Path.GetDirectoryName(g.SettingsFile));
                File.WriteAllText(g.SettingsFile, "{\"GraphicUpscalingQuality\":0.667,\"GraphicUpscalingSharpness\":0.2,\"GraphicGrassDensity\":1}");
                game = g;
                var look = new Options(g); look.Look("Quality"); look.Save();
                File.WriteAllText(g.InUser(@"settings\perfsuite\split_report.json"), "{\"works\":false,\"text\":\"x\"}");
                parts = new List<Part>(); ShowStart(); Meter(1, "6 of 6", "parts in place", Green, 0); shot("13-play");
                game = null;
                Mod M(string title, string kind, string by, string v, int mb, bool? on) => new Mod { Title = title, Kind = kind, Author = by, Version = v, Size = (long)mb << 20, Active = on, Rel = title + ".zip", File = title + ".zip", Key = title };
                list = new List<Mod> { new Mod { Title = "BeamRT", Kind = "Script", Version = BeamRt.Packed(), Size = 40000, Active = true, Suite = true, Rel = "beamrt.zip", File = "beamrt.zip", Key = "beamrt" }, M("Rock crawler", "Vehicle", "Someone", "2.1", 184, true), M("Mountain pass", "Map", "Someone else", "0.9", 930, false), M("Workshop lights", "Other", "", "1.0", 3, null) };
                Show(mods); shot("14-mods");
                downloads = new List<FileInfo>();
                suiteNews = new Found { P = new Project { Repo = Releases.Own }, All = new List<Release> { new Release { Tag = "v" + Util.AppVersion, Title = "BeamNG Performance Suite " + Util.AppVersion, Date = new DateTime(2026, 12, 23), Notes = "- **A mods hub** in place of the installer\n- Settings before the game starts" } }, Notes = true };
                projects = new List<Found> { new Found { P = new Project { Repo = "someone/trail-truck", Name = "Trail truck", About = "Added by you", Mine = true }, Have = "v1.0", All = new List<Release> { new Release { Tag = "v1.1", Date = new DateTime(2026, 12, 20), Files = new List<Asset> { new Asset { Name = "trail_truck.zip", Size = 90 << 20 } } } } } };
                Show(fresh); shot("15-new-mods");
                MakerMod K(string name, string about, string tag, int days, string have, int got) => new MakerMod { Repo = "k/" + name, Name = name, About = about, Have = have, Outdated = have != null && have != tag, All = new List<Release> { new Release { Tag = tag, Title = tag, Notes = "- A second trail with a river crossing\n- Fewer pop-ins on the long climb", Date = DateTime.Now.AddDays(-days), Files = new List<Asset> { new Asset { Name = name + ".zip", Size = 90 << 20, Downloads = got } } } } };
                karts = new List<KartNow> { new KartNow { Notes = true, Mine = new Mod { Version = "9.0" }, Kart = new Kart { Id = "kart", Name = "Two-Seat Gokart", About = "Home-built off-road karts", Notes = "- New textures", Version = new Version(10, 0), Date = new DateTime(2026, 12, 24), File = new Asset { Name = "kart.zip", Size = 25 << 20 }, Cars = new List<Car> { new Car { Id = "baja", Name = "Baja Kart", About = "Home-built 11 foot two-seat off-road kart with a V-twin" } } } } };
                apps = new List<AppNow> { new AppNow { App = new App { Id = "enginelab", Name = "Engine Lab", About = "An engine simulator: build an engine in 3D, hear it run and drive it in BeamNG", Notes = "", Version = new Version(1, 3, 0), Date = DateTime.Today, File = new Asset { Name = "enginelab-1.3.0-setup.exe", Size = 98 << 20 } } } };
                made = new List<MakerMod> { K("Canyon trails", "A rocky map with slow, steep trails", "v1.2", 0, null, 48), K("Trail truck", "A light crawler with long arms", "v2.0", 3, "v1.4", 312), K("Workshop lights", "Work lights to put next to the car", "v1.0", 40, "v1.0", 95) };
                fresher = new HashSet<string> { made[0].Mark }; notesOpen.Add(made[0].Repo); madeAt = DateTime.Today.AddHours(12); MadeChanged();
                Show(maker); shot("17-maker"); Show(lab); shot("18-engine-lab"); made = null; karts.Clear(); apps.Clear(); fresher.Clear(); notesOpen.Clear(); MadeChanged();
                game = g; Show(engines); shot("19-engines");
                foreach (var p in Options.Pages) { optionPage = p; ShowOptions(); shot("16-settings-" + p.Replace(" ", "-").ToLowerInvariant()); }
            }
            finally { game = had; set = null; try { Directory.Delete(tmp, true); } catch (Exception) { } }
        }
    }
}
