using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.RegularExpressions;

namespace PerfSuite.Setup
{
    // One mod in the game's mods folder.
    class Mod
    {
        public string Key;      // the game's name for it in db.json
        public string File, Rel;
        public string Id = "", Title, Author = "", Version = "", About = "", Kind = "Other";
        public long Size;
        public DateTime Changed;
        public bool? Active;    // null: the game hasn't seen it yet
        public bool Suite;      // part of the suite or Zip's DLSS 5. Setup looks after those
        public bool Folder;     // unpacked
        public byte[] Icon;
    }

    // The game's mods: what is there, on and off, adding, removing, and sets of them. Only touched while the game is closed,
    // because the game writes its own list when it ends.
    static class Mods
    {
        static readonly string[] Roots = { "vehicles", "levels", "lua", "ui", "art", "scripts", "mod_info", "gameplay", "campaigns", "assets", "shaders", "flowEditor", "trackEditor", "renderer", "core", "protected" };
        static readonly string[] Programs = { ".exe", ".dll", ".bat", ".cmd", ".ps1", ".msi", ".scr", ".vbs", ".com", ".asi", ".addon64" };
        static string Folder(Game g) => g.InUser("mods");
        static string Db(Game g) => g.InUser(@"mods\db.json");

        // The rule of the game's mod manager: the path in lower case without folders it knows, slashes and .zip.
        public static string KeyOf(string rel)
        {
            var k = rel.Replace('\\', '/').ToLowerInvariant();
            foreach (var f in new[] { "repo/", "unpacked/" }) k = k.Replace(f, "");
            return Regex.Replace(k.Replace("/", ""), "\\.zip$", "");
        }

        public static List<Mod> List(Game g)
        {
            var all = new List<Mod>();
            var root = Folder(g);
            if (!Directory.Exists(root)) return all;
            var known = Json.Sub(Json.File_(Db(g)), "mods") ?? new Dictionary<string, object>();
            var on = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
            foreach (var m in known) if (Json.Get(m.Value, "active") is bool b) on[m.Key] = b;
            var paths = new List<(string, bool)>();
            Mod Read(string path, bool folder)
            {
                var rel = path.Substring(root.Length + 1);
                Mod m;
                try { m = Look(path, folder); }
                catch (Exception) { m = new Mod { Title = Path.GetFileNameWithoutExtension(path), Kind = "Damaged", About = "The file can't be read. Download it again" }; }
                m.File = path; m.Rel = rel; m.Folder = folder; m.Key = KeyOf(rel);
                m.Active = on.TryGetValue(m.Key, out var a) ? a : (bool?)null;
                m.Suite = BeamMp.Mods.Any(n => m.Key.Is(n)) || Dlss5.IsMod(Path.GetFileName(path));
                return m;
            }
            // What BeamMP gets from a server is its own business.
            foreach (var f in Directory.GetFiles(root, "*.zip", SearchOption.AllDirectories))
            {
                var rel = f.Substring(root.Length + 1);
                if (!rel.StartsWith("multiplayer\\", StringComparison.OrdinalIgnoreCase) && !rel.StartsWith("unpacked\\", StringComparison.OrdinalIgnoreCase)) paths.Add((f, false));
            }
            var unpacked = Path.Combine(root, "unpacked");
            if (Directory.Exists(unpacked)) foreach (var d in Directory.GetDirectories(unpacked)) paths.Add((d, true));
            all.AddRange(paths.AsParallel().WithDegreeOfParallelism(4).Select(p => Read(p.Item1, p.Item2)));   // the first look opens every zip
            return all.OrderBy(m => m.Suite ? 0 : 1).ThenBy(m => m.Title, StringComparer.OrdinalIgnoreCase).ToList();
        }

        // ---------------------------------------------------------------- what a file says about itself

        static readonly ConcurrentDictionary<string, Mod> seen = new ConcurrentDictionary<string, Mod>();

        static Mod Look(string path, bool folder)
        {
            var changed = folder ? Directory.GetLastWriteTimeUtc(path) : File.GetLastWriteTimeUtc(path);
            var size = folder ? 0 : new FileInfo(path).Length;
            var m = seen.GetOrAdd(path + "|" + changed.Ticks + "|" + size, k =>
            {
                if (!folder) using (var z = ZipFile.OpenRead(path)) return Describe(z.Entries.Select(e => e.FullName.Replace('\\', '/')).ToList(), n => Bytes(z, n));
                var names = Directory.EnumerateFiles(path, "*", SearchOption.AllDirectories).Take(20000).Select(f => f.Substring(path.Length + 1).Replace('\\', '/')).ToList();
                return Describe(names, n => { var f = Path.Combine(path, n.Replace('/', '\\')); return new FileInfo(f).Length < 4 << 20 ? File.ReadAllBytes(f) : null; });
            });
            m = (Mod)Clone(m);
            m.Title = m.Title ?? Path.GetFileNameWithoutExtension(path);
            m.Changed = changed.ToLocalTime(); m.Size = size;
            return m;
        }
        static Mod Clone(Mod m) => new Mod { Id = m.Id, Title = m.Title, Author = m.Author, Version = m.Version, About = m.About, Kind = m.Kind, Icon = m.Icon };

        static byte[] Bytes(ZipArchive z, string name)
        {
            var e = z.Entries.FirstOrDefault(x => x.FullName.Replace('\\', '/') == name);
            if (e == null || e.Length > 4 << 20) return null;
            using (var s = e.Open()) using (var o = new MemoryStream()) { s.CopyTo(o); return o.ToArray(); }
        }

        // By pattern instead of a JSON reader: many mods have commas or comments the game accepts and a strict reader doesn't.
        static string Said(string json, params string[] keys)
        {
            foreach (var k in keys)
            {
                var m = Regex.Match(json, "\"" + k + "\"\\s*:\\s*\"((?:[^\"\\\\]|\\\\.)*)\"");
                if (m.Success && m.Groups[1].Value.Trim().Length > 0) return Regex.Replace(m.Groups[1].Value.Replace("\\\"", "\"").Replace("\\/", "/").Replace("\\n", " "), "\\s+", " ").Trim();
            }
            return "";
        }

        static Mod Describe(List<string> names, Func<string, byte[]> read)
        {
            string First(string pattern) => names.FirstOrDefault(n => Regex.IsMatch(n, pattern, RegexOptions.IgnoreCase));
            string Read(string n) { var b = n == null ? null : read(n); return b == null ? "" : System.Text.Encoding.UTF8.GetString(b); }
            var m = new Mod { Kind = First("^levels/[^/]+/") != null ? "Map" : First("^vehicles/[^/]+/") != null ? "Vehicle" : First("^art/sound/.*sfxBlend2D\\.json$") != null ? "Sound" : First("^(lua|ui|scripts)/") != null ? "Script" : "Other" };
            var info = First("^mod_info/[^/]+/info\\.json$");
            if (info != null)
            {
                var t = Read(info);
                m.Id = info.Split('/')[1];
                m.Title = Said(t, "title", "name"); m.Author = Said(t, "username", "author"); m.Version = Said(t, "version_string"); m.About = Said(t, "tag_line");
                var icon = First("^mod_info/[^/]+/icon\\.(jpg|jpeg|png)$");
                if (icon != null) m.Icon = read(icon);
            }
            if (string.IsNullOrEmpty(m.Title))
            {
                var t = Read(First(m.Kind == "Map" ? "^levels/[^/]+/info\\.json$" : "^vehicles/[^/]+/info\\.json$"));
                m.Title = m.Kind == "Map" ? Said(t, "title") : (Said(t, "Brand") + " " + Said(t, "Name")).Trim();
                if (m.Title.Length == 0 || m.Title.StartsWith("levels.")) m.Title = null;   // the file's name then
                if (m.Author.Length == 0) m.Author = Said(t, "Author", "authors");
            }
            return m;
        }

        // ---------------------------------------------------------------- on and off

        static void Closed() { if (Game.Running && !Program.Testing) throw new Exception("Close BeamNG first. It writes its list of mods when it ends."); }

        // Changes nothing but the words true and false of these mods, and checks that before writing.
        public static void Switch(Game g, Dictionary<string, bool> want)
        {
            Closed();
            if (want.Count == 0) return;
            var before = File.ReadAllText(Db(g));
            var after = want.Aggregate(before, (json, w) => BeamMp.Activate(json, w.Key, w.Value));
            if (after == before) return;
            Dictionary<string, bool> States(string json) => (Json.Sub(Json.Object(json), "mods") ?? throw new Exception("The game's list of mods can't be read. Start and close BeamNG once.")).Where(m => Json.Get(m.Value, "active") is bool).ToDictionary(m => m.Key, m => (bool)Json.Get(m.Value, "active"));
            var a = States(before); var b = States(after);
            if (a.Count != b.Count || a.Any(m => b[m.Key] != (want.Where(w => w.Key.Is(m.Key)).Select(w => (bool?)w.Value).FirstOrDefault() ?? m.Value))) throw new Exception("The game's list of mods looks different than expected, so it wasn't changed. Use the game's own Mod Manager.");
            Json.Save(Db(g), after);
        }

        public const string Before = "Before the last change";

        // Exactly these mods on. The suite's own stay as they are.
        public static void UseSet(Game g, IEnumerable<string> keys)
        {
            var mods = List(g).Where(m => !m.Suite && m.Active != null).ToList();
            var on = new HashSet<string>(keys, StringComparer.OrdinalIgnoreCase);
            SaveSet(g, Before);
            Switch(g, mods.Where(m => m.Active != on.Contains(m.Key)).ToDictionary(m => m.Key, m => on.Contains(m.Key)));
        }
        public static void SaveSet(Game g, string name)
        {
            var n = new HubNotes(g);
            n.Part("sets")[name] = List(g).Where(m => !m.Suite && m.Active == true).Select(m => m.Key).ToArray();
            n.Save();
        }

        // ---------------------------------------------------------------- adding and removing

        // What a zip is: "" for a mod, "in" for a mod inside a folder, "zips" for a zip of mods, else why it can't be added.
        static string Judge(ZipArchive z, out string inside)
        {
            inside = null;
            var names = z.Entries.Select(e => e.FullName.Replace('\\', '/')).ToList();
            if (names.Any(n => n.StartsWith("/") || n.Split('/').Contains("..") || n.Contains(":"))) return "It has files that would land outside the mod. It wasn't added.";
            if (names.Any(n => Programs.Contains(Path.GetExtension(n).ToLowerInvariant()))) return "It has programs in it. Ordinary BeamNG mods don't, so the hub doesn't add it. Follow its author's instructions if you trust it.";
            bool Rooted(string prefix) => names.Any(n => n.StartsWith(prefix) && n.Length > prefix.Length && Roots.Any(r => n.Substring(prefix.Length).StartsWith(r + "/", StringComparison.OrdinalIgnoreCase)));
            if (Rooted("")) return "";
            foreach (var n in names.OrderBy(n => n.Count(c => c == '/')))
                for (int i = n.IndexOf('/'); i > 0; i = n.IndexOf('/', i + 1))
                    if (Rooted(n.Substring(0, i + 1))) { inside = n.Substring(0, i + 1); return "in"; }
            return names.Any(n => n.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)) ? "zips" : "It isn't a BeamNG mod: there are no vehicles, levels, lua or ui in it.";
        }

        static string CleanName(string file)
        {
            var n = Regex.Replace(Path.GetFileNameWithoutExtension(file), @"\s*\(\d+\)$", "");
            n = Regex.Replace(n, "[^\\w .+\\-()\\[\\]]", "_").Trim(' ', '.');
            return (n.Length == 0 ? "mod" : n) + ".zip";
        }

        // Adds a downloaded zip. An older version of the same mod makes room and goes to the Recycle Bin. Returns the new files.
        public static List<string> Add(Game g, string zip, string name = null, int depth = 0)
        {
            Closed();
            if (!Path.GetExtension(zip).Is(".zip")) throw new Exception(Path.GetFileName(zip) + " isn't a zip. If it's a .rar or .7z, unpack it and add the zip inside.");
            name = CleanName(name ?? zip);
            if (BeamMp.Mods.Contains(KeyOf(name)) || Dlss5.IsMod(name)) throw new Exception(name + " belongs to the suite. Use Setup for it.");
            var target = Path.Combine(Folder(g), name);
            var tmp = Path.Combine(Folder(g), "adding.hub.tmp");
            Directory.CreateDirectory(Folder(g));
            Mod mod;
            try
            {
                using (var z = Open(zip))
                {
                    var what = Judge(z, out var inside);
                    if (what == "zips")
                    {
                        if (depth > 1) throw new Exception(name + " has zips in zips in zips. Unpack it yourself.");
                        var done = new List<string>(); string why = null;
                        foreach (var e in z.Entries.Where(e => e.FullName.EndsWith(".zip", StringComparison.OrdinalIgnoreCase)))
                        {
                            var one = Path.Combine(Path.GetTempPath(), Path.GetRandomFileName() + ".zip");
                            try { e.ExtractToFile(one); done.AddRange(Add(g, one, e.Name, depth + 1)); } catch (Exception x) { why = x.Message; } finally { File.Delete(one); }
                        }
                        return done.Count > 0 ? done : throw new Exception(why);
                    }
                    if (what != "" && what != "in") throw new Exception(name + ": " + what);
                    if (inside == null) File.Copy(zip, tmp, true);
                    else
                        using (var o = ZipFile.Open(Fresh(tmp), ZipArchiveMode.Create))
                            foreach (var e in z.Entries.Where(e => e.Name.Length > 0 && e.FullName.Replace('\\', '/').StartsWith(inside)))
                                using (var from = e.Open()) using (var to = o.CreateEntry(e.FullName.Replace('\\', '/').Substring(inside.Length)).Open()) from.CopyTo(to);
                }
                mod = Look(tmp, false);
                // The same mod under another file name: the new one takes its place and its name, so it stays on or off.
                var same = List(g).FirstOrDefault(m => !m.Folder && !m.Suite && (m.Rel.Is(name) || (mod.Id.Length > 0 && m.Id.Is(mod.Id))));
                if (same != null) { target = same.File; if (Util.Sha(target) == Util.Sha(tmp)) return new List<string> { target }; Bin(target); }
                File.Move(tmp, target);
            }
            finally { File.Delete(tmp); }
            return new List<string> { target };
        }
        static string Fresh(string f) { File.Delete(f); return f; }
        static ZipArchive Open(string zip) { try { return ZipFile.OpenRead(zip); } catch (InvalidDataException) { throw new Exception(Path.GetFileName(zip) + " is damaged or not finished. Download it again."); } }

        static void Bin(string file)
        {
            if (Program.Testing) File.Delete(file);
            else Microsoft.VisualBasic.FileIO.FileSystem.DeleteFile(file, Microsoft.VisualBasic.FileIO.UIOption.OnlyErrorDialogs, Microsoft.VisualBasic.FileIO.RecycleOption.SendToRecycleBin);
        }

        public static void Remove(Mod m)
        {
            Closed();
            if (m.Suite || m.Folder) throw new Exception(m.Suite ? "That belongs to the suite. Use Setup to remove it." : "It's an unpacked mod you may be working on. Delete its folder yourself.");
            Bin(m.File);
        }

        // Finished downloads of the last two weeks that are mods and aren't in the game yet.
        static readonly ConcurrentDictionary<string, bool> judged = new ConcurrentDictionary<string, bool>();
        public static List<FileInfo> Downloaded(Game g, string folder)
        {
            if (!Directory.Exists(folder)) return new List<FileInfo>();
            var have = Directory.Exists(Folder(g)) ? new HashSet<long>(Directory.GetFiles(Folder(g), "*.zip", SearchOption.AllDirectories).Select(f => new FileInfo(f).Length)) : new HashSet<long>();
            return new DirectoryInfo(folder).GetFiles("*.zip").Where(f => f.LastWriteTime > DateTime.Now.AddDays(-14) && !have.Contains(f.Length) && !Dlss5.IsMod(f.Name)).OrderByDescending(f => f.LastWriteTime).Take(30)
                .Where(f => judged.GetOrAdd(f.FullName + "|" + f.LastWriteTimeUtc.Ticks + "|" + f.Length, k =>
                {
                    try { using (var z = ZipFile.OpenRead(f.FullName)) return new[] { "", "in", "zips" }.Contains(Judge(z, out _)); } catch (Exception) { return false; }
                })).ToList();
        }

        // ---------------------------------------------------------------- the user's own BeamMP server

        static string OnServer(Game g, Mod m) { var to = BeamMp.Server(g); return to == null ? null : Path.Combine(to, Path.GetFileName(m.File)); }
        public static bool Shared(Game g, Mod m) { var f = OnServer(g, m); return f != null && File.Exists(f); }
        public static void Share(Game g, Mod m, bool on)
        {
            var f = OnServer(g, m) ?? throw new Exception("Pick your server first, under Multiplayer.");
            if (on) { Directory.CreateDirectory(Path.GetDirectoryName(f)); File.Copy(m.File, f, true); File.SetLastWriteTimeUtc(f, DateTime.UtcNow); }
            else File.Delete(f);
        }
    }
}
