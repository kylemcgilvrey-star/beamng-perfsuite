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
    // new setup install itself. The hub does the same when it opens (MainWindow.UpdateAtStart). Nothing about the PC or the user is sent. The F3 menu shows what happens and has the switch.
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

        public static bool Wanted(Game g)
        {
            // The switch itself, in the hub and in F3. The game only passes it on while it runs.
            try { if (Json.Get(Json.Sub(Json.File_(g.InUser(@"settings\perfsuite\suite.json")), "menu"), "updates") is bool on) return on; }
            catch (Exception) { }
            try { return FlatJson.Get(File.ReadAllText(g.InUser(@"settings\perfsuite\suite_request.json")), "updates") != "false"; }
            catch (Exception) { return true; }
        }

        static void WaitForGame() { while (Game.Running && !Program.Testing) Thread.Sleep(3000); Quiet(false); }

        // While the game runs, this program only gets the processor and the disk when nothing else wants them, so its downloads aren't felt.
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
        [System.Runtime.InteropServices.DllImport("kernel32.dll")] static extern bool SetPriorityClass(IntPtr process, uint kind);
        static void Quiet(bool on) => SetPriorityClass(GetCurrentProcess(), on ? 0x00100000u : 0x00200000u);

        const string One = "BeamNGPerformanceSuiteUpdate";

        // True while the updater that starts with the game is at work.
        public static bool Busy
        {
            get
            {
                using (var m = new Mutex(false, One))
                {
                    try { if (!m.WaitOne(0)) return true; } catch (AbandonedMutexException) { }
                    m.ReleaseMutex();
                    return false;
                }
            }
        }

        // One at a time, for each user of the PC.
        static void Alone(TimeSpan wait, Action work)
        {
            using (var m = new Mutex(false, One))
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
            Quiet(true);
            var auto = Maker.Auto(g);   // the switch on the page with the maker's mods
            var karts = auto ? Karts.Fetch(g, ui) : new System.Collections.Generic.List<Waiting>();
            Action after = null;
            try { after = Suite(g, ui); }
            finally
            {
                if (karts.Count > 0) { WaitForGame(); Karts.Put(g, karts, ui); }
                if (auto && Maker.AnyInstalled(g)) UpdateMods(g, ui);
            }
            if (after == null) return;
            WaitForGame();
            after();
        });

        // Downloads a newer suite. Returns what's left to do when the game is closed.
        static Action Suite(Game g, IUi ui)
        {
            var v = SelfUpdate.Check();
            if (v == null) { ui.Log("Nothing newer"); if (File.Exists(Note(g)) && !File.ReadAllText(Note(g)).Contains("\"installed\"")) File.Delete(Note(g)); return null; }
            var file = Path.Combine(Folder(g), "Setup-" + v + ".exe");
            try
            {
                var bytes = SelfUpdate.Download(v);
                Directory.CreateDirectory(Folder(g));
                File.WriteAllBytes(file, bytes);
            }
            catch (Exception e) { Say(g, "failed", v, (e.InnerException ?? e).Message); throw; }
            // Asking for administrator rights out of nowhere would be rude, so the user is told instead.
            if (!g.Writable()) { File.Delete(file); Say(g, "manual", v); ui.Log("The game folder needs administrator rights"); return null; }
            Say(g, "ready", v);
            ui.Log("Version " + v + " is ready");
            return () =>
            {
                if (!Wanted(g)) { File.Delete(file); File.Delete(Note(g)); return; }
                var log = Path.Combine(Folder(g), "update.log");
                File.Delete(log);
                Process.Start(new ProcessStartInfo(file, "/finish-update /game \"" + g.Bin64 + "\" /user \"" + g.User + "\" /log \"" + log + "\"" + (Program.Testing ? " /test" : "")) { UseShellExecute = false, CreateNoWindow = true });
            };
        }

        // The installed mods of the hub's maker, asked for when the game has closed: by then even the newest release is there.
        static void UpdateMods(Game g, IUi ui)
        {
            WaitForGame();
            if (!Wanted(g) || !Maker.Auto(g)) return;
            try { foreach (var m in Maker.Update(g, Maker.All(g), ui, default)) ui.Log("Updated " + m); }
            catch (Exception e) { ui.Log("The mods weren't updated: " + (e.InnerException ?? e).Message); }
        }

        // Until the copy isn't running any more, up to 20 seconds.
        public static void Wait(Game g)
        {
            for (int i = 0; i < 40 && File.Exists(g.InUser(Copy)); i++)
                try { using (File.Open(g.InUser(Copy), FileMode.Open, FileAccess.ReadWrite, FileShare.None)) break; } catch (IOException) { Thread.Sleep(500); } catch (UnauthorizedAccessException) { break; }
        }

        // Keeps this program in the user folder. The hub may be open from there: a running program can be renamed, not replaced.
        public static void Store(Installer s)
        {
            var me = System.Reflection.Assembly.GetExecutingAssembly().Location; var copy = s.G.InUser(Copy);
            if (!me.Is(copy))
            {
                if (File.Exists(copy) && Util.Sha(copy) != Util.Sha(me))
                    try { File.Delete(copy + ".old"); File.Move(copy, copy + ".old"); } catch (Exception e) when (e is IOException || e is UnauthorizedAccessException) { }
                s.Place(() => Util.Open(me), "user", Copy);
                try { File.Delete(copy + ".old"); } catch (Exception) { }   // still running: it goes the next time
            }
            s.M.Set("user", Copy, "*");   // it can replace itself with a newer one
            try { Shortcuts.AddStart(s.G); } catch (Exception e) { s.Ui.Log("The Start menu entry wasn't made: " + (e.InnerException ?? e).Message); }
        }

        // /finish-update: the new setup, after the one above has ended.
        public static void Finish(Game g, IUi ui) => Alone(TimeSpan.FromSeconds(60), () =>
        {
            WaitForGame();   // it may have been started again at once
            if (g.Version() == null) return;   // uninstalled in the meantime
            Wait(g);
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
            try { if (Directory.Exists(Folder(g))) foreach (var f in Directory.GetFiles(Folder(g)).Where(f => Regex.IsMatch(Path.GetFileName(f), @"^(Setup-[\d.]+\.exe|Setup\.exe\.old|update\.log)$"))) File.Delete(f); }
            catch (Exception) { }
        }
    }
}
