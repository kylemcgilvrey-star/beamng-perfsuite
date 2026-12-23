using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;

namespace PerfSuite.Setup
{
    // Updates without the user opening setup. Setup leaves a copy of itself in BeamNG's user folder. The suite's add-on starts it
    // with the game: it asks GitHub for a newer release, downloads and checks it, waits until the game is closed, and lets the
    // new setup install itself. Nothing about the PC or the user is sent. The F3 menu shows what happens and has the switch.
    static class Updater
    {
        public const string Copy = @"perfsuite\Setup.exe";
        static string Folder(Game g) => g.InUser("perfsuite");
        static string Note(Game g) => g.InUser(@"settings\perfsuite\update.json");

        static void Say(Game g, string state, Version version, string text = "")
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(Note(g)));
                File.WriteAllText(Note(g), "{\"state\":\"" + state + "\",\"version\":\"" + version + "\",\"text\":\"" + Regex.Replace(text, "[\\\\\"\\p{C}]", " ") + "\"}", Util.Utf8);
            }
            catch (Exception) { }   // only the menu's text
        }

        static bool Wanted(Game g)
        {
            try { return FlatJson.Get(File.ReadAllText(g.InUser(@"settings\perfsuite\suite_request.json")), "updates") != "false"; }
            catch (Exception) { return true; }
        }

        static void WaitForGame() { while (Game.Running && !Program.Testing) Thread.Sleep(2000); }

        // One at a time, for each user of the PC.
        static void Alone(TimeSpan wait, Action work)
        {
            using (var m = new Mutex(false, "BeamNGPerformanceSuiteUpdate"))
            {
                bool mine;
                try { mine = m.WaitOne(wait); } catch (AbandonedMutexException) { mine = true; }
                if (!mine) return;
                try { work(); } finally { m.ReleaseMutex(); }
            }
        }

        // /update: runs while the game runs.
        public static void Run(Game g, IUi ui) => Alone(TimeSpan.Zero, () =>
        {
            foreach (var old in Directory.Exists(Folder(g)) ? Directory.GetFiles(Folder(g), "Setup-*.exe") : new string[0]) try { File.Delete(old); } catch (Exception) { }
            if (!Wanted(g)) { ui.Log("Automatic updates are off"); return; }
            var v = SelfUpdate.Check();
            if (v == null) { ui.Log("Nothing newer"); if (File.Exists(Note(g)) && !File.ReadAllText(Note(g)).Contains("\"installed\"")) File.Delete(Note(g)); return; }
            var file = Path.Combine(Folder(g), "Setup-" + v + ".exe");
            try
            {
                var bytes = SelfUpdate.Download(v);
                Directory.CreateDirectory(Folder(g));
                File.WriteAllBytes(file, bytes);
            }
            catch (Exception e) { Say(g, "failed", v, (e.InnerException ?? e).Message); throw; }
            // Asking for administrator rights out of nowhere would be rude, so the user is told instead.
            if (!g.Writable()) { File.Delete(file); Say(g, "manual", v); ui.Log("The game folder needs administrator rights"); return; }
            Say(g, "ready", v);
            ui.Log("Version " + v + " is ready");
            WaitForGame();
            if (!Wanted(g)) { File.Delete(file); File.Delete(Note(g)); return; }
            var log = Path.Combine(Folder(g), "update.log");
            File.Delete(log);
            Process.Start(new ProcessStartInfo(file, "/finish-update /game \"" + g.Bin64 + "\" /user \"" + g.User + "\" /log \"" + log + "\"" + (Program.Testing ? " /test" : "")) { UseShellExecute = false, CreateNoWindow = true });
        });

        // /finish-update: the new setup, after the one above has ended.
        public static void Finish(Game g, IUi ui) => Alone(TimeSpan.FromSeconds(60), () =>
        {
            WaitForGame();   // it may have been started again at once
            if (g.Version() == null) return;   // uninstalled in the meantime
            // The copy that started this one is about to be replaced, and has to have ended.
            for (int i = 0; i < 40 && File.Exists(g.InUser(Copy)); i++)
                try { using (File.Open(g.InUser(Copy), FileMode.Open, FileAccess.ReadWrite, FileShare.None)) break; } catch (IOException) { Thread.Sleep(500); }
            Say(g, "installing", Util.AppVersion);
            try
            {
                using (var s = new Installer(g, ui)) s.Install(true);
                Say(g, "installed", Util.AppVersion);
            }
            catch (Exception e) { Say(g, "failed", Util.AppVersion, e.Message); throw; }
        });

        public static void Remove(Game g)
        {
            try { if (Directory.Exists(Folder(g))) foreach (var f in Directory.GetFiles(Folder(g)).Where(f => Regex.IsMatch(Path.GetFileName(f), @"^(Setup-[\d.]+\.exe|update\.log)$"))) File.Delete(f); }
            catch (Exception) { }
        }
    }
}
