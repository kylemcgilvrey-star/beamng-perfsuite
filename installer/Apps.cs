using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32;

namespace PerfSuite.Setup
{
    class App { public string Id, Name, About, Notes; public Version Version; public DateTime Date; public Asset File, Picture; }
    class AppHere { public Version Version; public string Exe; }

    // The maker's Windows apps, like Engine Lab. One release, "apps", carries their installers, and its text says which version is out
    // (tools/publish_app.py writes it). These are programs, so only this project's own release with GitHub's checksum is ever used.
    static class Apps
    {
        public const string Tag = "apps";

        public static List<App> Read(string json)
        {
            var all = new List<App>();
            var r = Releases.Read("[" + json + "]").FirstOrDefault();
            var m = Regex.Match(r?.Notes ?? "", @"<!--\s*apps:(.*?)-->", RegexOptions.Singleline);
            if (!m.Success) return all;
            foreach (var a in Json.List(Json.Parse(m.Groups[1].Value)))
            {
                var file = r.Files.FirstOrDefault(f => f.Name == Json.Str(a, "file"));
                if (file?.Sha == null || !file.Url.StartsWith("https://github.com/" + Releases.Own + "/releases/download/" + Tag + "/") || !Regex.IsMatch(file.Name, @"^[a-z0-9_]{1,60}-[\d.]+-setup\.exe$")
                    || Json.Str(a, "name").Length == 0 || !System.Version.TryParse(Json.Str(a, "version"), out var v)) continue;
                all.Add(new App
                {
                    Id = Json.Str(a, "id"), Name = Json.Str(a, "name"), About = Json.Str(a, "about"), Notes = Json.Str(a, "notes"), Version = v, File = file,
                    Picture = r.Files.FirstOrDefault(f => f.Name == Json.Str(a, "picture") && f.Url.StartsWith("https://github.com/")),
                    Date = DateTime.TryParse(Json.Str(a, "date"), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var d) ? d : r.Date,
                });
            }
            return all;
        }

        public static List<App> Online() => Read(Releases.Get("https://api.github.com/repos/" + Releases.Own + "/releases/tags/" + Tag, "apps.json"));

        // Where Windows lists the user's programs. The app's own installer writes it. null: not installed.
        public static AppHere Here(App a)
        {
            if (Program.Testing && !a.Name.StartsWith("Test ")) return null;   // the tests bring an app of their own
            try
            {
                using (var list = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall"))
                    foreach (var name in list?.GetSubKeyNames() ?? new string[0])
                        using (var k = list.OpenSubKey(name))
                        {
                            var got = Installed(a.Name, k?.GetValue("DisplayName") as string, k?.GetValue("DisplayVersion") as string, k?.GetValue("DisplayIcon") as string);
                            if (got != null && File.Exists(got.Exe)) return got;
                        }
            }
            catch (Exception) { }
            return null;
        }
        public static AppHere Installed(string name, string shown, string version, string icon)
        {
            if (shown == null || !(shown.Is(name) || shown.Is(name + " " + version)) || !System.Version.TryParse(version, out var v)) return null;
            var exe = Regex.Replace(icon ?? "", @",-?\d+$", "").Trim('"');
            return exe.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) ? new AppHere { Version = v, Exe = exe } : null;
        }

        // Without questions, for this user only, so Windows doesn't ask for an administrator.
        public static void Install(App a, IUi ui, CancellationToken cancel)
        {
            var file = Releases.Fetch(a.File, ui, cancel);
            var exe = Path.ChangeExtension(file, ".exe");
            try
            {
                File.Move(file, exe);
                ui.Step(96, "Installing " + a.Name);
                using (var p = Process.Start(new ProcessStartInfo(exe, "/S") { UseShellExecute = false }))
                {
                    if (!p.WaitForExit(10 * 60 * 1000)) throw new Exception("The installer of " + a.Name + " doesn't finish. Close " + a.Name + " if it is open, then try again.");
                    if (p.ExitCode != 0) throw new Exception("The installer of " + a.Name + " stopped with number " + p.ExitCode + ". Close " + a.Name + " if it is open, then try again.");
                }
                if (!(Here(a)?.Version >= a.Version)) throw new Exception(a.Name + " isn't there after its installer ran. A virus scanner may have stopped it.");
            }
            finally { try { File.Delete(file); File.Delete(exe); } catch (Exception) { } }
            ui.Log("Installed " + a.Name + " " + a.Version);
            ui.Step(100, "Done");
        }
    }
}
