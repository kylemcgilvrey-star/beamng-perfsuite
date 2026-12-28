using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;

namespace PerfSuite.Setup
{
    // The maker's Windows apps, on the page with their mods. They have nothing to do with the game's files, so it may run.
    public partial class MainWindow
    {
        class AppNow { public App App; public AppHere Here; public bool Notes; public bool Older => Here != null && Here.Version < App.Version; public string Mark => "app:" + App.Id + "@" + App.Version; }
        List<AppNow> apps = new List<AppNow>();

        async Task LookForApps()
        {
            if (Program.Testing) return;
            try { apps = await Task.Run(() => Apps.Online().Select(a => new AppNow { App = a, Here = Apps.Here(a), Notes = apps.Any(o => o.Notes && o.App.Id == a.Id) }).ToList()); }
            catch (Exception) { }   // no connection, or none published
        }

        FrameworkElement AppCard(AppNow n)
        {
            var a = n.App;
            var act = new List<UIElement>();
            if (a.Notes.Length > 0) act.Add(Word(n.Notes ? "Hide notes" : "What's new", () => { n.Notes = !n.Notes; MakerRows(); }));
            if (n.Here == null || n.Older) act.Add(Small(n.Here == null ? "Install" : "Update", () => GetApp(n), a.File.Name + ", " + Size(a.File.Size)));
            if (n.Here != null) act.Add(Small("Open", () => { try { Process.Start(new ProcessStartInfo(n.Here.Exe) { WorkingDirectory = Path.GetDirectoryName(n.Here.Exe), UseShellExecute = true }); } catch (Exception e) { madeSaid = a.Name + " didn't start: " + e.Message; MakerText(); } }));
            var state = "A Windows app. Version " + a.Version + ", " + Ago(a.Date) + (n.Older ? ". You have " + n.Here.Version : n.Here != null ? ". Installed" : "");
            System.Windows.Media.Imaging.BitmapSource image = null;
            if (a.Picture != null) pictures.TryGetValue(a.Picture.Url, out image);
            return MakerCard(a.Name, a.About, state, image, n.Older ? "Update" : fresher.Contains(n.Mark) ? "New" : null, act, n.Notes ? new List<Release> { new Release { Title = "Version " + a.Version, Date = a.Date, Notes = a.Notes } } : null);
        }

        async void GetApp(AppNow n)
        {
            if (quiet != null || !await Job("Installing " + n.App.Name, c => Apps.Install(n.App, this, c))) return;
            n.Here = await Task.Run(() => Apps.Here(n.App));
            madeSaid = n.App.Name + " " + n.App.Version + " is installed. It is in the Start menu, too.";
            Show(maker);
        }
    }
}
