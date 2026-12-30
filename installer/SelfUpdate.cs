using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Text.RegularExpressions;

namespace PerfSuite.Setup
{
    // Replaces this setup with the newest one from the GitHub releases, checked against the SHA-256 published with it.
    static class SelfUpdate
    {
        const string Repo = "kylemcgilvrey-star/beamng-perfsuite", File_ = "BeamNG-Performance-Suite-Setup.exe";
        static string Me => Assembly.GetExecutingAssembly().Location;
        static string Old => Me + ".old";

        // The automatic tests put a made-up release in a folder.
        static string Feed => Program.Testing ? Environment.GetEnvironmentVariable("PERFSUITE_TEST_FEED") : null;

        // The newest release when it is newer than this setup, else null. Also null without a connection.
        public static Version Check()
        {
            try
            {
                if (Feed != null) return Newer(File.ReadAllText(Path.Combine(Feed, "latest.json")), Util.AppVersion);
                var t = Installer.Http.GetStringAsync("https://api.github.com/repos/" + Repo + "/releases/latest");
                if (t.Wait(8000)) return Newer(t.Result, Util.AppVersion);
            }
            catch (Exception) { }
            // GitHub answers only so many questions an hour, and the open hub asks many. Its page for the newest release has no such limit.
            return Feed != null ? null : Newer("\"tag_name\":\"" + Releases.Latest(Releases.Own) + "\"", Util.AppVersion);
        }

        public static Version Newer(string json, Version than)
        {
            var m = Regex.Match(json, "\"tag_name\"\\s*:\\s*\"v(\\d+\\.\\d+\\.\\d+)\"");
            return m.Success && new Version(m.Groups[1].Value) > than ? new Version(m.Groups[1].Value) : null;
        }

        public static string ShaFrom(string list)
        {
            var m = Regex.Match(list, "\\b([0-9A-Fa-f]{64})\\b\\s+\\*?" + Regex.Escape(File_));
            return m.Success ? m.Groups[1].Value.ToUpperInvariant() : null;
        }

        // The new setup, checked against its published checksum.
        public static byte[] Download(Version v)
        {
            var from = "https://github.com/" + Repo + "/releases/download/v" + v + "/";
            var sha = ShaFrom(Feed != null ? File.ReadAllText(Path.Combine(Feed, "SHA256.txt")) : Installer.Http.GetStringAsync(from + "SHA256.txt").GetAwaiter().GetResult()) ?? throw new Exception("The new version has no checksum, so it wasn't used.");
            var bytes = Feed != null ? File.ReadAllBytes(Path.Combine(Feed, File_)) : Installer.Http.GetByteArrayAsync(from + File_).GetAwaiter().GetResult();
            using (var s = new MemoryStream(bytes)) if (Util.Sha(s) != sha) throw new Exception("The new version's download is damaged. Try again.");
            return bytes;
        }

        // Puts the new setup where this one is, and starts it. The caller closes this one.
        public static void Run(Version v, string args) => Start(v, Download(v), args);

        public static void Start(Version v, byte[] bytes, string args)
        {
            var target = Me;
            try
            {
                // Windows lets a running program be renamed, but not overwritten.
                File.Delete(Old);
                File.WriteAllBytes(Me + ".new", bytes);
                File.Move(Me, Old);
                File.Move(Me + ".new", Me);
            }
            catch (Exception e) when (e is IOException || e is UnauthorizedAccessException)
            {
                if (!File.Exists(Me) && File.Exists(Old)) File.Move(Old, Me);
                target = Path.Combine(Path.GetTempPath(), "PerfSuite-" + v + "-Setup.exe");
                File.WriteAllBytes(target, bytes);
            }
            Process.Start(new ProcessStartInfo(target, args) { UseShellExecute = true });
        }

        public static void Tidy() { try { File.Delete(Old); } catch (Exception) { } }
    }
}
