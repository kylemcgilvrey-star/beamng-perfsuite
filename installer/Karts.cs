using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.RegularExpressions;
using System.Threading;

namespace PerfSuite.Setup
{
    class Kart { public string Id, Name, About, Notes; public Version Version; public DateTime Date; public Asset File; public List<Car> Cars = new List<Car>(); }
    class Car { public string Id, Name, About; }   // another one in the same mod
    class Waiting { public Kart Kart; public string File; }   // downloaded and checked, until the game is closed

    // The hub's own karts. One release, "karts", carries their zips, and its text says which version is out (tools/publish_kart.py writes
    // it). So a new version is out the moment it is published, without a new version of the hub. An installed kart updates by itself, with the
    // same switch as the suite. The release is marked as a test version, so older hubs and the suite's own update never take it for the suite.
    static class Karts
    {
        public const string Tag = "karts";

        public static List<Kart> Read(string json)
        {
            var all = new List<Kart>();
            var r = Releases.Read("[" + json + "]").FirstOrDefault();
            var m = Regex.Match(r?.Notes ?? "", @"<!--\s*karts:(.*?)-->", RegexOptions.Singleline);
            if (!m.Success) return all;
            foreach (var k in Json.List(Json.Parse(m.Groups[1].Value)))
            {
                var file = r.Files.FirstOrDefault(f => f.Name == Json.Str(k, "file"));
                // Without a checksum it isn't offered. The name becomes a file's name.
                if (file?.Sha == null || !file.Name.EndsWith(".zip") || !Regex.IsMatch(Json.Str(k, "id"), "^[a-z0-9_]{1,60}$") || !System.Version.TryParse(Json.Str(k, "version"), out var v)) continue;
                all.Add(new Kart
                {
                    Id = Json.Str(k, "id"), Name = Json.Str(k, "name"), About = Json.Str(k, "about"), Notes = Json.Str(k, "notes"), Version = v, File = file,
                    Cars = Json.List(Json.Get(k, "cars")).Where(c => Regex.IsMatch(Json.Str(c, "id"), "^[a-z0-9_]{1,60}$") && Json.Str(c, "name").Length > 0).Select(c => new Car { Id = Json.Str(c, "id"), Name = Json.Str(c, "name"), About = Json.Str(c, "about") }).ToList(),
                    Date = DateTime.TryParse(Json.Str(k, "date"), System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var d) ? d : r.Date,
                });
            }
            return all;
        }

        public static List<Kart> Online() => Read(Releases.Get("https://api.github.com/repos/" + Releases.Own + "/releases/tags/" + Tag, "karts.json"));

        // The kart in the mods folder, under any file name. null when it isn't there.
        public static Mod Mine(Game g, Kart k)
        {
            var all = Mods.List(g).Where(m => !m.Suite && (m.Key.Is(k.Id) || m.Id.Is(ModId(k.Id)))).ToList();
            return all.FirstOrDefault(m => m.Folder) ?? all.FirstOrDefault();
        }
        public static string ModId(string id) => id.Replace("_", "").ToUpperInvariant();

        // An unpacked kart is being worked on, and a zip without a number was put there by hand. Neither is replaced without being asked.
        public static bool Older(Mod mine, Kart k) => mine != null && !mine.Folder && System.Version.TryParse(mine.Version, out var v) && v < k.Version;

        // Downloads the newer versions of the karts that are installed.
        public static List<Waiting> Fetch(Game g, IUi ui)
        {
            var got = new List<Waiting>();
            try
            {
                foreach (var k in Online().Where(k => Older(Mine(g, k), k)))
                    try { got.Add(new Waiting { Kart = k, File = Releases.Fetch(k.File, ui, default) }); ui.Log(k.Name + " " + k.Version + " is ready"); }
                    catch (Exception e) { ui.Log(k.Name + " " + k.Version + " wasn't downloaded: " + (e.InnerException ?? e).Message); }
            }
            catch (Exception e) { ui.Log("The karts weren't looked at: " + (e.InnerException ?? e).Message); }   // no connection, or none published
            return got;
        }

        // Puts them in place, once the game is closed. Returns the ones that changed.
        public static List<Kart> Put(Game g, List<Waiting> got, IUi ui)
        {
            var done = new List<Kart>();
            foreach (var w in got)
                try { if (Place(g, w.Kart, w.File, true)) { done.Add(w.Kart); ui.Log(w.Kart.Name + " is now version " + w.Kart.Version); } }
                catch (Exception e) { ui.Log(w.Kart.Name + " wasn't updated: " + e.Message); }
                finally { try { File.Delete(w.File); } catch (Exception) { } }
            return done;
        }

        public static void Install(Game g, Kart k, IUi ui, CancellationToken cancel)
        {
            var file = Releases.Fetch(k.File, ui, cancel);
            try { Place(g, k, file, false); } finally { File.Delete(file); }
            ui.Log("Added " + k.Name + " " + k.Version);
            ui.Step(100, "Done");
        }

        static bool Place(Game g, Kart k, string file, bool update)
        {
            // The hub and the updater may both be at it.
            using (var m = new Mutex(false, "BeamNGHubKarts"))
            {
                try { if (!m.WaitOne(TimeSpan.FromMinutes(1))) throw new Exception("Another update is still running."); } catch (AbandonedMutexException) { }
                try
                {
                    var mine = Mine(g, k);
                    if (mine?.Folder == true) throw new Exception(k.Name + " is there as an unpacked mod you may be working on. Move its folder away first.");
                    if (update && !Older(mine, k)) return false;
                    var shared = mine != null && Mods.Shared(g, mine);
                    Mods.Add(g, file, k.Id + ".zip");
                    if (shared) Mods.Share(g, mine, true);   // the server hands out the same version
                    return true;
                }
                finally { m.ReleaseMutex(); }
            }
        }
    }
}
