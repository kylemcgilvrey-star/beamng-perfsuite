using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using Path = System.IO.Path;

namespace PerfSuite.Setup
{
    public partial class MainWindow : Window, IUi
    {
        static readonly Color Green = Color.FromRgb(0x76, 0xB9, 0), Amber = Color.FromRgb(0xF2, 0xB4, 0), Red = Color.FromRgb(0xF2, 0x55, 0x55), Grey = Color.FromRgb(0x5A, 0x62, 0x70);
        readonly string userFolder;
        readonly DispatcherTimer watch = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        readonly HashSet<string> skip = new HashSet<string>();  // steps the user put off, or that are done, in this run
        readonly HashSet<string> tried = new HashSet<string>();
        Game game;
        List<Check> checks = new List<Check>();
        List<Part> parts = new List<Part>();
        Version newer;
        CancellationTokenSource running;
        Action onYes;
        bool walking, looking, sample;  // walking: going through the steps after Install
        Grid page;

        // then: "/go" installs at once, after an update of the hub; "/auto" too, when the hub updated itself; "/removing" uninstalls, from outside the folder that goes
        public MainWindow(string gameFolder, string user, string then = null)
        {
            InitializeComponent();
            userFolder = user;
            using (var s = Util.Resource("app.ico")) Icon = BitmapFrame.Create(s, BitmapCreateOptions.None, BitmapCacheOption.OnLoad);
            version.Text = "Version " + Util.AppVersion;
            page = last = home;
            saving.Tick += (o, e) => Flush();
            // Behind the running game the hub stands still. It looks again when somebody comes back to it.
            around.Tick += (o, e) => { if (page == fresh && running == null && !Behind) LookAround(); };
            watch.Tick += (o, e) => { if (!Behind) LookForZip(); };
            live.Tick += (o, e) => { if (!Behind) Live(); };
            SourceInitialized += (o, e) => { int round = 2, dark = 1; var h = new WindowInteropHelper(this).Handle; DwmSetWindowAttribute(h, 33, ref round, 4); DwmSetWindowAttribute(h, 20, ref dark, 4); };
            if (Program.Drawing) return;  // the pictures fill it in themselves
            SelfUpdate.Tidy();
            var bin = Game.Normalize(gameFolder) ?? Game.Find();
            game = bin != null ? new Game(bin, userFolder) : null;
            homeTitle.Text = "Looking at your PC";
            Loaded += async (o, e) =>
            {
                await Recheck();
                if (then == "/removing" && game != null) { Uninstall(); return; }
                if (then == "/go" && go.IsEnabled) { Go(null, null); return; }
                if (then == "/auto" && Installed && checks.All(Passed))
                {
                    updated = await Work("Updating to version " + Util.AppVersion, s => s.Install(true));
                    if (closing) return;
                    if (updated) { Go(home); await Recheck(); }
                }
                if (page != ask && Installed && Of("suite")?.Need == Need.Ready && checks.All(c => Passed(c) || c.Name == "Game open")) Show(start);
                newer = await Task.Run(() => SelfUpdate.Check());
                if (then == null && await UpdateAtStart()) return;
                if (Program.Testing) return;
                if (newer != null && page == home) ShowHome(); else if (page == start) ShowStart();
                LookForNews();
                Live(true); live.Start();
            };
            // After closing the game, starting it once, or changing something in it.
            Activated += (o, e) => { if (live.IsEnabled && (DateTime.Now - madeAt).TotalSeconds > 20) Live(); };
            Activated += async (o, e) => { if (running != null || homeTitle.Text == "Looking at your PC") return; if (Replaced()) return; if (page == home) await Recheck(); else if ((page == start || page == mods || page == options) && Stamp() != stamp || page == lab) Show(page); };
        }

        bool Behind => !IsActive && Game.Running;

        [DllImport("dwmapi.dll")] static extern int DwmSetWindowAttribute(IntPtr window, int what, ref int value, int size);

        // ---------------------------------------------------------------- pages

        void Go(Grid to)
        {
            foreach (var p in Pages) p.Visibility = p == to ? Visibility.Visible : Visibility.Collapsed;
            page = to;
            Mark();
            ShowLog(false);
            if (to == dlss) { LookForZip(); watch.Start(); } else watch.Stop();
            if (to == fresh) around.Start(); else around.Stop();
            change.IsEnabled = to == home || to == start;
        }

        void ShowLog(bool on) { logPage.Visibility = on ? Visibility.Visible : Visibility.Collapsed; details.Content = on ? "Hide details" : "Show details"; if (on) log.ScrollToEnd(); }
        void ToggleDetails(object o, RoutedEventArgs e) => ShowLog(logPage.Visibility != Visibility.Visible);

        void Meter(double value, string text, string note, Color color, double seconds = 0.6) { gauge.Color = color; gauge.Go(value, seconds); gaugeText.Text = text; gaugeNote.Text = note; }

        async Task Recheck()
        {
            if (looking) return;
            looking = true;
            var g = game;
            var c = new List<Check>(); var p = new List<Part>();
            try { await Task.Run(() => { c = Game.CheckAll(g); if (g != null) p = Part.All(g); }); }
            catch (Exception e) { ((IUi)this).Log("Checking failed: " + e.Message); }
            looking = false;
            if (g != game) return;
            checks = c; parts = p;
            if (page == home) ShowHome();
        }

        Part Of(string id) => parts.FirstOrDefault(p => p.Id == id);

        void ShowHome()
        {
            last = home;
            Go(home);
            if (!Program.Testing) folder.Text = game != null ? Path.GetDirectoryName(game.Bin64) : "No game folder yet";
            folder.ToolTip = game != null ? folder.Text : null;
            rows.Children.Clear();
            var stop = checks.FirstOrDefault(c => c.State == State.Fail);
            var todo = parts.Where(p => p.Need == Need.Missing || p.Need == Need.Update).ToList();
            var installed = sample || (game != null && File.Exists(game.In(Manifest.Name)));

            if (newer != null) rows.Children.Add(Notice(Green, "Version " + newer + " is out. This setup is " + Util.AppVersion + ".", "Get it", () => UpdateSelf()));
            foreach (var c in checks.Where(c => c.State == State.Fail || c.State == State.Warn))
            {
                var fix = c.Name == "Game folder" ? ("Restart as administrator", Elevate) : c.Name == "BeamNG.drive" && game == null ? ("Pick folder", () => PickFolder(null, null))
                    : c.Name == "Graphics driver" ? ("Get driver", () => Open("https://www.nvidia.com/Download/index.aspx")) : c.Name == "Ray Reconstruction" ? ("Pick file", () => ShowFiles()) : c.Name == "First start" ? ("Start BeamNG", () => Play(null, null)) : ((string, Action))(null, null);
                rows.Children.Add(Notice(c.State == State.Fail ? Red : Amber, c.Text + ".", fix.Item1, fix.Item2));
            }
            foreach (var p in parts) rows.Children.Add(Row(p));
            if (installed && stop == null && game != null && !Shortcuts.OnDesktop) rows.Children.Add(FileRow("The hub on your desktop", "It's in the Start menu already, as BeamNG Mods Hub", "Add", () => { try { Shortcuts.AddDesktop(game); } catch (Exception x) { ((IUi)this).Log("No shortcut: " + (x.InnerException ?? x).Message); } ShowHome(); }));

            var ready = parts.Count(p => p.Need == Need.Ready);
            var wanted = parts.Count(p => p.Need != Need.Optional);
            var updates = todo.Where(p => p.Need == Need.Update).ToList();
            homeTitle.Text = stop != null ? "One thing first" : !installed ? (updates.Any(p => p.Id == "suite") ? "Ready to update" : "Ready to install") : todo.Count == 0 ? "Everything is up to date" : updates.Count > 0 ? "Updates are ready" : "Almost there";
            var card = checks.FirstOrDefault(c => c.Name == "Graphics card" && c.State == State.Ok);
            homeText.Text = stop != null ? "Setup can go on once this is fixed." : !installed ? "Everything below is set up for you, and Uninstall puts it all back." + (card != null ? " Found: " + card.Text + "." : "")
                : todo.Count == 0 ? (card != null ? card.Text + "." : "Start BeamNG and press F3.") : updates.Count > 0 ? "Press Update. Your settings are kept." : "Press Finish setup to add what's missing.";
            go.Content = !installed ? (updates.Any(p => p.Id == "suite") ? "Update" : "Install") : updates.Count > 0 ? "Update" : todo.Count > 0 ? "Finish setup" : "Reinstall";
            go.Style = (Style)Resources[installed && todo.Count == 0 ? "Plain" : "Main"];
            play.Style = (Style)Resources[installed && todo.Count == 0 ? "Main" : "Plain"];
            go.Height = play.Height = 48;
            DockPanel.SetDock(play, Dock.Left);
            go.IsEnabled = (game != null || Program.Testing) && stop == null;
            play.Visibility = installed && stop == null ? Visibility.Visible : Visibility.Collapsed;
            remove.Visibility = ray.Visibility = installed ? Visibility.Visible : Visibility.Collapsed;
            remove.IsEnabled = ray.IsEnabled = stop == null;
            if (game != null) ray.Content = RayTracing.Installed(game) ? "Remove screen-space fallback" : "Add screen-space fallback";
            Meter(wanted == 0 ? 0 : Math.Min(1, (double)ready / wanted), wanted == 0 ? "" : Math.Min(ready, wanted) + " of " + wanted, wanted == 0 ? "" : ready >= wanted ? "parts in place" : "parts in place so far", stop != null ? Red : updates.Count > 0 ? Amber : Green);
        }

        // ---------------------------------------------------------------- rows

        static TextBlock Text(string t, double size, Brush color, FontWeight? weight = null) => new TextBlock { Text = t, FontSize = size, Foreground = color, FontWeight = weight ?? FontWeights.Normal, TextWrapping = TextWrapping.Wrap };
        static Brush Paint(Color c) => new SolidColorBrush(c);

        FrameworkElement Mark(Need n)
        {
            var c = n == Need.Ready ? Green : n == Need.Update ? Amber : Grey;
            var g = new Grid { Width = 22, Height = 22, Margin = new Thickness(0, 0, 16, 0), VerticalAlignment = VerticalAlignment.Center };
            g.Children.Add(new Ellipse { Stroke = Paint(c), StrokeThickness = 1.5, Fill = n == Need.Ready ? Paint(c) : Brushes.Transparent });
            var d = n == Need.Ready ? "M 6,11.5 L 9.7,15 L 16,8" : n == Need.Update ? "M 11,16 L 11,6.5 M 7.2,10 L 11,6.2 L 14.8,10" : "M 7,11 L 15,11";
            if (n == Need.Missing) d = "M 11,6 L 11,15.5 M 7.2,12 L 11,15.8 L 14.8,12";
            g.Children.Add(new System.Windows.Shapes.Path { Data = Geometry.Parse(d), Stroke = n == Need.Ready ? Paint(Color.FromRgb(0x0E, 0x10, 0x14)) : Paint(n == Need.Update ? Amber : Color.FromRgb(0x9B, 0xA3, 0xB0)), StrokeThickness = 1.8, StrokeStartLineCap = PenLineCap.Round, StrokeEndLineCap = PenLineCap.Round, StrokeLineJoin = PenLineJoin.Round });
            return g;
        }

        FrameworkElement Row(Part p)
        {
            var d = new DockPanel { Margin = new Thickness(0, 9, 4, 9) };
            var real = game != null;
            var mark = Mark(p.Need);
            d.Children.Add(mark);
            var installed = sample || (game != null && File.Exists(game.In(Manifest.Name)));
            Action act = !real ? null : p.Id == "dlss5" && installed && Game.Series > 0 && (p.Need != Need.Ready) && Dlss5.DisabledLoader(game) == null ? () => { skip.Clear(); walking = false; ShowDlss(); }
                : p.Id == "latewarp" && installed && p.Need == Need.Missing ? () => { skip.Clear(); walking = false; ShowSteam(null); }
                : p.Id == "beamrt" && BeamRt.Possible ? () => ShowFiles() : (Action)null;
            FrameworkElement right;
            if (act != null && checks.All(c => c.State != State.Fail))
            {
                var b = new Button { Style = (Style)Resources["Plain"], Height = 32, FontSize = 13, Padding = new Thickness(14, 0, 14, 0), Content = p.Need == Need.Update ? "Update" : "Add" };
                b.Click += (o, e) => act();
                right = b;
                if (p.Id == "beamrt")   // its button is for the files, so the version stays in view
                {
                    b.Content = "Files";
                    var both = new StackPanel { Orientation = Orientation.Horizontal };
                    both.Children.Add(new TextBlock { Text = p.Versions ?? "", FontFamily = (FontFamily)Resources["Display"], FontSize = 15, Foreground = Paint(p.Need == Need.Update ? Amber : Color.FromRgb(0xEA, 0xEC, 0xF0)), VerticalAlignment = VerticalAlignment.Center, Margin = new Thickness(0, 0, 14, 0) });
                    both.Children.Add(b);
                    right = both;
                }
            }
            else right = new TextBlock { Text = p.Versions ?? "", FontFamily = (FontFamily)Resources["Display"], FontSize = 15, Foreground = Paint(p.Need == Need.Update ? Amber : p.Need == Need.Ready ? Color.FromRgb(0xEA, 0xEC, 0xF0) : Color.FromRgb(0x9B, 0xA3, 0xB0)) };
            right.VerticalAlignment = VerticalAlignment.Center; right.Margin = new Thickness(16, 0, 0, 0);
            DockPanel.SetDock(right, Dock.Right);
            d.Children.Add(right);
            var t = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            t.Children.Add(Text(p.Name + (p.Need == Need.Optional ? "  (optional)" : ""), 14.5, Paint(Color.FromRgb(0xEA, 0xEC, 0xF0)), FontWeights.SemiBold));
            t.Children.Add(Text(p.Note, 13, (Brush)Resources["Muted"]));
            d.Children.Add(t);
            return new Border { Child = d, BorderBrush = (Brush)Resources["Line"], BorderThickness = new Thickness(0, 0, 0, 1) };
        }

        FrameworkElement Notice(Color color, string text, string button, Action act)
        {
            var d = new DockPanel();
            if (button != null)
            {
                var b = new Button { Style = (Style)Resources["Plain"], Height = 32, FontSize = 13, Padding = new Thickness(14, 0, 14, 0), Content = button, Margin = new Thickness(14, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
                b.Click += (o, e) => act();
                DockPanel.SetDock(b, Dock.Right);
                d.Children.Add(b);
            }
            var t = Text(text, 13.5, Paint(Color.FromRgb(0xEA, 0xEC, 0xF0)));
            t.VerticalAlignment = VerticalAlignment.Center;
            d.Children.Add(t);
            return new Border { Child = d, Background = Paint(Color.FromArgb(0x22, color.R, color.G, color.B)), BorderBrush = Paint(Color.FromArgb(0x70, color.R, color.G, color.B)), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(6), Padding = new Thickness(14, 9, 9, 9), Margin = new Thickness(0, 0, 4, 8) };
        }

        // ---------------------------------------------------------------- what setup reports, from its own thread

        void OnUi(Action a) { if (!Dispatcher.CheckAccess()) Dispatcher.BeginInvoke(a); else a(); }

        void IUi.Step(int percent, string text) => OnUi(() =>
        {
            Meter(percent / 100.0, percent + "%", "", Green, 0.35);
            busyText.Text = text;
            if (page == steam) { steamText.Text = text; steamText.Foreground = (Brush)Resources["Muted"]; }
        });

        void IUi.Log(string text) => OnUi(() =>
        {
            log.AppendText(DateTime.Now.ToString("HH:mm:ss") + "  " + text + Environment.NewLine);
            if (page != busy || text.StartsWith("Failed:")) return;
            var d = new DockPanel { Margin = new Thickness(0, 6, 8, 6) };
            var m = Mark(Need.Ready);
            m.VerticalAlignment = VerticalAlignment.Top; m.LayoutTransform = new ScaleTransform(0.85, 0.85);
            d.Children.Add(m);
            d.Children.Add(Text(text, 14, Paint(Color.FromRgb(0xD5, 0xDA, 0xE2))));
            doneList.Children.Add(d);
            doneScroll.ScrollToEnd();
        });

        void IUi.ShowQr(bool[,] q) => OnUi(() => ShowQr(q));

        void ShowQr(bool[,] q)
        {
            qrBox.Visibility = q == null ? Visibility.Collapsed : Visibility.Visible;
            if (q == null) { qr.Source = null; return; }
            int n = q.GetLength(0);
            var bytes = new byte[n * n];
            for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) bytes[y * n + x] = (byte)(q[y, x] ? 0 : 255);
            qr.Source = BitmapSource.Create(n, n, 96, 96, PixelFormats.Gray8, null, bytes, n);
        }

        // ---------------------------------------------------------------- the walk: install, DLSS 5, Steam, ready

        // Runs one piece of work. True when it finished; else a page says what happened.
        async Task<bool> Work(string title, Action<Installer> work, bool ownPage = true)
        {
            if (running != null || game == null) return false;
            running = new CancellationTokenSource();
            var token = running.Token;
            if (ownPage) { doneList.Children.Clear(); busyTitle.Text = title; busyText.Text = ""; cancel.IsEnabled = true; Go(busy); Meter(0, "0%", "", Green); }
            Exception failed = null;
            try { await Task.Run(() => { using (var s = new Installer(game, this, token)) try { work(s); } finally { if (File.Exists(game.In(Manifest.Name))) s.M.Save(); } }); }
            catch (Exception e) { failed = e; }
            running = null;
            ShowQr(null);
            if (failed == null) return true;
            if (closing) { Close(); return false; }
            if (failed is OperationCanceledException) { if (page != steam) { walking = false; Go(home); await Recheck(); } return false; }
            ((IUi)this).Log("Failed: " + failed);
            if (page == steam) { ShowSteam(failed.Message); return false; }
            Meter(gauge.Value, "Stopped", "", Red);
            Ask("That didn't work", failed.Message + "\n\nWhat was already done is kept, and trying again goes on from there. Show details has the full story.", "Try again", async () => { if (!await Work(title, work)) return; if (walking || title == "Adding DLSS 5") await Next(); else BackHome(null, null); }, "Back");
            return false;
        }

        async void Go(object o, RoutedEventArgs e)
        {
            skip.Clear(); walking = true;
            if (await Work(go.Content as string == "Install" ? "Installing" : go.Content as string == "Update" ? "Updating" : go.Content as string == "Finish setup" ? "Finishing setup" : "Reinstalling", s => s.Install())) await Next();
        }

        // The next thing that still needs the user, else the end.
        async Task Next()
        {
            page = busy;
            await Recheck();
            var d = Of("dlss5"); var w = Of("latewarp");
            if (walking && d != null && Game.Series > 0 && d.Need != Need.Ready && !skip.Contains("dlss5")) { ShowDlss(); return; }
            if (walking && w != null && w.Need != Need.Ready && !skip.Contains("latewarp")) { ShowSteam(null); return; }
            ShowDone(d, w);
        }

        void ShowDone(Part d, Part w)
        {
            var left = new List<string>();
            if (d != null && d.Need == Need.Missing) left.Add("DLSS 5 and frame generation");
            if (w != null && w.Need == Need.Missing) left.Add("Frame Warp's file");
            skipped.Visibility = left.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            skippedText.Text = "Still to add: " + string.Join(" and ", left) + ". Open setup again whenever you like and press Finish setup.";
            doneText.Text = "Start the game and pick a map. The first start takes a little longer." + (Of("beamrt")?.Need == Need.Ready && BeamRt.Possible ? "\n\nFor ray tracing, set in Options > Graphics: Lighting quality Ultra, Screen-space reflections Off, Ambient occlusion Off or Low." : "");
            doneMp.Visibility = MpLauncher != null ? Visibility.Visible : Visibility.Collapsed;
            Go(done);
            var wanted = parts.Count(p => p.Need != Need.Optional);
            Meter(wanted == 0 ? 1 : Math.Min(1, (double)parts.Count(p => p.Need == Need.Ready) / wanted), "Ready", "", Green, 1);
        }

        async void SkipStep(object o, RoutedEventArgs e)
        {
            if (running != null) { running.Cancel(); return; }  // the Steam code is showing
            skip.Add(page == dlss ? "dlss5" : "latewarp");
            if (walking) await Next(); else { Go(home); await Recheck(); }
        }

        // ---------------------------------------------------------------- DLSS 5

        DateTime opened;

        void ShowDlss()
        {
            var card = Game.Series;
            dlssText.Text = card == 50 ? "Both come with a mod by Zip. Its license doesn't let us include it, so you download it once and setup does the rest."
                : "Both come with a mod by Zip. On RTX " + card + " cards it's experimental: Zip hasn't tested it on them and says to use it at your own risk. Skip this if you'd rather not.";
            dlssFile.Text = "Download \u201CZipNativDLSS Rtx" + card + "00\u201D, the one for your card";
            tried.Clear();
            opened = DateTime.Now;
            Go(dlss);
            Meter(gauge.Value, "DLSS 5", "Waiting for the download", Green);
        }

        async void LookForZip()
        {
            if (running != null || looking) return;
            looking = true;
            var (zip, other) = await Task.Run(() => { var z = Dlss5.Suggest(Game.Series, out var o); return (z, o); });
            looking = false;
            if (page != dlss || running != null) return;
            dlssWatch.Text = other != null ? "Found a download, but not the right one. " + other : "Watching " + Dlss5.Downloads;
            dlssWatch.Foreground = other != null ? Paint(Amber) : (Brush)Resources["Muted"];
            // On older cards the mod is a choice, so a download from before this page opened is only offered.
            if (zip != null && Game.Series != 50 && File.GetLastWriteTime(zip) < opened) { dlssWatch.Text = "You already have " + Path.GetFileName(zip) + ". Use \u201CPick the zip myself\u201D to add it."; return; }
            if (zip != null && tried.Add(zip)) await AddZip(zip);
        }

        async Task AddZip(string zip) { if (await Work("Adding DLSS 5", s => s.AddDlss5(zip))) { skip.Add("dlss5"); await Next(); } }
        void OpenNexus(object o, RoutedEventArgs e) => Open(Dlss5.Page);

        async void PickZip(object o, RoutedEventArgs e)
        {
            var d = new Microsoft.Win32.OpenFileDialog { Title = "Pick the DLSS 5 zip you downloaded from Nexus Mods", Filter = "Zip files|*.zip", InitialDirectory = Dlss5.Downloads };
            if (d.ShowDialog(this) == true) await AddZip(d.FileName);
        }

        // ---------------------------------------------------------------- Steam

        void ShowSteam(string problem)
        {
            steamText.Text = problem ?? ""; steamText.Foreground = Paint(Amber);
            steamGo.IsEnabled = true;
            steamGo.Content = problem == null ? "Show the QR code" : "Try again";
            steamSkip.Content = "Skip for now";
            Go(steam);
            Meter(gauge.Value, "Frame Warp", "One file from Steam", Green);
        }

        void OpenFinals(object o, RoutedEventArgs e) => Open("https://store.steampowered.com/app/2073850/");

        async void StartSteam(object o, RoutedEventArgs e)
        {
            steamGo.IsEnabled = false;
            steamSkip.Content = "Cancel";
            qrHint.Text = "Getting the code";
            var ok = await Work(null, s => s.LatewarpFromSteam(), false);
            qrHint.Text = "The code appears here";
            if (ok) { skip.Add("latewarp"); await Next(); }
            else if (page == steam && steamGo.IsEnabled == false) ShowSteam(null);
        }

        // ---------------------------------------------------------------- the files for ray tracing

        List<string[]> found;   // Ray Reconstruction files on this PC: version and path. null while looking
        List<string> games = new List<string>();
        bool searching;

        async void ShowFiles()
        {
            Go(files);
            FileRows();
            if (searching) return;
            searching = true;
            string problem = null;
            try { var g = game; (games, found) = await Task.Run(() => (Game.FindAll(), BeamRt.Found(g))); }
            catch (Exception e) { found = new List<string[]>(); problem = e.Message; ((IUi)this).Log("Looking for " + BeamRt.RrName + " failed: " + e.Message); }
            searching = false;
            if (page == files) FileRows(problem);
        }

        FrameworkElement FileRow(string title, string note, string button, Action act, bool on = false)
        {
            var d = new DockPanel { Margin = new Thickness(0, 9, 4, 9) };
            d.Children.Add(Mark(on ? Need.Ready : Need.Optional));
            if (button != null)
            {
                var b = new Button { Style = (Style)Resources["Plain"], Height = 32, FontSize = 13, Padding = new Thickness(14, 0, 14, 0), Content = button, Margin = new Thickness(16, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
                b.Click += (o, e) => act();
                DockPanel.SetDock(b, Dock.Right);
                d.Children.Add(b);
            }
            var t = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            t.Children.Add(Text(title, 14.5, Paint(Color.FromRgb(0xEA, 0xEC, 0xF0)), FontWeights.SemiBold));
            t.Children.Add(Text(note, 12.5, (Brush)Resources["Muted"]));
            d.Children.Add(t);
            return new Border { Child = d, BorderBrush = (Brush)Resources["Line"], BorderThickness = new Thickness(0, 0, 0, 1) };
        }

        void FileRows(string problem = null)
        {
            fileRows.Children.Clear();
            void Head(string t) { var h = Text(t, 13, (Brush)Resources["Accent"], FontWeights.SemiBold); h.Margin = new Thickness(0, 12, 0, 0); fileRows.Children.Add(h); }
            if (problem != null) fileRows.Children.Add(Notice(Amber, problem, null, null));
            var bin = game?.Bin64 ?? @"C:\Steam\steamapps\common\BeamNG.drive\Bin64";
            var version = game != null ? BeamRt.RrVersion(game) : "310.5.3"; var picked = game != null ? BeamRt.Picked(game) ?? BeamRt.Choice : null;
            if (picked == "auto") picked = null;
            fileAuto.Visibility = picked != null ? Visibility.Visible : Visibility.Collapsed;

            Head("BeamNG");
            fileRows.Children.Add(FileRow(Game.Exe, bin, "Change", () => PickFolder(null, null), true));
            foreach (var other in games.Where(o => !o.Is(bin))) fileRows.Children.Add(FileRow("Another copy of the game", other, "Use this", () => UseGame(other)));

            Head("Ray Reconstruction, NVIDIA's denoiser");
            var said = game != null ? BeamRt.RrInGame(game) : null;
            fileRows.Children.Add(FileRow(BeamRt.RrName + (version != null ? "  " + version : ""),
                (version == null && picked == null ? "Not in the game's folder. The driver may still have it" : (picked != null ? "Picked by you: " + picked : "Chosen by setup")) + (said != null ? "\nIn the game last time: " + said : ""), null, null, version != null || picked != null));
            if (found == null) { fileRows.Children.Add(FileRow("Looking for others on this PC", "This can take a minute or two. You can pick the file already", null, null)); return; }
            foreach (var f in found.Where(f => !f[1].StartsWith(bin + "\\", StringComparison.OrdinalIgnoreCase) && !f[1].Is(picked)).Take(12)) fileRows.Children.Add(FileRow(f[0], f[1], "Use this", () => UseRay(f[1])));
            if (found.Count == 0) fileRows.Children.Add(FileRow("No copy was found on this PC", "Games with Ray Reconstruction come with it. NVIDIA also offers it: Code, Download ZIP, then pick that zip here", "Open NVIDIA's page", () => Open("https://github.com/NVIDIA/DLSS")));
        }

        async void UseRay(string file)
        {
            if (!await Work(file == "auto" ? "Choosing the file" : "Switching the file", s => { s.Ui.Step(20, "One moment"); BeamRt.SetRr(s, file); s.Ui.Step(100, "Done"); })) return;
            await Recheck();
            ShowFiles();
        }
        void AutoRay(object o, RoutedEventArgs e) => UseRay("auto");

        void PickRay(object o, RoutedEventArgs e)
        {
            if (game == null) { PickFolder(null, null); return; }
            var d = new Microsoft.Win32.OpenFileDialog { Title = "Pick nvngx_dlssd.dll, or a zip with it inside", Filter = "Ray Reconstruction|nvngx_dlssd*.dll;*.zip|All files|*.*", InitialDirectory = Dlss5.Downloads };
            if (d.ShowDialog(this) == true) UseRay(d.FileName);
        }

        async void UseGame(string bin)
        {
            var back = page == files;
            game = new Game(bin, userFolder);
            Game.Chosen = bin;
            found = null;
            await Recheck();
            if (back) ShowFiles();
        }

        // ---------------------------------------------------------------- BeamMP

        string MpLauncher => Program.Testing ? (sample ? @"C:\Users\You\AppData\Roaming\BeamMP-Launcher\BeamMP-Launcher.exe" : null) : BeamMp.Launcher;

        void ShowMp()
        {
            last = mp;
            Go(mp);
            mpRows.Children.Clear();
            var launcher = MpLauncher; var server = game != null ? BeamMp.Server(game) : null; var current = server != null && BeamMp.Current(game);
            mpGo.IsEnabled = launcher != null;
            mpRows.Children.Add(FileRow(BeamMp.Exe, launcher ?? "Get it from beammp.com, or pick it if it's somewhere else", launcher != null ? "Change" : "Pick file", PickLauncher, launcher != null));
            if (launcher == null) mpRows.Children.Add(FileRow("Get BeamMP", "It's free", "Open beammp.com", () => Open(BeamMp.Site)));
            mpRows.Children.Add(FileRow("Your server, on this PC", server == null ? "Pick BeamMP-Server.exe, and setup copies the two files. It also keeps them up to date" : server + (current ? "" : "\nThe files there are older than yours"), server == null ? "Pick server" : current ? "Change" : "Update", () => { if (server != null && !current) UseServer(null); else PickServer(); }, current));
            var serverExe = Program.Testing ? sample ? "BeamMP-Server.exe" : null : game != null ? BeamMp.ServerExe(game) : null;
            if (serverExe != null)
            {
                var runs = BeamMp.ServerRunning(serverExe);
                mpRows.Children.Add(FileRow(runs ? "Your server is running" : "Start your server", runs ? "Close its window to stop it" : "Then join it from the game's server list", runs ? null : "Start server", () => StartServer(serverExe), runs));
                mpRows.Children.Add(FileRow("What your server hands out", "Everyone who joins gets these files. Add your own mods to it under My mods", "Open folder", () => Open(BeamMp.Server(game))));
            }
            mpRows.Children.Add(FileRow("A server somewhere else", "Saves the two files to a folder. Put them in the server's Resources\\Client folder, then restart it", "Save files", SaveMods));
            var note = Text("Everyone who joins gets the two files from the server. They do nothing without the suite: for ray tracing the other player runs this setup too. Ask first on servers that aren't yours.", 13, (Brush)Resources["Muted"]);
            note.Margin = new Thickness(0, 14, 4, 0);
            mpRows.Children.Add(note);
        }

        void PickLauncher()
        {
            var d = new Microsoft.Win32.OpenFileDialog { Title = "Pick BeamMP-Launcher.exe", Filter = "BeamMP|BeamMP-Launcher*.exe" };
            if (d.ShowDialog(this) != true) return;
            BeamMp.Launcher = d.FileName;
            ShowMp();
        }

        void PickServer()
        {
            var d = new Microsoft.Win32.OpenFileDialog { Title = "Pick BeamMP-Server.exe or ServerConfig.toml in your server's folder", Filter = "BeamMP server|BeamMP-Server*;ServerConfig.toml|All files|*.*" };
            if (d.ShowDialog(this) == true) UseServer(d.FileName);
        }

        async void UseServer(string picked)
        {
            if (await Work("Putting the mods on your server", s => { s.Ui.Step(20, "One moment"); if (picked != null) BeamMp.SetServer(s, picked); else BeamMp.Copy(s.G, BeamMp.Server(s.G)); s.Ui.Step(100, "Done"); })) ShowMp();
        }

        async void SaveMods()
        {
            var to = Path.Combine(Dlss5.Downloads, "For the BeamMP server");
            if (!await Work("Saving the files", s => { BeamMp.Copy(s.G, to); s.Ui.Step(100, "Done"); })) return;
            Open(to);
            ShowMp();
        }

        // What BeamMP switched off in the last session, on again.
        void Before() { try { if (game != null) foreach (var n in BeamMp.SwitchOn(game)) ((IUi)this).Log("Switched " + n + " on again after BeamMP"); } catch (Exception e) { ((IUi)this).Log("The game's list of mods wasn't changed: " + e.Message); } }

        void PlayMp(object o, RoutedEventArgs e)
        {
            var launcher = MpLauncher;
            if (!Flush()) return;
            if (launcher == null) { ShowMp(); return; }
            if (Game.Running || BeamMp.Running) { Ask(Game.Running ? "BeamNG is already open" : "BeamMP is already open", "Close it first. BeamMP has to start the game itself.", "Start BeamMP", () => PlayMp(null, null), "Back"); return; }
            Before();
            try { BeamMp.Start(launcher); if (page == ask) ShowMp(); Started(); }
            catch (Exception x) { Ask("BeamMP didn't start", x.Message, "Try again", () => PlayMp(null, null), "Back"); }
        }

        // ---------------------------------------------------------------- the rest

        void Ask(string title, string text, string yes, Action act, string no) { askTitle.Text = title; askText.Text = text; askYes.Content = yes; askNo.Content = no; onYes = act; onNo = null; Go(ask); }
        void AskYes(object o, RoutedEventArgs e) => onYes?.Invoke();
        void AskNo(object o, RoutedEventArgs e) { if (onNo != null) onNo(); else BackHome(null, null); }
        async void BackHome(object o, RoutedEventArgs e) { walking = false; if (last != home) { Show(last); return; } Go(home); await Recheck(); }

        async void ToggleRay(object o, RoutedEventArgs e)
        {
            var on = RayTracing.Installed(game);
            if (!await Work(on ? "Removing the screen-space fallback" : "Adding the screen-space fallback", s => { if (on) RayTracing.Remove(s); else RayTracing.Install(s); })) return;
            await Recheck();
            if (on) { ShowHome(); return; }
            Meter(1, "Added", "", Green);
            Ask("The screen-space fallback is added", "It isn't real ray tracing: it only knows what is on the screen. It's for PCs where BeamRT can't run, and off until you want it.\n\nIn the game, open ReShade with Shift+F3. Tick vort_MotionEffects first, then NGLighting.", "Start BeamNG", () => Play(null, null), "Back");
        }

        void AskRemove(object o, RoutedEventArgs e) => Ask("Uninstall the Performance Suite?",
            "Files and game settings that setup replaced are put back. DLSS 5 goes too if setup added it. Your other mods stay.\n\nThe suite's own settings are deleted.", "Uninstall", () =>
            {
                // The copy in the user folder can't delete itself while it runs.
                var me = Assembly.GetExecutingAssembly().Location;
                if (!Program.Testing && me.Is(game.InUser(Updater.Copy)))
                    try
                    {
                        var away = Path.Combine(Path.GetTempPath(), "BeamNG-Mods-Hub-Uninstall.exe");
                        File.Copy(me, away, true);
                        Process.Start(new ProcessStartInfo(away, "/removing /game \"" + game.Bin64 + "\" /user \"" + game.User + "\"") { UseShellExecute = false });
                        Close();
                        return;
                    }
                    catch (Exception x) { ((IUi)this).Log("Uninstalling from here: " + x.Message); }
                Uninstall();
            }, "Keep it");

        async void Uninstall()
            {
                last = home;
                if (!await Work("Uninstalling", s => { Updater.Wait(s.G); s.Uninstall(); })) return;
                await Recheck();
                ShowHome();
                homeTitle.Text = "Uninstalled";
                homeText.Text = "Your game is as it was. You can delete this program, or install again.";
            }

        bool updated;
        // The automatic tests run on a PC without a card.
        static bool Passed(Check c) => c.State != State.Fail || (Program.Testing && c.Name == "Graphics card");

        // A newer release goes in by itself when the hub opens, unless that is switched off, the game runs, or Windows would have to be asked.
        // True when the new hub takes over. Otherwise the notice with the button is there.
        async Task<bool> UpdateAtStart()
        {
            var v = newer; var g = game;
            bool Free() => !played && !Game.Running && !Updater.Busy;
            if (v == null || g == null || !Installed || running != null || quiet != null || (page != start && page != home) || !Free() || !Updater.Wanted(g) || !g.Writable() || !Flush()) return false;
            running = new CancellationTokenSource();
            var token = running.Token;
            busyTitle.Text = "Updating to version " + v; busyText.Text = "The hub opens again by itself."; doneList.Children.Clear(); cancel.IsEnabled = true;
            Go(busy);
            Meter(0.3, "", "", Green);
            var done = false;
            try
            {
                var get = Task.Run(() => SelfUpdate.Download(v));
                await Task.WhenAny(get, Task.Delay(Timeout.Infinite, token));   // Cancel doesn't wait for a slow connection
                if (!token.IsCancellationRequested)
                {
                    var bytes = await get;
                    cancel.IsEnabled = false;
                    if (Free()) { await Task.Run(() => SelfUpdate.Start(v, bytes, "/game \"" + g.Bin64 + "\" /user \"" + g.User + "\" /auto" + (Program.Testing ? " /test" : ""))); done = true; }
                }
            }
            catch (Exception e) { ((IUi)this).Log("Version " + v + " wasn't installed: " + (e.InnerException ?? e).Message); }
            running = null;
            if (done || closing) { Close(); return true; }
            Show(last);
            return false;
        }

        async void UpdateSelf()
        {
            busyTitle.Text = "Getting version " + newer; busyText.Text = "Setup starts again by itself."; doneList.Children.Clear(); cancel.IsEnabled = false;
            Go(busy);
            Meter(0.5, "", "", Green);
            try
            {
                var args = game != null ? "/game \"" + game.Bin64 + "\" /user \"" + game.User + "\" /go" : "";
                await Task.Run(() => SelfUpdate.Run(newer, args));
                Close();
            }
            catch (Exception e)
            {
                ((IUi)this).Log("Failed: " + e);
                Ask("The new version didn't download", (e.InnerException ?? e).Message, "Open the download page", () => Open("https://github.com/kylemcgilvrey-star/beamng-perfsuite/releases/latest"), "Back");
            }
        }

        void PickFolder(object o, RoutedEventArgs e)
        {
            var d = new Microsoft.Win32.OpenFileDialog { Title = "Pick BeamNG.drive.exe in the game's folder", Filter = "BeamNG.drive|BeamNG.drive*.exe", InitialDirectory = game != null ? Path.GetDirectoryName(game.Bin64) : "" };
            if (d.ShowDialog(this) != true) return;
            var bin = Game.Normalize(d.FileName);
            if (bin == null) { Ask("That isn't BeamNG.drive's folder", "Pick BeamNG.drive.exe in the folder Steam installed the game to. In Steam: right-click BeamNG.drive, Manage, Browse local files.", "Pick again", () => { Go(home); PickFolder(null, null); }, "Back"); return; }
            UseGame(bin);
        }

        // The user folder goes along, because an administrator can be another account.
        void Elevate()
        {
            try
            {
                Process.Start(new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, "/game \"" + game.Bin64 + "\" /user \"" + game.User + "\"") { UseShellExecute = true, Verb = "runas" });
                Close();
            }
            catch (Win32Exception) { }  // the user said no
        }

        static void Open(string url) { try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch (Exception) { } }
        void Play(object o, RoutedEventArgs e) { if (!Flush()) return; Before(); Open("steam://rungameid/284160"); Started(); }
        void CancelWork(object o, RoutedEventArgs e) { running?.Cancel(); cancel.IsEnabled = false; busyText.Text = "Stopping"; }
        void MinimizeWindow(object o, RoutedEventArgs e) => WindowState = WindowState.Minimized;
        void CloseWindow(object o, RoutedEventArgs e) => Close();

        bool closing;
        protected override void OnClosing(CancelEventArgs e)
        {
            if (running == null) Flush();
            if (running != null) { closing = true; running.Cancel(); e.Cancel = true; busyText.Text = "Stopping"; }
            else if (quiet != null) { closing = true; quiet.Cancel(); e.Cancel = true; Hide(); }   // it closes when the file it is at is in place
            base.OnClosing(e);
        }

        // ---------------------------------------------------------------- pictures of every page with made-up content, for the tests and the README

        public void Pictures(string to)
        {
            Directory.CreateDirectory(to);
            Left = -4000; Top = 0; WindowStartupLocation = WindowStartupLocation.Manual; ShowInTaskbar = false; ShowActivated = false;
            Show();
            void Shot(string name)
            {
                gauge.Go(gauge.Target, 0);
                UpdateLayout();
                Dispatcher.Invoke(() => { }, DispatcherPriority.ApplicationIdle);
                var root = (FrameworkElement)Content;
                var b = new RenderTargetBitmap((int)(root.ActualWidth * 1.5), (int)(root.ActualHeight * 1.5), 144, 144, PixelFormats.Pbgra32);
                var v = new DrawingVisual();
                using (var d = v.RenderOpen()) { var r = new Rect(0, 0, root.ActualWidth, root.ActualHeight); d.DrawRectangle(Background, null, r); d.DrawRectangle(new VisualBrush(root), null, r); }
                b.Render(v);
                var png = new PngBitmapEncoder();
                png.Frames.Add(BitmapFrame.Create(b));
                using (var f = File.Create(Path.Combine(to, name + ".png"))) png.Save(f);
            }
            void Set(double v, string t, string n, Color c) { Meter(v, t, n, c, 0); }
            Part P(string id, string name, Need need, string have, string want, string note) => new Part { Id = id, Name = name, Need = need, Have = have, Want = want, Note = note };
            var card = new Check("Graphics card", State.Ok, "GeForce RTX 5070, driver 621.47");
            var v2 = Util.AppVersion.ToString();
            folder.Text = @"C:\Steam\steamapps\common\BeamNG.drive";
            List<Part> Set5(Need suite, string have, Need rs, string rsHave, Need d5, Need lw) => new List<Part>
            {
                P("suite", "F3 menu, Reflex and Frame Warp", suite, have, v2, have == null ? "The Performance Suite itself" : suite == Need.Ready ? "The Performance Suite itself" : "A newer version is ready to install"),
                P("reshade", "ReShade", rs, rsHave, Installer.ReShadeVersion, rs == Need.Update ? "An older version is there" : "Loads the add-ons into the game"),
                P("dlss5", "DLSS 5 and frame generation", d5, "1.0", null, d5 == Need.Ready ? "Zip's mod" : "Zip's mod. You download it from Nexus Mods, setup does the rest"),
                P("latewarp", "NVIDIA's Frame Warp file", lw, "310.7.0", null, lw == Need.Ready ? "Makes the camera answer sooner" : "About 1 MB, from Steam"),
                P("beamrt", "BeamRT ray tracing", suite, have == null ? null : suite == Need.Ready ? BeamRt.Packed() : "0.2.0", BeamRt.Packed(), "Ray traced reflections, light and shadows"),
                P("runtime", "Microsoft C++ runtime", Need.Ready, "14.44", "14.44", "DLSS 5 needs it"),
            };

            checks = new List<Check> { card };
            parts = Set5(Need.Missing, null, Need.Missing, null, Need.Missing, Need.Missing); ShowHome(); Shot("1-install"); sample = true;
            parts = Set5(Need.Update, "1.0.0", Need.Update, "6.5.1", Need.Ready, Need.Ready); ShowHome(); Shot("2-update");
            parts = Set5(Need.Ready, v2, Need.Ready, "6.9.1", Need.Ready, Need.Ready); newer = new Version(9, 9, 9); ShowHome(); newer = null; Shot("3-new-version");
            checks = new List<Check> { new Check("Game open", State.Fail, "BeamNG is running. Close it, then check again"), new Check("Other mods", State.Warn, "dinput8.dll would clash. Setup moves it to a backup") }; ShowHome(); Shot("4-blocked");
            checks = new List<Check> { card };
            found = new List<string[]> { new[] { "310.6.0.0", @"D:\SteamLibrary\steamapps\common\Another Game\bin\nvngx_dlssd.dll" }, new[] { "310.2.1.0", @"C:\Users\You\Downloads\nvngx_dlssd.dll" } };
            Go(files); FileRows(); Shot("11-files");
            ShowMp(); Shot("12-beammp");
            Go(busy); busyTitle.Text = "Installing"; Set(0.62, "62%", "", Green); busyText.Text = "Installing the add-ons and the F3 menu";
            foreach (var t in new[] { "Backed up your ReShade.ini", "Installed ReShade 6.9.1 with add-on support, from reshade.me", "Installed the add-ons and the F3 menu, version " + v2 }) ((IUi)this).Log(t);
            Shot("5-working");
            dlssText.Text = "Both come with a mod by Zip. Its license doesn't let us include it, so you download it once and setup does the rest."; dlssFile.Text = "Download \u201CZipNativDLSS Rtx5000\u201D, the one for your card"; dlssWatch.Text = @"Watching C:\Users\You\Downloads";
            foreach (var p in Pages) p.Visibility = p == dlss ? Visibility.Visible : Visibility.Collapsed;
            page = dlss; Set(0.6, "DLSS 5", "Waiting for the download", Green); Shot("6-dlss5");
            ShowSteam(null); var q = new bool[29, 29]; var random = new Random(3);
            for (int y = 0; y < 29; y++) for (int x = 0; x < 29; x++) { bool F(int a, int b) => a >= 0 && b >= 0 && a < 7 && b < 7 && (a == 0 || a == 6 || b == 0 || b == 6 || (a > 1 && a < 5 && b > 1 && b < 5)); q[y, x] = (y < 8 && x < 8) || (y < 8 && x > 20) || (y > 20 && x < 8) ? F(y, x) || F(y, x - 22) || F(y - 22, x) : random.Next(2) == 0; }
            ShowQr(q); Set(0.8, "Frame Warp", "One file from Steam", Green); steamText.Text = "Waiting for you to scan the code"; steamText.Foreground = (Brush)Resources["Muted"]; Shot("7-steam"); ShowQr(null);
            ShowDone(P("dlss5", "", Need.Ready, null, null, ""), P("latewarp", "", Need.Missing, null, null, "")); Set(0.8, "Ready", "", Green); Shot("8-ready");
            AskRemove(null, null); Shot("9-uninstall");
            ShowLog(true); Shot("10-details");
            ShowLog(false); HubPictures(Shot);
            Close();
        }
    }
}
