using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading;

namespace PerfSuite.Setup
{
    class Asset { public string Name, Url, Sha; public long Size, Downloads; }
    class Release { public string Tag, Title, Notes, Page; public DateTime Date; public bool Early; public List<Asset> Files = new List<Asset>(); }
    class Project { public string Repo, Name, About; public bool Mine; }   // Mine: added by the user

    // Mod releases on GitHub: this project's own list, and projects the user follows. Only looked at when the hub is open.
    static class Releases
    {
        public const string Own = "kylemcgilvrey-star/beamng-perfsuite";
        static string Feed => Program.Testing ? Environment.GetEnvironmentVariable("PERFSUITE_TEST_FEED") : null;

        public static string Get(string url, string test)
        {
            if (Program.Testing) return File.ReadAllText(Path.Combine(Feed ?? throw new Exception("No feed"), test));
            using (var stop = new CancellationTokenSource(TimeSpan.FromSeconds(15)))
            using (var r = Installer.Http.GetAsync(url, stop.Token).GetAwaiter().GetResult())
            {
                if ((int)r.StatusCode == 404) throw new Exception("GitHub has no public project there.");
                if ((int)r.StatusCode == 403 || (int)r.StatusCode == 429) throw new Exception("GitHub allows only so many questions an hour. Try again later.");
                r.EnsureSuccessStatusCode();
                return r.Content.ReadAsStringAsync().GetAwaiter().GetResult();
            }
        }

        // owner/name out of a link or the bare name, else null
        public static string RepoFrom(string text)
        {
            var m = Regex.Match((text ?? "").Trim(), @"^(?:(?:https?://)?(?:www\.)?github\.com/)?([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))/([A-Za-z0-9._-]{1,100})(?:[/?#].*)?$", RegexOptions.IgnoreCase);
            return m.Success && m.Groups[2].Value.Trim('.').Length > 0 ? m.Groups[1].Value + "/" + Regex.Replace(m.Groups[2].Value, "\\.git$", "") : null;
        }

        public static List<Release> Read(string json) => Json.List(Json.Parse(json)).Where(r => Json.Get(r, "draft") as bool? != true).Select(r => new Release
        {
            Tag = Json.Str(r, "tag_name"), Title = Json.Str(r, "name").Length > 0 ? Json.Str(r, "name") : Json.Str(r, "tag_name"), Notes = Json.Str(r, "body"), Page = Json.Str(r, "html_url"), Early = Json.Get(r, "prerelease") as bool? == true,
            Date = DateTime.TryParse(Json.Str(r, "published_at"), null, System.Globalization.DateTimeStyles.AdjustToUniversal, out var d) ? d.ToLocalTime() : default,
            Files = Json.List(Json.Get(r, "assets")).Select(a => new Asset { Name = Json.Str(a, "name"), Url = Json.Str(a, "browser_download_url"), Size = (long)Json.Num(a, "size"), Downloads = (long)Json.Num(a, "download_count"), Sha = Json.Str(a, "digest").StartsWith("sha256:") ? Json.Str(a, "digest").Substring(7) : null }).ToList(),
        }).ToList();

        public static string Raw(string repo) => Get("https://api.github.com/repos/" + repo + "/releases?per_page=10", "releases-" + repo.Replace('/', '-') + ".json");
        public static List<Release> Of(string repo) => Read(Raw(repo));

        // The name of the newest release, from where github.com sends a browser. Unlike GitHub's other answers it is never an
        // old copy and doesn't count towards the hourly limit. null: no release, or no connection.
        static readonly HttpClient still = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(10) };
        public static string Latest(string repo)
        {
            if (Program.Testing) return null;
            try
            {
                using (var ask = new HttpRequestMessage(HttpMethod.Head, "https://github.com/" + repo + "/releases/latest"))
                {
                    ask.Headers.UserAgent.ParseAdd("BeamNG-Performance-Suite-Setup/" + Util.AppVersion);
                    using (var r = still.SendAsync(ask).GetAwaiter().GetResult()) return TagFrom(r.Headers.Location?.ToString());
                }
            }
            catch (Exception) { return null; }
        }
        public static string TagFrom(string link) { var m = Regex.Match(link ?? "", "/releases/tag/([^/?#]+)$"); return m.Success ? Uri.UnescapeDataString(m.Groups[1].Value) : null; }

        // The project's list can grow without a new version of the hub.
        public static List<Project> Projects(Game g)
        {
            var all = new List<Project>();
            try
            {
                foreach (var m in Json.List(Json.Get(Json.Parse(Get("https://raw.githubusercontent.com/" + Own + "/main/hub/catalog.json", "catalog.json")), "mods")))
                    if (RepoFrom(Json.Str(m, "repo")) is string r) all.Add(new Project { Repo = r, Name = Json.Str(m, "name"), About = Json.Str(m, "about") });
            }
            catch (Exception) { }   // without it the user's own still show
            foreach (var r in new HubNotes(g).Names("follow").Where(r => all.All(p => !p.Repo.Is(r)))) all.Add(new Project { Repo = r, Name = r.Split('/')[1], About = "Added by you", Mine = true });
            return all;
        }

        public static void Follow(Game g, string repo, bool on)
        {
            var n = new HubNotes(g);
            n.All["follow"] = n.Names("follow").Where(r => !r.Is(repo)).Concat(on ? new[] { repo } : new string[0]).ToArray();
            n.Save();
        }

        // The release the installed mod came from, null when it isn't there any more.
        public static string Installed(Game g, string repo)
        {
            var got = Json.Sub(new HubNotes(g).Part("got"), repo.ToLowerInvariant());
            return got != null && Json.List(Json.Get(got, "files")).OfType<string>().Any(f => File.Exists(g.InUser(f))) ? Json.Str(got, "tag") : null;
        }

        static Dictionary<string, object> Got(Game g, string repo) => Json.Sub(new HubNotes(g).Part("got"), repo.ToLowerInvariant());
        static IEnumerable<Asset> Zips(Release r) => r.Files.Where(a => a.Name.EndsWith(".zip", StringComparison.OrdinalIgnoreCase));

        // The zip of a release that follows the installed one: the only one, or the one whose name differs in digits at most.
        public static Asset Zip(Game g, string repo, Release r)
        {
            var zips = Zips(r).ToList(); var had = Json.Str(Got(g, repo), "asset");
            string Bare(string n) => Regex.Replace(n.ToLowerInvariant(), "[0-9._ -]+", "");
            if (zips.Count <= 1) return zips.FirstOrDefault();
            var same = zips.Where(a => Bare(a.Name) == Bare(had)).ToList();
            return zips.FirstOrDefault(a => a.Name.Is(had)) ?? (same.Count == 1 ? same[0] : null);
        }

        // Another release than the installed one, or the same with its file replaced.
        public static bool Outdated(Game g, string repo, Release r)
        {
            var got = Got(g, repo);
            if (got == null || !Zips(r).Any()) return false;
            if (Json.Str(got, "tag") != r.Tag) return true;
            var sha = Zip(g, repo, r)?.Sha; var had = Json.Str(got, "sha");
            return sha != null && had.Length > 0 && !had.Is(sha);
        }

        // Downloads a release's file and checks it. The caller deletes it.
        public static string Fetch(Asset a, IUi ui, CancellationToken cancel)
        {
            if (a.Size > 8L << 30) throw new Exception(a.Name + " is larger than 8 GB.");
            var file = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName() + ".zip");
            try
            {
                if (Program.Testing) File.Copy(Path.Combine(Feed, a.Name), file);
                else
                    using (var resp = Installer.Http.GetAsync(a.Url, HttpCompletionOption.ResponseHeadersRead, cancel).GetAwaiter().GetResult())
                    {
                        resp.EnsureSuccessStatusCode();
                        using (var from = resp.Content.ReadAsStreamAsync().GetAwaiter().GetResult()) using (var to = File.Create(file))
                        {
                            var b = new byte[1 << 18]; long sum = 0; int n;
                            while ((n = from.ReadAsync(b, 0, b.Length, cancel).GetAwaiter().GetResult()) > 0)
                            {
                                to.Write(b, 0, n); sum += n;
                                if (a.Size > 0) ui.Step((int)Math.Min(95, 95 * sum / a.Size), "Downloading " + a.Name + ", " + (sum >> 20) + " of " + Math.Max(1, a.Size >> 20) + " MB");
                            }
                        }
                    }
                if (a.Size > 0 && new FileInfo(file).Length != a.Size) throw new Exception("The download of " + a.Name + " stopped early. Try again.");
                if (a.Sha != null && !Util.Sha(file).Is(a.Sha)) throw new Exception(a.Name + " doesn't match GitHub's checksum, so it wasn't added.");
                return file;
            }
            catch (Exception) { File.Delete(file); throw; }
        }

        public static List<string> Install(Game g, string repo, Release r, Asset a, IUi ui, CancellationToken cancel)
        {
            var file = Fetch(a, ui, cancel);
            try
            {
                // Under the name the last version has: file names often carry the version, and the game would see a second mod.
                var last = Json.List(Json.Get(Got(g, repo), "files")).OfType<string>().Where(f => File.Exists(g.InUser(f))).ToList();
                var added = Mods.Add(g, file, last.Count == 1 ? Path.GetFileName(last[0]) : a.Name);
                foreach (var m in added.Select(f => new Mod { File = f }).Where(m => Mods.Shared(g, m)))
                    try { Mods.Share(g, m, true); } catch (Exception e) { ui.Log("The copy on your server wasn't replaced: " + e.Message); }
                var notes = new HubNotes(g);
                notes.Part("got")[repo.ToLowerInvariant()] = new Dictionary<string, object> { { "tag", r.Tag }, { "asset", a.Name }, { "sha", a.Sha ?? "" }, { "files", added.Select(f => f.Substring(g.User.TrimEnd('\\').Length + 1)).ToArray() } };
                notes.Save();
                ui.Log("Added " + string.Join(", ", added.Select(Path.GetFileName)) + " from " + repo + " " + r.Tag);
                ui.Step(100, "Done");
                return added;
            }
            finally { File.Delete(file); }
        }

        // The game's own news, from Steam's public feed: title, address and date.
        public static List<string[]> News(string json) => Json.List(Json.Get(Json.Get(Json.Parse(json), "appnews"), "newsitems")).Where(n => Json.Str(n, "url").StartsWith("https://")).Select(n => new[] { Json.Str(n, "title"), Json.Str(n, "url"),
            new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc).AddSeconds(Json.Num(n, "date")).ToLocalTime().ToString("d MMMM") }).ToList();
        public static List<string[]> News() { try { return News(Get("https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=284160&count=4&maxlength=1&feeds=steam_community_announcements&format=json", "news.json")); } catch (Exception) { return new List<string[]>(); } }
    }
}
