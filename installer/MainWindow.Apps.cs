using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;

namespace PerfSuite.Setup
{
    // The maker's Windows apps, on the page with their mods, and Engine Lab's own page. They have nothing to do with the game's files, so it may run.
    public partial class MainWindow
    {
        class AppNow { public App App; public AppHere Here; public bool Notes; public bool Older => Here != null && Here.Version < App.Version; public string Mark => "app:" + App.Id + "@" + App.Version; }
        List<AppNow> apps = new List<AppNow>();
        string appsProblem;
        DateTime appsAt;

        async Task LookForApps()
        {
            if (Program.Testing) return;
            appsAt = DateTime.UtcNow;
            try { apps = await Task.Run(() => Apps.Online().Select(a => new AppNow { App = a, Here = Apps.Here(a), Notes = apps.Any(o => o.Notes && o.App.Id == a.Id) }).ToList()); appsProblem = null; }
            catch (Exception e) { var why = (e.InnerException ?? e).Message; appsProblem = why.StartsWith("GitHub has no") ? null : why; }   // no connection, or none published
        }

        FrameworkElement AppCard(AppNow n)
        {
            var a = n.App;
            var act = new List<UIElement>();
            if (a.Notes.Length > 0) act.Add(Word(n.Notes ? "Hide notes" : "What's new", () => { n.Notes = !n.Notes; MakerRows(); }));
            if (n.Here == null || n.Older) act.Add(Small(n.Here == null ? "Install" : "Update", () => GetApp(n), a.File.Name + ", " + Size(a.File.Size)));
            if (n.Here != null) act.Add(Small("Open", () => { madeSaid = Start(n) ?? madeSaid; MakerText(); }));
            var state = "A Windows app. Version " + a.Version + ", " + Ago(a.Date) + (n.Older ? ". You have " + n.Here.Version : n.Here != null ? ". Installed" : "");
            System.Windows.Media.Imaging.BitmapSource image = null;
            if (a.Picture != null) pictures.TryGetValue(a.Picture.Url, out image);
            return MakerCard(a.Name, a.About, state, image, n.Older ? "Update" : fresher.Contains(n.Mark) ? "New" : null, act, n.Notes ? new List<Release> { new Release { Title = "Version " + a.Version, Date = a.Date, Notes = a.Notes } } : null);
        }

        async void GetApp(AppNow n)
        {
            var back = last;
            if (quiet != null || !await Job("Installing " + n.App.Name, c => Apps.Install(n.App, this, c))) return;
            n.Here = await Task.Run(() => Apps.Here(n.App));
            madeSaid = n.App.Name + " " + n.App.Version + " is installed. It is in the Start menu, too.";
            Show(back);
        }

        // What went wrong, or null.
        static string Start(AppNow n)
        {
            try { Process.Start(new ProcessStartInfo(n.Here.Exe) { WorkingDirectory = Path.GetDirectoryName(n.Here.Exe), UseShellExecute = true }); return null; }
            catch (Exception e) { return n.App.Name + " didn't start: " + e.Message; }
        }

        // ---------------------------------------------------------------- Engine Lab, where the hub's own sounds and engine starts were

        AppNow labNow;     // also there when GitHub can't be reached, so an installed one still opens
        bool labLooked;

        AppNow Lab() => apps.FirstOrDefault(a => a.App.Id == "enginelab");

        async void ShowLab()
        {
            last = lab;
            Go(lab);
            LabRows();
            if (Program.Testing) return;
            // GitHub answers only so many questions an hour. Whether the app is installed is looked up here each time.
            if (Lab() == null ? (DateTime.UtcNow - appsAt).TotalSeconds > 60 : (DateTime.UtcNow - appsAt).TotalMinutes > 15) { await LookForApps(); Pictures(); }
            var n = Lab() ?? new AppNow { App = new App { Id = "enginelab", Name = "Engine Lab", Notes = "" } };
            n.Here = await Task.Run(() => Apps.Here(n.App));
            labNow = n; labLooked = true;
            if (page == lab) LabRows();
        }

        void LabRows()
        {
            var n = Lab() ?? labNow;
            var here = n?.Here; var v = n?.App.Version;
            labGo.Content = here == null ? "Install" : n.Older ? "Update" : "Open Engine Lab";
            labGo.IsEnabled = here != null || (v != null && game != null);
            labOpen.Visibility = here != null && n.Older ? Visibility.Visible : Visibility.Collapsed;
            labNotes.Visibility = n?.App.Notes.Length > 0 ? Visibility.Visible : Visibility.Collapsed;
            labNotes.Content = n?.Notes == true ? "Hide notes" : "What's new";
            labText.Text = here != null && n.Older ? "Version " + v + " is out. You have " + here.Version + ". Close Engine Lab before you update it."
                : here != null ? "Version " + here.Version + " is installed. Build an engine there, and put it in your cars with its own power and sound."
                : v != null ? "Build an engine in 3D, hear it run and drive it in BeamNG. A Windows app of its own, version " + v + ", " + Size(n.App.File.Size) + "."
                : !labLooked && !Program.Testing ? "Looking for Engine Lab."
                : "It can't be installed from here right now: " + (appsProblem ?? "it isn't published yet").TrimEnd('.') + ".";
            labRows.Children.Clear();
            if (n?.App.Picture != null && pictures.TryGetValue(n.App.Picture.Url, out var image) && image != null)
                labRows.Children.Add(new System.Windows.Controls.Border { Height = 210, CornerRadius = new CornerRadius(10), Margin = new Thickness(0, 0, 8, 8), Background = new System.Windows.Media.ImageBrush(image) { Stretch = System.Windows.Media.Stretch.UniformToFill } });
            if (n?.Notes == true) { labRows.Children.Add(Head("New in version " + v)); labRows.Children.Add(Line(null, Plain(n.App.Notes), "", null)); }
            labRows.Children.Add(Head("From the app to your car"));
            labRows.Children.Add(Line(null, "1. Build it", "Pick a ready-made engine and change what you like: size, cams, timing, turbo, exhaust. You hear every change", null));
            labRows.Children.Add(Line(null, "2. Install it in your cars", "In the app, open the BeamNG tab, tick the cars and press Install in BeamNG", null));
            labRows.Children.Add(Line(null, "3. Drive it", "In the game open Vehicle Config, then Parts, and pick it under Engine", null));
            labRows.Children.Add(Head("In place of the hub's own sounds and engine starts"));
            labRows.Children.Add(Line(null, "Sounds and starts now come from Engine Lab", "Only engines you install from there sound and start differently. All other cars have the game's own sound and starter again", null));
        }

        void UseLab(object o, RoutedEventArgs e) { var n = Lab() ?? labNow; if (n == null) return; if (n.Here != null && !n.Older) OpenLab(o, e); else GetApp(n); }
        void OpenLab(object o, RoutedEventArgs e) { var n = Lab() ?? labNow; if (n?.Here != null && Start(n) is string bad) labText.Text = bad; }
        void LabNotes(object o, RoutedEventArgs e) { var n = Lab() ?? labNow; if (n == null) return; n.Notes = !n.Notes; LabRows(); }
    }
}
