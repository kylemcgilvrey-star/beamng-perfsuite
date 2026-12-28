using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace PerfSuite.Setup
{
    // The page with the mods of the hub's maker. While the hub is open it asks every minute, so a release is there soon after it's out.
    public partial class MainWindow
    {
        readonly DispatcherTimer live = new DispatcherTimer { Interval = TimeSpan.FromSeconds(60) };
        List<MakerMod> made;
        readonly HashSet<string> notesOpen = new HashSet<string>(), failedUpdates = new HashSet<string>();
        HashSet<string> fresher = new HashSet<string>();   // releases this user hasn't seen on the page yet
        readonly ConcurrentDictionary<string, BitmapSource> pictures = new ConcurrentDictionary<string, BitmapSource>();
        bool asking, madeKnown;
        string madeProblem, madeSaid;
        DateTime madeAt, madeNext;
        CancellationTokenSource quiet;   // updating mods in the background

        async void Live(bool everything = false)
        {
            if (asking || Program.Testing) return;
            asking = true;
            var g = game;
            try
            {
                if (made == null) { made = await Task.Run(() => Maker.Cached(g)); MadeChanged(); }
                everything |= DateTime.UtcNow >= madeNext;
                try
                {
                    var had = made;
                    var now = await Task.Run(() => everything ? Maker.All(g) : Maker.Changed(g, had));
                    if (g == game) made = now;
                    if (everything) { await LookForKarts(); await LookForApps(); }
                    if (everything)
                    {
                        madeProblem = null;
                        // GitHub allows 60 of these questions an hour. This makes about 40, however many mods there are.
                        madeNext = DateTime.UtcNow.AddMinutes((made.Count + 3) * 1.5);
                    }
                    madeAt = DateTime.Now;
                }
                catch (Exception e) { madeProblem = (e as AggregateException)?.InnerException?.Message ?? e.Message; madeNext = DateTime.UtcNow.AddMinutes(5); }
                if (newer == null)
                {
                    var tag = await Task.Run(() => Releases.Latest(Releases.Own));
                    if (Version.TryParse((tag ?? "").TrimStart('v'), out var v) && v > Util.AppVersion) { newer = v; if (page == start) ShowStart(); }
                }
                MadeChanged();
                Pictures();
                await UpdateQuietly(g);
                await UpdateKarts();
            }
            catch (Exception e) { ((IUi)this).Log("Looking for new releases: " + e.Message); }
            finally { asking = false; }
        }

        async void Pictures()
        {
            foreach (var a in (made ?? new List<MakerMod>()).Select(Picture).Where(a => a != null).Concat(karts.SelectMany(k => new[] { Picture(k.Kart) }.Concat(k.Kart.Cars.Select(c => Picture(k.Kart, c.Id)))).Select(u => new Asset { Url = u })).Concat(apps.Select(a => a.App.Picture).Where(a => a != null)).Where(a => !pictures.ContainsKey(a.Url)).ToList())
            {
                pictures[a.Url] = null;
                try
                {
                    var image = await Task.Run(async () =>
                    {
                        var i = new BitmapImage();
                        i.BeginInit(); i.CacheOption = BitmapCacheOption.OnLoad; i.DecodePixelWidth = 400; i.StreamSource = new MemoryStream(await Installer.Http.GetByteArrayAsync(a.Url)); i.EndInit(); i.Freeze();
                        return i;
                    });
                    pictures[a.Url] = image;
                    if (page == maker) MakerRows(); else if (page == lab) LabRows();
                }
                catch (Exception) { }   // the card has a letter then
            }
        }
        // A picture attached to the release.
        static Asset Picture(MakerMod m) => m.New?.Files.FirstOrDefault(a => a.Size < 8 << 20 && a.Url.StartsWith("https://github.com/") && new[] { ".png", ".jpg", ".jpeg" }.Contains(Path.GetExtension(a.Name).ToLowerInvariant()));

        static string Picture(Kart k, string car = null) => "https://raw.githubusercontent.com/" + Releases.Own + "/main/karts/" + k.Id + "/vehicles/" + (car ?? k.Id) + "/default.jpg";

        // Installed ones only, only while the game is closed, and never while the user is doing something else here.
        async Task UpdateQuietly(Game g)
        {
            if (g == null || !Installed || running != null || Game.Running || made == null || !made.Any(m => m.Outdated && !failedUpdates.Contains(m.Mark)) || !Maker.Auto(g)) return;
            quiet = new CancellationTokenSource();
            var token = quiet.Token; var mine = made;
            if (page == maker) MakerText();
            var done = new List<string>();
            try { done = await Task.Run(() => Maker.Update(g, mine, new Quiet(this), token, failedUpdates)); }
            finally { quiet = null; }
            if (closing) { Close(); return; }
            if (done.Count > 0) madeSaid = "Updated by itself: " + string.Join(", ", done);
            MadeChanged();
            if (page == mods && running == null) await ShowMods();
        }
        void MadeChanged()
        {
            var all = (made ?? new List<MakerMod>()).Where(m => m.New != null || m.Link != null).Select(m => m.Mark).Concat(karts.Select(k => k.Mark).Concat(apps.Select(a => a.Mark))).ToList();
            if (game != null && Installed && !Program.Testing && all.Count > 0)
            {
                var n = new HubNotes(game);
                // The first time everything would be new, which says nothing.
                if (!madeKnown && Json.Get(n.All, "makerSeen") == null) Seen(all);
                else fresher = new HashSet<string>(all.Except(n.Names("makerSeen")));
                madeKnown = true;
            }
            var count = (made ?? new List<MakerMod>()).Count(m => m.Outdated || fresher.Contains(m.Mark)) + karts.Count(k => Karts.Older(k.Mine, k.Kart) || fresher.Contains(k.Mark)) + apps.Count(a => a.Older || fresher.Contains(a.Mark));
            navMakerNew.Text = count.ToString();
            navMakerDot.Visibility = count > 0 ? Visibility.Visible : Visibility.Collapsed;
            // Drawn again only when there is something new to see: it would take the keyboard's place on the page away.
            var now = string.Join("|", (made ?? new List<MakerMod>()).Select(m => m.Mark + m.Have + m.Outdated + m.Name + m.About + m.Problem + fresher.Contains(m.Mark)).Concat(karts.Select(k => k.Mark + k.Mine?.Version + k.Mine?.Folder + k.Kart.Cars.Count + fresher.Contains(k.Mark))).Concat(apps.Select(a => a.Mark + a.Here?.Version + fresher.Contains(a.Mark)))) + newer + madeProblem + madeSaid + Game.Running;
            if (now == madeDrawn) { if (page == maker) MakerText(); return; }
            madeDrawn = now;
            if (page == maker) MakerRows(); else if (page == start && running == null) ShowStart();
        }
        string madeDrawn;

        void MakerText() => makerText.Text = quiet != null ? "Updating the mods you have." : madeSaid ?? (madeProblem != null ? "GitHub can't be reached: " + madeProblem.TrimEnd('.') + ". This is what was there the last time."
            : "New releases and updates show up here by themselves." + (madeAt == default ? "" : " Last look: " + madeAt.ToString("t") + "."));

        void Seen(IEnumerable<string> marks) { try { var n = new HubNotes(game); n.All["makerSeen"] = marks.ToArray(); n.Save(); } catch (Exception) { } }

        void ShowMaker()
        {
            last = maker;
            Go(maker);
            MakerRows();
            MadeAgain();
            KartsAgain();
            if (game != null && Installed && !Program.Testing && (made?.Count > 0 || karts.Count > 0 || apps.Count > 0)) Seen((made ?? new List<MakerMod>()).Select(m => m.Mark).Concat(karts.Select(k => k.Mark).Concat(apps.Select(a => a.Mark))));   // the marks stay on the page until the next look
            if (made == null || (DateTime.Now - madeAt).TotalSeconds > 20) Live();
        }

        // What is installed may have changed since the last look. It reads files, so the window doesn't wait for it.
        async void MadeAgain()
        {
            var g = game; var now = made;
            if (g == null || now == null || now.Count == 0) return;
            string Mark() => string.Join("|", now.Select(m => m.Have + m.Outdated));
            var was = Mark();
            await Task.Run(() => { foreach (var m in now) Maker.Look(m, g); });
            if (was != Mark() && page == maker) MakerRows();
        }

        // Every line under the start page's title about these mods.
        IEnumerable<string> MakerNews() => (made ?? new List<MakerMod>()).Where(m => fresher.Contains(m.Mark) && m.Have == null).Select(m => m.Name + (m.New != null ? " " + m.New.Tag : "") + " is out.").Concat(karts.Where(k => fresher.Contains(k.Mark) && k.Mine == null).Select(k => k.Kart.Name + " " + k.Kart.Version + " is out.").Concat(apps.Where(a => fresher.Contains(a.Mark) && a.Here == null).Select(a => a.App.Name + " " + a.App.Version + " is out."))).Take(2);

        void MakerRows()
        {
            makerRows.Children.Clear();
            makerTitle.Text = "Made by " + Maker.Name;
            var open = Game.Running && !Program.Testing;
            var all = made ?? new List<MakerMod>();
            MakerText();
            makerAuto.IsChecked = game == null || Maker.Auto(game);
            makerAuto.IsEnabled = game != null && Installed;
            var todo = MadeTodo();
            makerAll.Visibility = todo.Count > 0 ? Visibility.Visible : Visibility.Collapsed;
            makerAll.Content = "Update all (" + todo.Count + ")";
            makerAll.IsEnabled = !open;
            if (open) makerRows.Children.Add(Notice(Amber, "BeamNG is running. Close it to install mods here.", null, null));

            var suite = new List<UIElement> { Word("On GitHub", () => Open("https://github.com/" + Releases.Own)) };
            if (newer != null) suite.Add(Small("Update", () => UpdateSelf()));
            makerRows.Children.Add(MakerCard("BeamNG Performance Suite", "Ray tracing, DLSS, Frame Warp, the F3 menu and this hub", newer != null ? "Version " + newer + " is out. You have " + Util.AppVersion : "Version " + Util.AppVersion + ". Installed", null, newer != null ? "Update" : null, suite, null));

            foreach (var a in apps) makerRows.Children.Add(AppCard(a));
            foreach (var k in karts) { makerRows.Children.Add(KartCard(k)); foreach (var c in k.Kart.Cars) makerRows.Children.Add(CarCard(k, c)); }
            foreach (var m in all)
            {
                var r = m.New;
                var act = new List<UIElement>();
                if (m.Link != null) act.Add(Small("Open", () => Open(m.Link)));
                else act.Add(Word("On GitHub", () => Open("https://github.com/" + m.Repo)));
                if (r != null && r.Notes.Trim().Length > 0) act.Add(Word(notesOpen.Contains(m.Repo) ? "Hide notes" : "What's new", () => { if (!notesOpen.Remove(m.Repo)) notesOpen.Add(m.Repo); MakerRows(); }));
                var zips = r?.Files.Where(a => a.Name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)).ToList() ?? new List<Asset>();
                if (Installed && zips.Count > 0 && (m.Have == null || m.Outdated))
                {
                    var one = game != null ? Releases.Zip(game, m.Repo, r) : zips.FirstOrDefault();
                    foreach (var a in m.Outdated && one != null ? new List<Asset> { one } : zips.Take(3).ToList())
                    {
                        var b = Small(m.Outdated && one != null ? "Update" : zips.Count > 1 ? a.Name : "Install", () => GetMade(m, r, a), a.Name + ", " + Size(a.Size));
                        b.IsEnabled = !open;
                        act.Add(b);
                    }
                }
                var downloads = m.All.Sum(x => x.Files.Sum(a => a.Downloads));
                var state = m.Link != null ? "" : r == null ? m.Problem ?? "Coming soon" : r.Tag + (r.Early ? ", a test version" : "") + ", " + Ago(r.Date) + (m.Have == null ? "" : m.Outdated ? m.Have == r.Tag ? ". Its file was replaced" : ". You have " + m.Have : ". Installed")
                    + (downloads > 0 ? "  \u00B7  " + downloads.ToString("N0") + (downloads == 1 ? " download" : " downloads") : "") + (zips.Count == 0 ? "  \u00B7  no zip to install" : "");
                BitmapSource image = null;
                if (Picture(m) is Asset p) pictures.TryGetValue(p.Url, out image);
                makerRows.Children.Add(MakerCard(m.Name, m.About, state, image, m.Outdated ? "Update" : fresher.Contains(m.Mark) ? "New" : null, act, m.Repo != null && notesOpen.Contains(m.Repo) ? m.All.Where(x => !x.Early || x == r).Take(5).ToList() : null));
            }
            if (all.Count + karts.Count + apps.Count == 0) makerRows.Children.Add(Text(made == null || (madeAt == default && madeProblem == null && !Program.Testing) ? "Looking for mods" : "More mods show up here as soon as they are out.", 13.5, (Brush)Resources["Muted"]));
        }

        static string Ago(DateTime d)
        {
            var days = (DateTime.Now.Date - d.Date).Days;
            return days <= 0 ? "today" : days == 1 ? "yesterday" : days < 14 ? days + " days ago" : d.ToString("d MMMM yyyy");
        }

        FrameworkElement MakerCard(string title, string about, string state, BitmapSource image, string badge, List<UIElement> act, List<Release> notes)
        {
            var box = new Border { Width = 132, Height = 82, CornerRadius = new CornerRadius(7), Margin = new Thickness(0, 0, 18, 0), VerticalAlignment = VerticalAlignment.Center, Background = image != null ? new ImageBrush(image) { Stretch = Stretch.UniformToFill } : (Brush)new SolidColorBrush(Color.FromRgb(0x24, 0x2A, 0x33)) };
            if (image == null) box.Child = new TextBlock { Text = title.Substring(0, 1).ToUpperInvariant(), FontFamily = (FontFamily)Resources["Display"], FontSize = 34, Foreground = (Brush)Resources["Muted"], HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center };
            var head = new StackPanel { Orientation = Orientation.Horizontal };
            head.Children.Add(new TextBlock { Text = title, FontFamily = (FontFamily)Resources["Display"], FontSize = 18, Foreground = Paint(White), TextTrimming = TextTrimming.CharacterEllipsis, MaxWidth = 380 });
            if (badge != null) head.Children.Add(new Border { Background = Paint(Green), CornerRadius = new CornerRadius(4), Padding = new Thickness(7, 1, 7, 2), Margin = new Thickness(10, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center, Child = Text(badge, 11.5, Paint(Color.FromRgb(0x0B, 0x0D, 0x10)), FontWeights.SemiBold) });
            var t = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
            t.Children.Add(head);
            if (!string.IsNullOrEmpty(about)) t.Children.Add(Text(about.Length > 160 ? about.Substring(0, 157) + "..." : about, 13, Paint(Color.FromRgb(0xD5, 0xDA, 0xE2))));
            if (state.Length > 0) { var s = Text(state, 12.5, (Brush)Resources["Muted"]); s.Margin = new Thickness(0, 3, 0, 0); t.Children.Add(s); }
            var d = new DockPanel();
            d.Children.Add(box);
            var side = Side(act.ToArray()); DockPanel.SetDock(side, Dock.Right); d.Children.Add(side);
            d.Children.Add(t);
            var whole = new StackPanel();
            whole.Children.Add(d);
            foreach (var one in notes ?? new List<Release>())
            {
                var n = Text(one.Title + ", " + one.Date.ToString("d MMMM yyyy") + "\n\n" + Plain(one.Notes), 13, Paint(Color.FromRgb(0xD5, 0xDA, 0xE2)));
                n.LineHeight = 20;
                whole.Children.Add(new Border { Child = n, BorderBrush = (Brush)Resources["Line"], BorderThickness = new Thickness(0, 1, 0, 0), Padding = new Thickness(0, 12, 0, 0), Margin = new Thickness(0, 14, 0, 0) });
            }
            return new Border { Child = whole, Background = (Brush)Resources["Raised"], CornerRadius = new CornerRadius(10), Padding = new Thickness(16, 14, 18, 14), Margin = new Thickness(0, 0, 8, 12) };
        }

        async void GetMade(MakerMod m, Release r, Asset a)
        {
            if (quiet != null) return;
            failedUpdates.Remove(m.Mark);
            if (!await Job("Installing " + m.Name, c => Releases.Install(game, m.Repo, r, a, this, c))) return;
            madeSaid = m.Name + " " + r.Tag + " is installed.";
            Maker.Look(m, game);
            Show(maker);
        }

        // Several at once: what works is installed, and the rest is named.
        (string, Action<CancellationToken>) Todo(string repo, string name, Release r)
        {
            var a = r == null ? null : Releases.Zip(game, repo, r);
            return (name, a == null ? (Action<CancellationToken>)null : c => Releases.Install(game, repo, r, a, this, c));
        }
        List<(string, Action<CancellationToken>)> MadeTodo() => game == null ? new List<(string, Action<CancellationToken>)>() : (made ?? new List<MakerMod>()).Where(m => m.Outdated).Select(m => Todo(m.Repo, m.Name, m.New)).Where(x => x.Item2 != null)
            .Concat(karts.Where(k => Karts.Older(k.Mine, k.Kart)).Select(k => (k.Kart.Name, (Action<CancellationToken>)(c => Karts.Install(game, k.Kart, this, c))))).ToList();

        async Task GetAll(List<(string name, Action<CancellationToken> put)> all, Grid back)
        {
            if (quiet != null || all.Count == 0) return;
            var bad = new List<string>();
            if (!await Job(all.Count == 1 ? "Updating " + all[0].name : "Updating " + all.Count + " mods", c =>
            {
                foreach (var x in all)
                {
                    c.ThrowIfCancellationRequested();
                    try { x.put(c); }
                    catch (OperationCanceledException) { throw; }
                    catch (Exception e) { bad.Add(x.name + ": " + ((e as AggregateException)?.InnerException ?? e).Message); }
                }
            })) return;
            foreach (var m in made ?? new List<MakerMod>()) Maker.Look(m, game);
            foreach (var p in projects ?? new List<Found>()) p.Have = Releases.Installed(game, p.P.Repo);
            MadeChanged();
            if (bad.Count > 0) { Ask((all.Count - bad.Count) + " updated, " + bad.Count + " not", string.Join("\n\n", bad.Take(6)), "Back", () => Show(back), "Go to setup"); onNo = () => Show(home); }
            else Show(back);
        }

        async void UpdateMade(object o, RoutedEventArgs e) => await GetAll(MadeTodo(), maker);
        void SwitchMaker(object o, RoutedEventArgs e) { if (game == null) return; try { Maker.SetAuto(game, makerAuto.IsChecked == true); } catch (Exception x) { ((IUi)this).Log("Failed: " + x.Message); } if (makerAuto.IsChecked == true) Live(); }
    }
}
