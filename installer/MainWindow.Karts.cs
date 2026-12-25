using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;

namespace PerfSuite.Setup
{
    // The karts at the top of New mods.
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
        class KartNow { public Kart Kart; public Mod Mine; public bool Notes; }
        List<KartNow> karts = new List<KartNow>();

        async Task LookForKarts()
        {
            var g = game;
            if (g == null || Program.Testing) return;
            try { karts = await Task.Run(() => Karts.Online().Select(k => new KartNow { Kart = k, Mine = Karts.Mine(g, k) }).ToList()); }
            catch (Exception) { }   // no connection: what was there stays
        }

        // When the hub opens. While the game runs, the updater does the same after it closes.
        async void UpdateKarts()
        {
            await LookForKarts();
            var g = game;
            if (!karts.Any(k => Karts.Older(k.Mine, k.Kart)) || !Updater.Wanted(g) || Game.Running) return;
            var got = await Task.Run(() => Karts.Fetch(g, new Quiet(this)));
            while (running != null) await Task.Delay(1000);   // the user is doing something else here
            if (got.Count == 0 || !await Job(null, c => Karts.Put(g, got, new Quiet(this)), false)) return;
            await LookForKarts();
            if (page == fresh) FreshRows(); else if (page == mods) await ShowMods();
        }

        void KartRows()
        {
            if (karts.Count == 0) return;
            freshRows.Children.Add(Head("Karts"));
            foreach (var k in karts) freshRows.Children.Add(KartRow(k));
        }

        FrameworkElement KartRow(KartNow n)
        {
            var k = n.Kart; var older = Karts.Older(n.Mine, k); var open = Game.Running && !Program.Testing;
            var state = "Version " + k.Version + ", " + k.Date.ToString("d MMMM yyyy") + (n.Mine == null ? "" : n.Mine.Folder ? ". You have it unpacked, so it isn't updated" : n.Mine.Version.Length == 0 ? ". You have one without a number"
                : older ? ". You have " + n.Mine.Version + (open ? ". Updates after you close the game" : "") : ". Installed, updates by itself");
            var act = new List<UIElement>();
            if (k.Notes.Length > 0) act.Add(Word(n.Notes ? "Hide notes" : "What's new", () => { n.Notes = !n.Notes; FreshRows(); }));
            if (Installed && (n.Mine == null || older || (n.Mine.Version.Length == 0 && !n.Mine.Folder)))
            {
                var b = Small(n.Mine == null ? "Install" : "Update", () => GetKart(k), k.File.Name + ", " + Size(k.File.Size));
                b.IsEnabled = !open;
                act.Add(b);
            }
            var line = Line(null, k.Name, state + (k.About.Length > 0 ? "\n" + k.About : ""), Side(act.ToArray()));
            if (!n.Notes) return line;
            var t = Text(Plain(k.Notes), 13, Paint(Color.FromRgb(0xD5, 0xDA, 0xE2)));
            t.LineHeight = 20;
            var all = new StackPanel();
            all.Children.Add(line);
            all.Children.Add(new Border { Child = t, Background = (Brush)Resources["Raised"], CornerRadius = new CornerRadius(6), Padding = new Thickness(16, 12, 16, 12), Margin = new Thickness(0, 8, 8, 0) });
            return all;
        }

        async void GetKart(Kart k)
        {
            if (!await Job("Installing " + k.Name, c => Karts.Install(game, k, this, c))) return;
            await LookForKarts();
            await ShowFresh();
        }
    }
}
