using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading;

namespace PerfSuite.Setup
{
    // One mod of the hub's maker. Link: it isn't on GitHub, the hub only shows where it is.
    class MakerMod
    {
        public string Repo, Name, About = "", Link, Problem;
        public List<Release> All = new List<Release>();
        public string Raw = "[]";
        public string Have;         // installed release
        public bool Outdated;
        public Release New => All.FirstOrDefault(r => !r.Early) ?? All.FirstOrDefault();
        public string Mark => (Repo ?? Link) + "@" + New?.Tag;
    }

    // The mods the hub's maker has published. Nothing has to be listed anywhere: every public GitHub project of theirs with the
    // topic beamng-mod, or a name that starts with beamng-, is one, and its releases are its versions. See docs/PUBLISHING.md.
    static class Maker
    {
        public const string Account = "kylemcgilvrey-star";
        public static string Name = "kylemcgilvrey";   // hub/catalog.json can change it
        static string CacheFile(Game g) => g.InUser(@"settings\perfsuite\maker.json");

        public static string Pretty(string repo)
        {
            var n = Regex.Replace(repo.Split('/').Last(), "^beamng[-_.]", "", RegexOptions.IgnoreCase).Replace('-', ' ').Replace('_', ' ').Trim();
            return n.Length == 0 ? repo : char.ToUpperInvariant(n[0]) + n.Substring(1);
        }

        // Which projects are mods, out of GitHub's list and the catalog's wishes.
        public static List<MakerMod> Pick(string repos, string catalog)
        {
            var c = Json.Sub(Json.Object(catalog ?? ""), "maker");
            if (Json.Str(c, "name").Length > 0) Name = Json.Str(c, "name");
            // The suite has its own place on the page, and beamng-framewarp became a part of it: setup removes that one.
            var hide = c != null && Json.Get(c, "hide") != null ? Json.List(Json.Get(c, "hide")).OfType<string>().ToList() : new List<string> { "beamng-framewarp" };
            var all = Json.List(Json.Parse(repos ?? "")).Where(r => Json.Get(r, "fork") as bool? != true && Json.Get(r, "archived") as bool? != true && Json.Get(r, "private") as bool? != true)
                .Where(r => Json.List(Json.Get(r, "topics")).OfType<string>().Any(t => t.Is("beamng-mod")) || Json.Str(r, "name").StartsWith("beamng-", StringComparison.OrdinalIgnoreCase))
                .Select(r => new MakerMod { Repo = Releases.RepoFrom(Json.Str(r, "full_name")), Name = Pretty(Json.Str(r, "name")), About = Json.Str(r, "description") }).Where(m => m.Repo != null).ToList();
            foreach (var m in Json.List(Json.Get(c, "mods")))   // other names and texts, or mods that are somewhere else
            {
                var repo = Releases.RepoFrom(Json.Str(m, "repo")); var link = Json.Str(m, "link");
                var one = repo != null ? all.FirstOrDefault(a => a.Repo.Is(repo)) : null;
                if (one == null && repo == null && !link.StartsWith("https://")) continue;
                if (one == null) all.Add(one = new MakerMod { Repo = repo, Link = repo == null ? link : null, Name = repo != null ? Pretty(repo) : link });
                if (Json.Str(m, "name").Length > 0) one.Name = Json.Str(m, "name");
                if (Json.Str(m, "about").Length > 0) one.About = Json.Str(m, "about");
            }
            return all.Where(m => m.Repo == null || (!m.Repo.Is(Releases.Own) && !hide.Any(h => h.Is(m.Repo) || h.Is(m.Repo.Split('/')[1])))).ToList();
        }

        static void Fill(MakerMod m, Game g)
        {
            m.All = Releases.Read(m.Raw);
            if (m.Repo == null || g == null) return;
            m.Have = Releases.Installed(g, m.Repo);
            m.Outdated = m.Have != null && m.New != null && Releases.Outdated(g, m.Repo, m.New);
        }
        public static void Look(MakerMod m, Game g) { try { Fill(m, g); } catch (Exception) { } }

        // Asks GitHub for everything. What can't be reached stays as it was the last time.
        public static List<MakerMod> All(Game g)
        {
            var before = Cached(g);
            string catalog = null;
            try { catalog = Releases.Get("https://raw.githubusercontent.com/" + Releases.Own + "/main/hub/catalog.json", "catalog.json"); } catch (Exception) { }
            var mods = Pick(Releases.Get("https://api.github.com/users/" + Account + "/repos?per_page=100&sort=pushed", "maker-repos.json"), catalog);
            mods.AsParallel().WithDegreeOfParallelism(6).ForAll(m =>
            {
                if (m.Repo != null)
                    try { m.Raw = Releases.Raw(m.Repo); }
                    catch (Exception e) { m.Problem = (e as AggregateException)?.InnerException?.Message ?? e.Message; m.Raw = before.FirstOrDefault(b => m.Repo.Is(b.Repo))?.Raw ?? "[]"; }
                Look(m, g);
            });
            mods = Sorted(mods);
            Keep(g, mods);
            return mods;
        }
        static List<MakerMod> Sorted(IEnumerable<MakerMod> mods) => mods.OrderByDescending(m => m.New?.Date ?? default).ThenBy(m => m.Name, StringComparer.OrdinalIgnoreCase).ToList();

        // Every minute: only the newest version's name of each, which costs next to nothing. The rest is asked for when it changed.
        static readonly Dictionary<string, int> asked = new Dictionary<string, int>();
        public static List<MakerMod> Changed(Game g, List<MakerMod> mods)
        {
            var any = false;
            foreach (var m in mods.Where(m => m.Repo != null))
            {
                var tag = Releases.Latest(m.Repo);
                if (tag == null || m.All.Any(r => r.Tag == tag && !r.Early)) continue;
                var key = m.Repo + "@" + tag;
                asked.TryGetValue(key, out var n);
                if ((asked[key] = n + 1) > 3) continue;   // GitHub's two answers disagree: wait for the next full look
                try { m.Raw = Releases.Raw(m.Repo); m.Problem = null; Look(m, g); any = true; } catch (Exception) { }
            }
            if (!any) return mods;
            mods = Sorted(mods);
            Keep(g, mods);
            return mods;
        }

        public static List<MakerMod> Cached(Game g)
        {
            if (g == null) return new List<MakerMod>();
            var o = Json.File_(CacheFile(g));
            if (Json.Str(o, "maker").Length > 0) Name = Json.Str(o, "maker");
            var all = Json.List(Json.Get(o, "mods")).Select(m => new MakerMod
            {
                Repo = Releases.RepoFrom(Json.Str(m, "repo")), Link = Json.Str(m, "link").StartsWith("https://") ? Json.Str(m, "link") : null, Name = Json.Str(m, "name"), About = Json.Str(m, "about"), Raw = Json.Str(m, "releases"),
            }).Where(m => m.Repo != null || m.Link != null).ToList();
            foreach (var m in all) Look(m, g);
            return all;
        }
        static void Keep(Game g, List<MakerMod> mods)
        {
            if (g == null || !Directory.Exists(g.InUser("settings"))) return;
            try { Json.Save(CacheFile(g), Json.Text(new Dictionary<string, object> { { "maker", Name }, { "mods", mods.Select(m => new Dictionary<string, object> { { "repo", m.Repo }, { "link", m.Link }, { "name", m.Name }, { "about", m.About }, { "releases", m.Raw } }).ToArray() } })); }
            catch (Exception) { }
        }
        public static void Forget(Game g) { try { File.Delete(CacheFile(g)); } catch (Exception) { } }

        // ---------------------------------------------------------------- updates by themselves

        public static bool Auto(Game g) => !new HubNotes(g).Flag("askBeforeUpdating");
        public static void SetAuto(Game g, bool on) { var n = new HubNotes(g); n.All["askBeforeUpdating"] = !on; n.Save(); }

        // Brings the maker's installed mods up to date, and installs nothing the user didn't. Returns their names.
        public static List<string> Update(Game g, IEnumerable<MakerMod> mods, IUi ui, CancellationToken cancel, HashSet<string> failed = null)
        {
            var done = new List<string>();
            using (var one = new Mutex(false, "BeamNGHubKarts"))   // the same one as for the karts: the hub, and the updater that waits for the game to close
            {
                bool mine;
                try { mine = one.WaitOne(0); } catch (AbandonedMutexException) { mine = true; }
                if (!mine) return done;
                try
                {
                    foreach (var m in mods.Where(m => m.Repo != null))
                    {
                        Look(m, g);
                        if (!m.Outdated || failed?.Contains(m.Mark) == true || !(Releases.Zip(g, m.Repo, m.New) is Asset a)) continue;
                        try { Releases.Install(g, m.Repo, m.New, a, ui, cancel); done.Add(m.Name + " " + m.New.Tag); }
                        catch (OperationCanceledException) { break; }
                        catch (Exception e) { failed?.Add(m.Mark); ui.Log(m.Name + " wasn't updated: " + ((e as AggregateException)?.InnerException ?? e).Message); }
                        Look(m, g);
                    }
                }
                finally { one.ReleaseMutex(); }
            }
            return done;
        }

        public static bool AnyInstalled(Game g) => Cached(g).Any(m => m.Have != null) || new HubNotes(g).Part("got").Keys.Any(k => k.StartsWith(Account + "/", StringComparison.OrdinalIgnoreCase));
    }
}
