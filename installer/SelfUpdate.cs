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

        // The newest release when it is newer than this setup, else null. Also null without a connection.
        public static Version Check()
        {
            try
            {
                var t = Installer.Http.GetStringAsync("https://api.github.com/repos/" + Repo + "/releases/latest");
                return t.Wait(8000) ? Newer(t.Result, Util.AppVersion) : null;
            }
            catch (Exception) { return null; }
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

        // Downloads the new setup, puts it where this one is, and starts it. The caller closes this one.
        public static void Run(Version v, string args)
        {
            var from = "https://github.com/" + Repo + "/releases/download/v" + v + "/";
            var sha = ShaFrom(Installer.Http.GetStringAsync(from + "SHA256.txt").GetAwaiter().GetResult()) ?? throw new Exception("The new version has no checksum, so it wasn't used.");
            var bytes = Installer.Http.GetByteArrayAsync(from + File_).GetAwaiter().GetResult();
            using (var s = new MemoryStream(bytes)) if (Util.Sha(s) != sha) throw new Exception("The new version's download is damaged. Try again.");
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
