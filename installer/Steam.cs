using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

namespace PerfSuite.Setup
{
    // Gets the one ~1 MB file from THE FINALS (free on Steam) with DepotDownloader. The user signs in by scanning a QR code
    // with the Steam app; setup never sees a password.
    static class Steam
    {
        const string Tool = "https://github.com/SteamRE/DepotDownloader/releases/download/DepotDownloader_3.4.0/DepotDownloader-windows-x64.zip";
        const string ToolSha = "41C9E9F0DF54B3AD02E67A11726756E5C73283BD7C2E1B04ACFA5AE4C2ED3767";

        public static string Download(Installer s, string dir, CancellationToken cancel)
        {
            s.Ui.Step(50, "Downloading the Steam helper");
            ZipFile.ExtractToDirectory(s.Fetch(Tool, ToolSha), dir);
            var exe = Util.FindFile(dir, "DepotDownloader.exe") ?? throw new Exception("The Steam helper's download has changed.");
            var list = Path.Combine(dir, "files.txt");
            File.WriteAllText(list, "regex:(?i).*nvngx_latewarp\\.dll$\n");
            var target = Path.Combine(dir, "game");
            var args = "-app 2073850 -qr -filelist \"" + list + "\" -dir \"" + target + "\"";
            s.Ui.Step(60, "Waiting for the QR code");
            string output;
            try
            {
                output = Run(s, exe, args, dir, cancel, out var shown);
                if (!shown) output = InWindow(s, exe, args, dir, cancel);
            }
            finally { s.Ui.ShowQr(null); }
            var file = Directory.Exists(target) ? Util.FindFile(target, Game.Latewarp) : null;
            if (file != null) return file;
            if (output.Has("not available from this account") || output.Has("No subscription"))
                throw new Exception("THE FINALS isn't in this Steam account's library. It's free: add it on its Steam page (no need to install it), then try again.");
            throw new Exception("Steam didn't send the file. Everything else is installed. Try again.");
        }

        static string Run(Installer s, string exe, string args, string dir, CancellationToken cancel, out bool shown)
        {
            var output = new StringBuilder();
            var qr = new List<string>();
            bool seen = false, signedIn = false;
            var info = new ProcessStartInfo(exe, args)
            {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = dir,
                RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = true,
                StandardOutputEncoding = Qr.Bytes, StandardErrorEncoding = Qr.Bytes,
            };
            using (var p = new Process { StartInfo = info })
            {
                void Show()
                {
                    var m = Qr.Parse(qr);
                    if (m == null) return;
                    seen = true;
                    s.Ui.ShowQr(m);
                    s.Ui.Step(65, "Waiting for you to scan the code");
                }
                DataReceivedEventHandler read = (o, e) =>
                {
                    if (e.Data == null) return;
                    var line = Regex.Replace(Qr.Decode(e.Data), "\u001B\\[[0-9;]*[A-Za-z]", "");
                    lock (qr)
                    {
                        output.AppendLine(line);
                        if (Qr.IsLine(line)) { qr.Add(line); return; }
                        if (qr.Count >= 8 && !signedIn) Show();
                        qr.Clear();
                        if (!seen || signedIn || !(line.StartsWith("Success") || line.Has("Logging") || line.StartsWith("Got "))) return;
                        signedIn = true;
                        s.Ui.ShowQr(null);
                        s.Ui.Step(75, "Signed in. Downloading the file");
                    }
                };
                p.OutputDataReceived += read;
                p.ErrorDataReceived += read;
                p.Start();
                p.BeginOutputReadLine();
                p.BeginErrorReadLine();
                var clock = Stopwatch.StartNew();
                while (!p.WaitForExit(250))
                {
                    lock (qr) if (!seen && qr.Count >= 8) Show();  // nothing follows the code until it's scanned
                    if (!cancel.IsCancellationRequested && clock.Elapsed.TotalSeconds < (seen || signedIn ? 360 : 40)) continue;
                    try { p.Kill(); p.WaitForExit(3000); } catch (Exception) { }
                    cancel.ThrowIfCancellationRequested();
                    break;
                }
                shown = seen || signedIn;
                lock (qr) return output.ToString();
            }
        }

        // When the code can't be read from the output, the helper shows it in its own window.
        static string InWindow(Installer s, string exe, string args, string dir, CancellationToken cancel)
        {
            s.Ui.Step(65, "Scan the code in the black window with the Steam app on your phone");
            using (var p = Process.Start(new ProcessStartInfo(exe, args) { UseShellExecute = true, WorkingDirectory = dir }))
                while (!p.WaitForExit(300))
                    if (cancel.IsCancellationRequested) { try { p.Kill(); } catch (Exception) { } cancel.ThrowIfCancellationRequested(); }
            return "";
        }
    }

    // Reads the QR code DepotDownloader prints: two characters per square, or half blocks with two squares per character.
    static class Qr
    {
        // The helper prints in whatever character set Windows gives it: mostly the old DOS one, where a block is one byte, or UTF-8, where
        // it is three. Read as plain bytes, both can be told apart. A set without blocks turns them into question marks.
        public static readonly Encoding Bytes = Encoding.GetEncoding(28591);
        public static string Decode(string raw)
        {
            var s = raw.Replace("\u00E2\u0096\u0088", "\u2588").Replace("\u00E2\u0096\u0080", "\u2580").Replace("\u00E2\u0096\u0084", "\u2584").Replace('\u00DB', '\u2588').Replace('\u00DF', '\u2580').Replace('\u00DC', '\u2584');
            return s.Trim().Length > 0 && s.All(c => c == ' ' || c == '?') ? s.Replace('?', '\u2588') : s;
        }

        public static bool IsLine(string line)
        {
            var t = line.TrimEnd();
            return t.Length >= 21 && t.Count(c => c != ' ') >= 4 && t.All(c => c == ' ' || (c >= '\u2580' && c <= '\u259F'));
        }

        public static bool[,] Parse(List<string> lines)
        {
            if (lines.Count == 0) return null;
            var half = lines.Any(l => l.IndexOfAny(new[] { '\u2580', '\u2584' }) >= 0);
            int width = lines.Max(l => l.Length), w = half ? width : (width + 1) / 2, h = half ? lines.Count * 2 : lines.Count;
            var ink = new bool[h, w];
            for (int y = 0; y < h; y++)
                for (int x = 0; x < w; x++)
                {
                    var line = lines[half ? y / 2 : y];
                    var at = half ? x : x * 2;
                    var c = at < line.Length ? line[at] : ' ';
                    ink[y, x] = c == '\u2588' || (half ? c == (y % 2 == 0 ? '\u2580' : '\u2584') : c != ' ');
                }
            return Crop(ink, true) ?? Crop(ink, false);
        }

        // Cuts the code out, with ink as its dark or its light squares, and keeps it only if its top left corner is a QR finder pattern.
        static bool[,] Crop(bool[,] ink, bool dark)
        {
            int h = ink.GetLength(0), w = ink.GetLength(1);
            int ax = w, ay = h, bx = -1, by = -1, x0 = w, y0 = h, x1 = -1, y1 = -1;
            for (int y = 0; y < h; y++)
                for (int x = 0; x < w; x++)
                    if (ink[y, x]) { ax = Math.Min(ax, x); ay = Math.Min(ay, y); bx = Math.Max(bx, x); by = Math.Max(by, y); }
            for (int y = ay; y <= by; y++)
                for (int x = ax; x <= bx; x++)
                    if (ink[y, x] == dark) { x0 = Math.Min(x0, x); y0 = Math.Min(y0, y); x1 = Math.Max(x1, x); y1 = Math.Max(y1, y); }
            int n = Math.Min(x1 - x0, y1 - y0) + 1;
            if (n < 21 || Math.Abs((x1 - x0) - (y1 - y0)) > 2) return null;
            var q = new bool[n, n];
            for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) q[y, x] = ink[y0 + y, x0 + x] == dark;
            for (int y = 0; y < 7; y++)
                for (int x = 0; x < 7; x++)
                    if (q[y, x] != (x == 0 || x == 6 || y == 0 || y == 6 || (x > 1 && x < 5 && y > 1 && y < 5))) return null;
            return q;
        }
    }

    static class Signature
    {
        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        class TrustFile { public int Size = Marshal.SizeOf(typeof(TrustFile)); public string Path; public IntPtr File = IntPtr.Zero, Subject = IntPtr.Zero; }

        [StructLayout(LayoutKind.Sequential)]
        class TrustData
        {
            public int Size = Marshal.SizeOf(typeof(TrustData));
            public IntPtr Policy = IntPtr.Zero, Sip = IntPtr.Zero;
            public int Ui = 2, Revocation = 0, Choice = 1;
            public IntPtr File;
            public int State = 0;
            public IntPtr StateData = IntPtr.Zero, Url = IntPtr.Zero;
            public int Flags = 0x1000, Context = 0;
            public IntPtr Settings = IntPtr.Zero;
        }

        [DllImport("wintrust.dll")]
        static extern int WinVerifyTrust(IntPtr window, [MarshalAs(UnmanagedType.LPStruct)] Guid action, TrustData data);

        public static bool Valid(string path)
        {
            var info = new TrustFile { Path = path };
            var p = Marshal.AllocHGlobal(info.Size);
            try
            {
                Marshal.StructureToPtr(info, p, false);
                return WinVerifyTrust(new IntPtr(-1), new Guid("00AAC56B-CD44-11d0-8CC2-00C04FC295EE"), new TrustData { File = p }) == 0;
            }
            finally
            {
                Marshal.DestroyStructure(p, typeof(TrustFile));
                Marshal.FreeHGlobal(p);
            }
        }

        public static bool IsNvidia(string path)
        {
            try { return Valid(path) && X509Certificate.CreateFromSignedFile(path).Subject.Has("NVIDIA Corporation"); }
            catch (Exception) { return false; }
        }
    }
}
