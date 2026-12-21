using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace PerfSuite.Setup
{
    static class Util
    {
        public static readonly Encoding Utf8 = new UTF8Encoding(false);

        public static Version AppVersion { get { var v = Assembly.GetExecutingAssembly().GetName().Version; return new Version(v.Major, v.Minor, v.Build); } }

        public static string Sha(string file) { using (var s = Open(file)) return Sha(s); }
        public static string Sha(Stream s) { using (var h = SHA256.Create()) return BitConverter.ToString(h.ComputeHash(s)).Replace("-", ""); }
        public static FileStream Open(string file) => new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);

        public static Stream Resource(string name) =>
            Assembly.GetExecutingAssembly().GetManifestResourceStream(name) ?? throw new Exception("This setup file is damaged (" + name + " is missing). Download it again.");

        public static List<string[]> Table(string name)
        {
            using (var r = new StreamReader(Resource("data/" + name)))
                return r.ReadToEnd().Split('\n').Select(l => l.Trim()).Where(l => l.Length > 0 && l[0] != '#').Select(l => l.Split('|')).ToList();
        }

        public static string FindFile(string root, string name)
        {
            try { return Directory.EnumerateFiles(root, name, SearchOption.AllDirectories).FirstOrDefault(); }
            catch (Exception) { return null; }
        }

        public static bool Has(this string s, string part) => s != null && s.IndexOf(part, StringComparison.OrdinalIgnoreCase) >= 0;
        public static bool Is(this string s, string other) => string.Equals(s, other, StringComparison.OrdinalIgnoreCase);
    }

    // What this setup did to one game folder, so Uninstall can take it back. One line each:
    //   file|<path in Bin64>|<SHA-256, or * for files that change while playing>     user|<path in the user folder>|<SHA-256>
    //   backup|<file or user>|<path>|<path of the original, in PerfSuiteBackup>      setting|<key>|<old JSON value, empty if none>|<ours>
    class Manifest
    {
        public const string Name = "BNGPerfSuite.manifest.txt";
        readonly string path;
        public readonly List<string[]> Items = new List<string[]>();
        public bool Existed { get; }

        public Manifest(string bin64)
        {
            path = Path.Combine(bin64, Name);
            Existed = File.Exists(path);
            if (Existed) Items = File.ReadAllLines(path).Where(l => l.Length > 0 && l[0] != '#').Select(l => l.Split('|')).ToList();
        }

        public string[] Find(string kind, string key) => Items.FirstOrDefault(i => i[0] == kind && i[1].Is(key));
        public string[] Backup(string root, string rel) => Items.FirstOrDefault(i => i[0] == "backup" && i[1] == root && i[2].Is(rel));
        public void Set(string kind, string key, params string[] rest)
        {
            Items.RemoveAll(i => i[0] == kind && i[1].Is(key));
            Items.Add(new[] { kind, key }.Concat(rest).ToArray());
        }
        public void Remove(string kind, string key) => Items.RemoveAll(i => i[0] == kind && i[1].Is(key));
        public void Save() => File.WriteAllLines(path, new[] { "# Written by BeamNG Performance Suite Setup. Uninstall needs it." }.Concat(Items.Select(i => string.Join("|", i))), Util.Utf8);
        public void Delete() { if (File.Exists(path)) File.Delete(path); }
    }

    static class Ini
    {
        static int Section(List<string> lines, string section) => lines.FindIndex(l => l.Trim().Is("[" + section + "]"));
        static int End(List<string> lines, int start) { var e = lines.FindIndex(start + 1, l => l.TrimStart().StartsWith("[")); return e < 0 ? lines.Count : e; }

        static int Find(List<string> lines, string section, string key)
        {
            var s = Section(lines, section);
            if (s < 0) return -1;
            for (int i = s + 1, e = End(lines, s); i < e; i++)
            {
                var eq = lines[i].IndexOf('=');
                if (eq > 0 && lines[i].Substring(0, eq).Trim().Is(key)) return i;
            }
            return -1;
        }

        public static string Get(List<string> lines, string section, string key)
        {
            var i = Find(lines, section, key);
            return i < 0 ? null : lines[i].Substring(lines[i].IndexOf('=') + 1).Trim();
        }

        public static void Set(List<string> lines, string section, string key, string value)
        {
            var i = Find(lines, section, key);
            if (i >= 0) { lines[i] = key + "=" + value; return; }
            var s = Section(lines, section);
            if (s < 0)
            {
                if (lines.Count > 0 && lines[lines.Count - 1].Trim().Length > 0) lines.Add("");
                lines.Add("[" + section + "]");
                s = lines.Count - 1;
            }
            var e = End(lines, s);
            while (e > s + 1 && lines[e - 1].Trim().Length == 0) e--;
            lines.Insert(e, key + "=" + value);
        }

        public static List<string> Read(string file) => File.Exists(file) ? File.ReadAllLines(file).ToList() : new List<string>();
    }

    // Changes single top-level values in BeamNG's settings.json and leaves every other byte as it was.
    static class FlatJson
    {
        static Match Find(string json, string key) => Regex.Match(json, "(\"" + Regex.Escape(key) + "\"\\s*:\\s*)(\"(?:[^\"\\\\]|\\\\.)*\"|[^,}\\s]+)");

        public static string Get(string json, string key) { var m = Find(json, key); return m.Success ? m.Groups[2].Value : null; }

        public static string Set(string json, string key, string value)
        {
            var m = Find(json, key);
            if (m.Success) return json.Substring(0, m.Groups[2].Index) + value + json.Substring(m.Index + m.Length);
            var open = json.IndexOf('{');
            if (open < 0) return "{\n  \"" + key + "\":" + value + "\n}";
            var empty = json.Substring(open + 1).Trim() == "}";
            return json.Substring(0, open + 1) + "\n  \"" + key + "\":" + value + (empty ? "\n" : ",") + json.Substring(open + 1);
        }

        public static string Remove(string json, string key)
        {
            var name = "\"" + Regex.Escape(key) + "\"\\s*:\\s*(?:\"(?:[^\"\\\\]|\\\\.)*\"|[^,}\\s]+)";
            var after = Regex.Match(json, "\\s*" + name + "\\s*,");
            var m = after.Success ? after : Regex.Match(json, ",?\\s*" + name);
            return m.Success ? json.Remove(m.Index, m.Length) : json;
        }
    }
}
