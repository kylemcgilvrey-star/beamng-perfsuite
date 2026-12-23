using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using Microsoft.Win32;

namespace PerfSuite.Setup
{
    // Playing with others through BeamMP. Its own program starts the game. On joining, BeamMP switches off every mod the server
    // doesn't hand out, so for ray tracing and the F3 menu the two mod files go on the server. BeamMP itself is never changed.
    static class BeamMp
    {
        public const string Exe = "BeamMP-Launcher.exe", Site = "https://beammp.com";
        public static readonly string[] Mods = { "beamng_perfsuite", "beamrt" };
        const string Key = @"HKEY_CURRENT_USER\Software\BeamNG Performance Suite";

        // BeamMP's own setup puts the program here. A file the user picked goes first.
        public static string Launcher
        {
            get
            {
                if (Program.Testing) return null;
                string mine = null;
                try { mine = Registry.GetValue(Key, "BeamMP", null) as string; } catch (Exception) { }
                return new[] { mine, Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "BeamMP-Launcher", Exe) }.FirstOrDefault(f => !string.IsNullOrEmpty(f) && File.Exists(f));
            }
            set { try { if (!Program.Testing) Registry.SetValue(Key, "BeamMP", value); } catch (Exception) { } }
        }
        public static bool Running => Process.GetProcessesByName(Path.GetFileNameWithoutExtension(Exe)).Length > 0;
        public static void Start(string launcher) { using (Process.Start(new ProcessStartInfo(launcher) { UseShellExecute = true, WorkingDirectory = Path.GetDirectoryName(launcher) })) { } }

        // ---------------------------------------------------------------- the server

        // The server's folder for files its players get, from any file in the server's folder or the folder itself.
        public static string ClientFolder(string picked)
        {
            var dir = Directory.Exists(picked) ? picked : Path.GetDirectoryName(picked);
            var config = Path.Combine(dir, "ServerConfig.toml");
            if (!File.Exists(config) && !Directory.GetFiles(dir, "BeamMP-Server*").Any()) throw new Exception("That isn't a BeamMP server's folder. Pick BeamMP-Server.exe or ServerConfig.toml.");
            var m = File.Exists(config) ? Regex.Match(File.ReadAllText(config), "^\\s*ResourceFolder\\s*=\\s*(?:\"([^\"]+)\"|'([^']+)')", RegexOptions.Multiline) : Match.Empty;
            var res = m.Success ? m.Groups[1].Success ? Regex.Unescape(m.Groups[1].Value) : m.Groups[2].Value : "Resources";
            return Path.GetFullPath(Path.Combine(dir, res, "Client"));
        }

        static List<string> Sources(Game g) => Mods.Select(n => g.InUser(@"mods\" + n + ".zip")).Where(File.Exists).ToList();

        // Copies this PC's two mod files, so server and add-ons are always the same version. Returns how many were new.
        public static int Copy(Game g, string to)
        {
            var from = Sources(g);
            if (from.Count == 0) throw new Exception("The suite's mods aren't in the game's folder. Press Install first.");
            Directory.CreateDirectory(to);
            var changed = 0;
            foreach (var f in from)
            {
                var t = Path.Combine(to, Path.GetFileName(f));
                if (File.Exists(t) && Util.Sha(t) == Util.Sha(f)) continue;
                File.Copy(f, t, true);
                File.SetLastWriteTimeUtc(t, DateTime.UtcNow);   // the server only reads a file again when it looks newer
                changed++;
            }
            return changed;
        }

        public static string Server(Game g) => new Manifest(g.Bin64).Items.Where(i => i[0] == "beammp").Select(i => i[1]).FirstOrDefault();
        // The server's program: beside or above the folder it hands files out from.
        public static string ServerExe(Game g)
        {
            var dir = Server(g) is string to ? Path.GetDirectoryName(to) : null;
            for (int i = 0; i < 4 && dir != null; i++, dir = Path.GetDirectoryName(dir))
                try { if (Directory.Exists(dir) && Directory.GetFiles(dir, "BeamMP-Server*.exe").FirstOrDefault() is string f) return f; } catch (Exception) { }
            return null;
        }
        public static bool ServerRunning(string exe) => exe != null && Process.GetProcessesByName(Path.GetFileNameWithoutExtension(exe)).Length > 0;

        public static bool Current(Game g) { var to = Server(g); return to != null && Sources(g).All(f => File.Exists(Path.Combine(to, Path.GetFileName(f))) && Util.Sha(Path.Combine(to, Path.GetFileName(f))) == Util.Sha(f)); }

        public static void SetServer(Installer s, string picked)
        {
            var to = ClientFolder(picked);
            Copy(s.G, to);
            s.M.Items.RemoveAll(i => i[0] == "beammp");
            s.M.Set("beammp", to);
            s.M.Save();
            s.Ui.Log("The server now hands out the mods, from " + to + ". Restart it if it's running");
        }

        public static void Remove(Installer s)
        {
            foreach (var i in s.M.Items.Where(i => i[0] == "beammp"))
                foreach (var n in Mods)
                    try { File.Delete(Path.Combine(i[1], n + ".zip")); } catch (Exception e) { s.Ui.Log("Couldn't remove " + n + ".zip from the BeamMP server: " + e.Message); }
        }

        // ---------------------------------------------------------------- before the game starts

        // BeamMP leaves the mods it switched off that way. The F3 menu writes down which of ours were on; only those are switched on again.
        public static List<string> SwitchOn(Game g)
        {
            var done = new List<string>();
            string note = g.InUser(@"settings\perfsuite\beammp.json"), db = g.InUser(@"mods\db.json");
            if (!File.Exists(note) || !File.Exists(db) || (!Program.Testing && Game.Running)) return done;
            var said = File.ReadAllText(note); var json = File.ReadAllText(db);
            foreach (var n in Mods.Where(n => said.Contains("\"" + n + "\"")))
            {
                var now = Activate(json, n);
                if (now != json) { json = now; done.Add(n); }
            }
            if (done.Count > 0) File.WriteAllText(db, json, Util.Utf8);
            File.Delete(note);
            return done;
        }

        // Sets "active" of one mod in the game's list and leaves every other byte as it was.
        public static string Activate(string json, string mod, bool on = true)
        {
            var m = Regex.Match(json, "\"" + Regex.Escape(mod) + "\"\\s*:\\s*\\{");
            if (!m.Success) return json;
            var depth = 1;
            foreach (Match t in Regex.Matches(json.Substring(m.Index + m.Length), "\"active\"\\s*:\\s*(true|false)|\"(?:[^\"\\\\]|\\\\.)*\"|[{}]"))
            {
                if (t.Value == "{") depth++;
                else if (t.Value == "}") { if (--depth == 0) break; }
                else if (depth == 1 && t.Groups[1].Success)
                    return t.Groups[1].Value == (on ? "true" : "false") ? json : json.Remove(m.Index + m.Length + t.Groups[1].Index, t.Groups[1].Length).Insert(m.Index + m.Length + t.Groups[1].Index, on ? "true" : "false");
            }
            return json;
        }
    }
}
