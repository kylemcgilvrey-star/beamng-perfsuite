using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace PerfSuite.Setup
{
    // The karts, on the page with the maker's mods.
    public partial class MainWindow
    {
        // Work in the background: it may write to the log, but not move the counter of the page the user is on.
        class Quiet : IUi
        {
            readonly IUi to;
            public Quiet(IUi to) { this.to = to; }
            public void Step(int percent, string text) { }
            public void Log(string text) => to.Log(text);
            public void ShowQr(bool[,] qr) { }
        }
        class KartNow { public Kart Kart; public Mod Mine; public bool Notes; public string Mark => "kart:" + Kart.Id + "@" + Kart.Version; }
        List<KartNow> karts = new List<KartNow>();

        async Task LookForKarts()
        {
            var g = game;
            if (g == null || Program.Testing) return;
            try { karts = await Task.Run(() => Karts.Online().Select(k => new KartNow { Kart = k, Mine = Karts.Mine(g, k), Notes = karts.Any(o => o.Notes && o.Kart.Id == k.Id) }).ToList()); }
            catch (Exception) { }   // no connection: what was there stays
        }

        // The installed ones again, without asking GitHub.
        async void KartsAgain()
        {
            var g = game; var now = karts;
            if (g == null || Program.Testing || now.Count == 0) return;
            try { await Task.Run(() => { foreach (var k in now) k.Mine = Karts.Mine(g, k.Kart); }); } catch (Exception) { return; }
            MadeChanged();
        }

        // While the hub is open and the game isn't. While the game runs, the updater does the same after it closes.
        async Task UpdateKarts()
        {
            var g = game;
            var todo = karts.Where(k => Karts.Older(k.Mine, k.Kart) && !failedUpdates.Contains(k.Mark)).ToList();
            if (g == null || !Installed || todo.Count == 0 || !Updater.Wanted(g) || !Maker.Auto(g) || Game.Running) return;
            foreach (var k in todo) failedUpdates.Add(k.Mark);   // once: a download that keeps failing isn't tried every few minutes
            var got = await Task.Run(() => Karts.Fetch(g, new Quiet(this)));
            while (running != null) await Task.Delay(1000);   // the user is doing something else here
            var done = new List<Kart>();
            if (got.Count == 0 || !await Job(null, c => done = Karts.Put(g, got, new Quiet(this)), false)) return;
            if (done.Count > 0) madeSaid = "Updated by itself: " + string.Join(", ", done.Select(k => k.Name + " " + k.Version));
            KartsAgain();
            if (page == mods) await ShowMods();
        }

        FrameworkElement KartCard(KartNow n)
        {
            var k = n.Kart; var older = Karts.Older(n.Mine, k); var open = Game.Running && !Program.Testing;
            var state = "Version " + k.Version + ", " + Ago(k.Date) + (n.Mine == null ? "" : n.Mine.Folder ? ". You have it unpacked, so it isn't updated" : n.Mine.Version.Length == 0 ? ". You have one without a number"
                : older ? ". You have " + n.Mine.Version : ". Installed") + (k.File.Downloads > 0 ? "  \u00B7  " + k.File.Downloads.ToString("N0") + (k.File.Downloads == 1 ? " download" : " downloads") : "");
            var act = new List<UIElement>();
            if (k.Notes.Length > 0) act.Add(Word(n.Notes ? "Hide notes" : "What's new", () => { n.Notes = !n.Notes; MakerRows(); }));
            if (Installed && (n.Mine == null || older || (n.Mine.Version.Length == 0 && !n.Mine.Folder)))
            {
                var b = Small(n.Mine == null ? "Install" : "Update", () => GetKart(k), k.File.Name + ", " + Size(k.File.Size));
                b.IsEnabled = !open;
                act.Add(b);
            }
            pictures.TryGetValue(Picture(k), out var image);
            return MakerCard(k.Name, k.About, state, image, older ? "Update" : fresher.Contains(n.Mark) ? "New" : null, act, n.Notes ? new List<Release> { new Release { Title = "Version " + k.Version, Date = k.Date, Notes = k.Notes } } : null);
        }

        // Another car in the same mod: its own card, and the same button.
        FrameworkElement CarCard(KartNow n, Car c)
        {
            var k = n.Kart;
            var act = new List<UIElement>();
            if (Installed && n.Mine == null)
            {
                var b = Small("Install", () => GetKart(k), "Comes with " + k.Name + ", " + k.File.Name + ", " + Size(k.File.Size));
                b.IsEnabled = !Game.Running || Program.Testing;
                act.Add(b);
            }
            pictures.TryGetValue(Picture(k, c.Id), out var image);
            return MakerCard(c.Name, c.About, "In the same mod as " + k.Name + (n.Mine != null ? ". Installed" : ""), image, null, act, null);
        }

        async void GetKart(Kart k)
        {
            if (quiet != null || !await Job("Installing " + k.Name, c => Karts.Install(game, k, this, c))) return;
            madeSaid = k.Name + " " + k.Version + " is installed.";
            Show(maker);
        }
    }
}
