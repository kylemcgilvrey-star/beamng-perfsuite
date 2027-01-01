using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Security.Cryptography.X509Certificates;
using System.Text.RegularExpressions;
using System.Threading;

namespace PerfSuite.Setup
{
    interface IUi
    {
        void Step(int percent, string text);
        void Log(string text);
        void ShowQr(bool[,] qr);  // null hides it
    }

    // Everything setup does to a game folder. Each change goes through Place, Retire or SetGame, so it can be taken back.
    class Installer : IDisposable
    {
        const string BackupRoot = "PerfSuiteBackup";
        const string ReShadeUrl = "https://reshade.me/downloads/ReShade_Setup_6.9.1_Addon.exe";
        public const string ReShadeVersion = "6.9.1";
        const string ReShadeSha = "BBC176D567B1C4F68B91F1362FB24F3F607104A494F431D99427C2D819551F5A";
        const string ReShadeDllSha = "DF86E94E6ED75C8CC19866A33064CA6467E6122F8BCDB595F8D234241540852B";


        public readonly Game G;
        public readonly IUi Ui;
        public readonly Manifest M;
        readonly CancellationToken cancel;
        readonly string stamp = DateTime.Now.ToString("yyyy-MM-dd_HHmmss", CultureInfo.InvariantCulture);
        public string Temp => temp;
        readonly string temp = Path.Combine(Path.GetTempPath(), "BeamNGPerfSuite-" + Guid.NewGuid().ToString("N").Substring(0, 8));
        public static readonly HttpClient Http = MakeHttp();

        static HttpClient MakeHttp()
        {
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            var h = new HttpClient { Timeout = TimeSpan.FromMinutes(10) };
            h.DefaultRequestHeaders.UserAgent.ParseAdd("BeamNG-Performance-Suite-Setup/" + Util.AppVersion);
            return h;
        }

        public Installer(Game game, IUi ui, CancellationToken cancel = default)
        {
            if (Game.Running && !Program.Testing) throw new Exception("Close BeamNG.drive first, then try again.");
            if (!game.Writable()) throw new Exception("Windows doesn't allow changes to the game folder. Restart setup as administrator.");
            G = game; Ui = ui; this.cancel = cancel;
            M = new Manifest(game.Bin64);
            Directory.CreateDirectory(temp);
            rested = AddOns.Resting(game);   // everything here expects dxgi.dll in its place, so it is back for that long
            if (rested) AddOns.Rest(game, false);
        }
        readonly bool rested;

        public void Dispose()
        {
            try { Directory.Delete(temp, true); } catch (Exception) { }
            if (rested && File.Exists(G.In(Manifest.Name)) && Game.IsReShade(G.In("dxgi.dll"))) try { AddOns.Rest(G, true); } catch (Exception e) { Ui.Log("The add-ons stay on: " + e.Message); }
        }

        // ---------------------------------------------------------------- changes that can be taken back

        string Full(string root, string rel) => root == "file" ? G.In(rel) : G.InUser(rel);
        string Kept(string backup) => G.In(Path.Combine(BackupRoot, backup));

        // A path for a copy in the dated backup folder.
        string NewBackup(string root, string rel)
        {
            var b = Path.Combine(stamp, root == "file" ? "Bin64" : "user", rel);
            Directory.CreateDirectory(Path.GetDirectoryName(Kept(b)));
            return b;
        }

        // Puts a file in place. A different file that was there first is kept and comes back on uninstall; the same file stays the user's.
        public void Place(Func<Stream> source, string root, string rel)
        {
            var target = Full(root, rel);
            string sha;
            using (var s = source()) sha = Util.Sha(s);
            var ours = M.Find(root, rel);
            if (File.Exists(target))
            {
                if (Util.Sha(target) == sha) { if (ours != null) M.Set(root, rel, sha); return; }
                if (ours == null)
                {
                    var b = NewBackup(root, rel);
                    File.Copy(target, Kept(b), true);
                    M.Items.Add(new[] { "backup", root, rel, b });
                    Ui.Log("Backed up your " + rel);
                }
            }
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            // Next to the target first, so a full disk or a crash never leaves half a file.
            var tmp = target + ".new";
            using (var s = source()) using (var o = File.Create(tmp)) s.CopyTo(o);
            if (Util.Sha(tmp) != sha) { File.Delete(tmp); throw new Exception("Copying " + rel + " failed. Is the disk full?"); }
            if (File.Exists(target)) { File.SetAttributes(target, FileAttributes.Normal); File.Delete(target); }
            File.Move(tmp, target);
            M.Set(root, rel, sha);
            M.Save();
        }

        // Moves something that must not run any more to the backup folder. With restore, uninstall brings it back.
        public void Retire(string root, string rel, string what, bool restore = false)
        {
            var path = Full(root, rel);
            var dir = Directory.Exists(path);
            if (!dir && !File.Exists(path)) return;
            var b = NewBackup(root, rel);
            if (dir) { CopyFolder(path, Kept(b)); Directory.Delete(path, true); }
            else { File.Copy(path, Kept(b), true); File.Delete(path); }
            M.Remove(root, rel);
            if (dir) M.Items.RemoveAll(i => i[0] == root && i[1].StartsWith(rel + "\\", StringComparison.OrdinalIgnoreCase));
            if (restore && !dir) M.Items.Add(new[] { "backup", root, rel, b });
            M.Save();
            Ui.Log("Moved " + what + " to the backup folder (" + rel + ")");
        }

        static void CopyFolder(string from, string to)  // the user folder can be on another drive, where a folder can't be moved
        {
            Directory.CreateDirectory(to);
            foreach (var f in Directory.GetFiles(from)) File.Copy(f, Path.Combine(to, Path.GetFileName(f)), true);
            foreach (var d in Directory.GetDirectories(from)) CopyFolder(d, Path.Combine(to, Path.GetFileName(d)));
        }

        // Undoes Place: deletes our file if it is still ours, and brings the original back.
        public void TakeBack(string root, string rel)
        {
            var item = M.Find(root, rel);
            var path = Full(root, rel);
            if (item != null && File.Exists(path))
            {
                if (item[2] == "*" || Util.Sha(path) == item[2]) File.Delete(path);
                else Ui.Log("Left " + rel + " alone, because something else changed it since");
            }
            M.Remove(root, rel);
            var b = M.Backup(root, rel);
            if (b == null || File.Exists(path) || !File.Exists(Kept(b[3]))) return;
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            File.Move(Kept(b[3]), path);
            M.Items.Remove(b);
            Ui.Log("Put back your " + rel);
        }

        // Deletes empty folders below and including this one.
        public void Tidy(string dir)
        {
            if (!Directory.Exists(dir)) return;
            foreach (var d in Directory.GetDirectories(dir)) Tidy(d);
            if (!Directory.EnumerateFileSystemEntries(dir).Any()) Directory.Delete(dir);
        }

        // True when something changed.
        public bool SetGame(params string[] pairs)
        {
            var file = G.SettingsFile;
            var before = File.Exists(file) ? File.ReadAllText(file) : "{}";
            var json = before;
            for (int i = 0; i < pairs.Length; i += 2)
            {
                var old = FlatJson.Get(json, pairs[i]);
                if (old == pairs[i + 1]) continue;
                var first = M.Find("setting", pairs[i]);
                M.Set("setting", pairs[i], first != null ? first[2] : old ?? "", pairs[i + 1]);
                json = FlatJson.Set(json, pairs[i], pairs[i + 1]);
            }
            if (json == before) return false;
            Directory.CreateDirectory(Path.GetDirectoryName(file));
            File.WriteAllText(file, json, Util.Utf8);
            return true;
        }

        // ---------------------------------------------------------------- downloads, always checked

        public string Fetch(string url, string sha)
        {
            var file = Path.Combine(temp, sha.Substring(0, 16) + Path.GetExtension(url));
            Exception last = null;
            for (int attempt = 0; attempt < 5; attempt++)
            {
                cancel.ThrowIfCancellationRequested();
                try
                {
                    using (var r = Http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, cancel).GetAwaiter().GetResult())
                    {
                        r.EnsureSuccessStatusCode();
                        using (var s = r.Content.ReadAsStreamAsync().GetAwaiter().GetResult()) using (var o = File.Create(file)) s.CopyTo(o);
                    }
                    if (Util.Sha(file) == sha) return file;
                    last = new Exception("the file isn't the one this setup was tested with, so it wasn't used");
                }
                catch (Exception e) when (!cancel.IsCancellationRequested) { last = e; }
                if (attempt < 4) cancel.WaitHandle.WaitOne(1000 << attempt);   // 15 seconds in all: GitHub is busy at times
            }
            throw new Exception("Couldn't download from " + new Uri(url).Host + ": " + (last.InnerException ?? last).Message);
        }

        // ---------------------------------------------------------------- install

        // quiet: an update by itself. It changes files only and leaves the game's settings as the user has them.
        public void Install(bool quiet = false)
        {
            if (Version.TryParse(G.Version(), out var there) && there > Util.AppVersion)
                throw new Exception("Version " + there + " is installed, which is newer than this setup (" + Util.AppVersion + "). Get the newest setup instead.");
            if (!Directory.Exists(G.User)) throw new Exception("Start BeamNG once and close it, so it makes its settings folder. Then run setup again.");
            Ui.Step(3, "Checking for older versions");
            StopHelpers();
            Migrate();
            foreach (var h in G.Clashes()) Retire("file", h, "a hook that clashes", restore: true);
            Ui.Step(12, "Setting up ReShade");
            ReShade();
            if (!quiet) VcRuntime.Install(this);   // Windows asks for permission there
            Ui.Step(35, "Installing the add-ons and the F3 menu");
            foreach (var f in new[] { "BNGPerfSuite.addon64", "BNGFrameWarp.addon64", "BNGFrameWarp_input.exe", "BNGFrameWarp-LICENSE.txt", "BNGFrameWarp-THIRD_PARTY_NOTICES.md" })
                Place(() => Util.Resource("payload/" + f), "file", f);
            Place(() => Util.Resource("payload/beamng_perfsuite.zip"), "user", @"mods\beamng_perfsuite.zip");
            foreach (var f in new[] { "beamctl.ps1", "beamctl.cmd" }) Place(() => Util.Resource("payload/" + f), "user", @"beamctl\" + f);
            Updater.Store(this);
            Ui.Log("Installed the add-ons and the F3 menu, version " + Util.AppVersion);
            if (!quiet) Dlss5.Enable(this);
            M.Set("version", "suite", Util.AppVersion.ToString());
            M.Save();
            // At full resolution DLSS costs more than the smoothing it replaces. Only for someone who didn't use DLSS yet: it is their first resolution.
            if (!quiet && G.Setting("GraphicAntialiasType") != "\"dlss\"" && G.Setting("GraphicAntialias") != "4" && (G.Setting("GraphicUpscalingQuality") ?? "1").StartsWith("1")
                && SetGame("GraphicUpscalingQuality", "0.667")) Ui.Log("Set DLSS to Quality, which is faster than the game without DLSS");
            if (!quiet) Ui.Log(SetGame("GraphicAntialias", "4", "GraphicAntialiasType", "\"dlss\"", "GraphicDisplayModes", "\"Borderless\"") ? "Turned on DLSS and Borderless in BeamNG's settings" : "BeamNG already uses DLSS and Borderless");
            if (!quiet) Dlss5.Settings(this);
            M.Save();
            Ui.Step(75, "Looking for NVIDIA's Frame Warp file");
            if (!G.HasLatewarp && !Program.Testing && LatewarpOnThisPc() is string found) UseLatewarp(found);
            SpreadLatewarp();
            M.Save();
            Ui.Step(85, "Installing ray tracing");
            if (!quiet || BeamRt.Version(G) != null) BeamRt.Install(this);   // last: it puts Ray Reconstruction next to every DLSS file, and a problem there leaves the rest in place
            // The server's copies have to match the add-ons.
            var server = M.Items.Where(i => i[0] == "beammp").Select(i => i[1]).FirstOrDefault();
            if (server != null)
                try { if (Directory.Exists(server) && BeamMp.Copy(G, server) > 0) Ui.Log("Updated the mods on your BeamMP server. Restart it if it's running"); }
                catch (Exception e) { Ui.Log("The mods on your BeamMP server weren't updated: " + e.Message); }
            Ui.Step(100, G.HasLatewarp ? "Done. Start BeamNG and press F3" : "Done. Frame Warp still needs its file from Steam");
        }

        static void StopHelpers()
        {
            foreach (var n in new[] { "BNGFrameWarp_input", "reflex2warp_input" })
                foreach (var p in Process.GetProcessesByName(n))
                    try { p.Kill(); p.WaitForExit(3000); } catch (Exception) { }
        }

        // Older versions: their parts go to the backup folder, their settings are carried over. dxgi.dll and nvngx_latewarp.dll always stay.
        void Migrate()
        {
            // Kept before anything moves, and only the first time: after that these files are this version's own.
            if (!M.Existed) KeepSettings();
            var old = G.In("FrameWarpInstaller.manifest.txt");
            if (!M.Existed || File.Exists(old))
            {
                var lines = File.Exists(old) ? File.ReadAllLines(old) : new string[0];
                var gone = OldVersions.Files.Concat(OldVersions.SameNames).ToArray();
                // Files the old installer replaced get their originals back when this one is uninstalled.
                foreach (var rel in lines.Where(l => l.StartsWith("backup:")).Select(l => l.Substring(7)))
                {
                    var kept = G.In(rel + ".framewarp-backup");
                    if (!File.Exists(kept)) continue;
                    var b = NewBackup("file", rel);
                    File.Copy(kept, Kept(b), true);
                    File.Delete(kept);
                    M.Items.Add(new[] { "backup", "file", rel, b });
                }
                foreach (var rel in lines.Where(l => l.StartsWith("file:")).Select(l => l.Substring(5)))
                    if (!gone.Contains(rel, StringComparer.OrdinalIgnoreCase) && !rel.Is("dxgi.dll") && !Path.GetFileName(rel).Is(Game.Latewarp) && !rel.Is("ReShade.ini") && M.Find("file", rel) == null && File.Exists(G.In(rel)))
                        M.Set("file", rel, Util.Sha(G.In(rel)));
            }
            // Always: an older version can also have been installed after this one.
            foreach (var f in OldVersions.Files) Retire("file", f, "an older version's file");
            foreach (var f in OldVersions.Bridges)
                foreach (var dir in OldVersions.Folders) Retire("user", dir + f, "an older version's mod");
            // Engine Lab took the place of the hub's own engine sounds and engine starts. Without the F3 menu's pages nothing could switch them any more.
            if (ZipHolds(G.InUser(@"mods\hub_engine_sound.zip"), "art/sound/pfs/")) Retire("user", @"mods\hub_engine_sound.zip", "the hub's old engine sounds");
            Retire("user", @"settings\perfsuite\cars.json", "the old engine starts' notes");
            if (!M.Existed)
            {
                foreach (var f in OldVersions.SameNames) Retire("file", f, "an older version's file");
                // The new Frame Warp goes on using this file and uninstall deletes it, so the old one is kept.
                if (File.Exists(G.In("BNGFrameWarp.ini"))) File.Copy(G.In("BNGFrameWarp.ini"), Kept(NewBackup("file", "BNGFrameWarp.ini")), true);
                foreach (var f in new[] { @"mods\perfsuite.zip", @"mods\repo\perfsuite.zip" })
                    if (ZipHolds(G.InUser(f), "lua/ge/extensions/perfsuite/")) Retire("user", f, "an older version's mod");
                foreach (var f in new[] { "config.json", "lod_base.json", "native_request.json", "native_status.json" }) Retire("user", @"settings\perfsuite\" + f, "an older version's settings");
            }
        }

        static bool ZipHolds(string zip, string folder)
        {
            try { using (var z = ZipFile.OpenRead(zip)) return z.Entries.Any(e => e.FullName.Replace('\\', '/').StartsWith(folder, StringComparison.OrdinalIgnoreCase)); }
            catch (Exception) { return false; }
        }

        void KeepSettings()
        {
            var to = G.InUser(@"settings\perfsuite\suite.json");
            if (File.Exists(to)) return;
            var file = G.In("BNGFrameWarp.ini");
            var section = "BNGFrameWarp";
            if (!File.Exists(file)) { file = G.In("Reflex2Warp.ini"); section = "Reflex2Warp"; }
            var lines = Ini.Read(file);
            if (lines.Count == 0) return;
            double Num(string key, double def) => double.TryParse(Ini.Get(lines, section, key), NumberStyles.Float, CultureInfo.InvariantCulture, out var v) ? v : def;
            var reduction = Num("LatencyReduction", 0.5);
            var json = string.Format(CultureInfo.InvariantCulture, "{{\"warp\":{{\"enabled\":{0},\"reduction\":{1},\"edgeBlur\":{2},\"clean\":{3}}}}}",
                Num("Enabled", 1) != 0 ? "true" : "false", reduction > 0 ? reduction : 0.5, Num("EdgeBlur", 1.5), Num("CleanWarp", 2));
            Directory.CreateDirectory(Path.GetDirectoryName(to));
            File.WriteAllText(to, json, Util.Utf8);
            Ui.Log("Kept your Frame Warp settings from " + Path.GetFileName(file) + (reduction > 0 ? "" : ". Latency reduction was 0, which only smooths, so it's now 50%"));
        }

        void ReShade()
        {
            var dxgi = G.In("dxgi.dll");
            var have = Game.IsReShade(dxgi) ? FileVersionInfo.GetVersionInfo(dxgi) : null;
            if (have != null && ReShadeFine(dxgi)) Ui.Log("ReShade " + have.FileVersion + " with add-on support is already there");
            else
            {
                var setup = Fetch(ReShadeUrl, ReShadeSha);
                var dll = Path.Combine(temp, "ReShade64.dll");
                using (var z = new ZipArchive(ZipAfterExe(File.ReadAllBytes(setup)))) z.GetEntry("ReShade64.dll").ExtractToFile(dll);
                if (Util.Sha(dll) != ReShadeDllSha) throw new Exception("ReShade's file doesn't match the tested one.");
                Place(() => File.OpenRead(dll), "file", "dxgi.dll");
                Ui.Log("Installed ReShade " + ReShadeVersion + " with add-on support, from reshade.me");
            }
            var ini = G.In("ReShade.ini");
            var fresh = !File.Exists(ini);
            var lines = Ini.Read(ini);
            if (!fresh && M.Find("file", "ReShade.ini") == null)
            {
                var b = NewBackup("file", "ReShade.ini");
                File.Copy(ini, Kept(b), true);
                M.Items.Add(new[] { "backup", "file", "ReShade.ini", b });
            }
            foreach (var t in Util.Table("reshade_theme.txt")) Ini.Set(lines, t[0], t[1], t[2]);
            if (fresh)
            {
                Ini.Set(lines, "GENERAL", "EffectSearchPaths", @".\reshade-shaders\Shaders\**");
                Ini.Set(lines, "GENERAL", "TextureSearchPaths", @".\reshade-shaders\Textures\**");
            }
            // The menu on Shift+F3, unless the user chose a key; ReShade's default Home recovers the car in BeamNG.
            var key = Ini.Get(lines, "INPUT", "KeyOverlay");
            if (key == null || key.Replace(" ", "") == "36,0,0,0") Ini.Set(lines, "INPUT", "KeyOverlay", "114,0,1,0");
            Ini.Set(lines, "INPUT", "ForceShortcutModifiers", "1");
            DepthSearch(lines, HasEffects());
            File.WriteAllLines(ini, lines, Util.Utf8);
            M.Set("file", "ReShade.ini", "*");
            M.Save();
        }

        // ReShade brings an add-on that follows every draw call to find the depth buffer for its effects. Without an effect file nothing
        // can use that, and it costs frame rate all the time.
        const string Depth = "Generic Depth";
        public static void DepthSearch(List<string> lines, bool on)
        {
            var off = (Ini.Get(lines, "ADDON", "DisabledAddons") ?? "").Split(',').Select(a => a.Trim()).Where(a => a.Length > 0 && a != Depth).ToList();
            if (!on) off.Add(Depth);
            if (off.Count > 0 || Ini.Get(lines, "ADDON", "DisabledAddons") != null) Ini.Set(lines, "ADDON", "DisabledAddons", string.Join(",", off));
        }
        public bool HasEffects()
        {
            try { return Directory.Exists(G.In("reshade-shaders")) && Directory.EnumerateFiles(G.In("reshade-shaders"), "*.fx", SearchOption.AllDirectories).Any(); }
            catch (Exception) { return true; }
        }

        // The tested version, or a newer one with add-on support. Builds with that carry no signature.
        public static bool ReShadeFine(string dxgi)
        {
            var v = FileVersionInfo.GetVersionInfo(dxgi);
            return Util.Sha(dxgi) == ReShadeDllSha || (new Version(v.FileMajorPart, v.FileMinorPart, v.FileBuildPart) > new Version(ReShadeVersion) && !Signed(dxgi));
        }

        static bool Signed(string file)
        {
            try { X509Certificate.CreateFromSignedFile(file); return true; } catch (Exception) { return false; }
        }

        // ReShade's setup is a program with a zip behind it. Offsets in that zip count from its own start.
        static Stream ZipAfterExe(byte[] all)
        {
            int end = all.Length - 22;
            while (end >= 0 && BitConverter.ToUInt32(all, end) != 0x06054b50) end--;
            if (end < 0) throw new Exception("ReShade's download has changed.");
            int start = end - BitConverter.ToInt32(all, end + 12) - BitConverter.ToInt32(all, end + 16);
            return new MemoryStream(all, start, all.Length - start);
        }

        // ---------------------------------------------------------------- NVIDIA's Frame Warp file

        // Some other games on Steam come with it too.
        static string LatewarpOnThisPc()
        {
            var clock = Stopwatch.StartNew();
            foreach (var game in Game.SteamLibraries().Select(l => Path.Combine(l, @"steamapps\common")).Where(Directory.Exists).SelectMany(Directory.GetDirectories).OrderByDescending(d => d.EndsWith("THE FINALS")))
            {
                if (clock.Elapsed.TotalSeconds > 20) return null;
                var f = game.EndsWith("BeamNG.drive") ? null : Util.FindFile(game, Game.Latewarp);
                if (f != null && Signature.IsNvidia(f)) return f;
            }
            return null;
        }

        void UseLatewarp(string found)
        {
            // Games can update it. NVIDIA's signature is then what vouches for it.
            if (Util.Sha(found) != Game.LatewarpSha && !Signature.IsNvidia(found)) throw new Exception("The Frame Warp file isn't signed by NVIDIA, so it wasn't used.");
            Place(() => Util.Open(found), "file", Game.Latewarp);
            Ui.Log("Added NVIDIA's Frame Warp file");
        }

        public void LatewarpFromSteam()
        {
            UseLatewarp(Steam.Download(this, Path.Combine(temp, "steam"), cancel));
            SpreadLatewarp();
            M.Save();
            Ui.Step(100, "Frame Warp is ready");
        }
        // DLSS looks for it next to whichever DLSS file the game loads, so a copy goes next to each of them.
        public void SpreadLatewarp()
        {
            if (!G.HasLatewarp) return;
            foreach (var dir in Directory.EnumerateFiles(G.Bin64, "nvngx_dlss.dll", SearchOption.AllDirectories).Where(f => !f.Has(BackupRoot) && !f.Has("_disabled")).Select(Path.GetDirectoryName).ToList())
            {
                var rel = Path.Combine(dir, Game.Latewarp).Substring(G.Bin64.Length + 1);
                if (!rel.Is(Game.Latewarp)) Place(() => Util.Open(G.In(Game.Latewarp)), "file", rel);
            }
        }

        public void AddDlss5(string zip)
        {
            VcRuntime.Install(this);
            Dlss5.Install(this, zip);
            Dlss5.Settings(this);
            SpreadLatewarp();
            M.Save();
            if (BeamRt.Version(G) != null) BeamRt.Install(this);   // the new DLSS files need Ray Reconstruction next to them
            Ui.Step(100, "DLSS 5 added. Its options are under F3 in the game");
        }

        // ---------------------------------------------------------------- uninstall

        public void Uninstall()
        {
            if (!M.Existed) throw new Exception("There is nothing to uninstall in this folder.");
            StopHelpers();
            Ui.Step(10, "Putting your files back");
            Maker.Forget(G);
            var ownReShade = M.Find("file", "dxgi.dll") != null;
            // ReShade stays when another add-on needs it.
            var keep = ownReShade && Directory.GetFiles(G.Bin64, "*.addon*").Any(f => M.Find("file", Path.GetFileName(f)) == null && !Path.GetFileName(f).Is("BeamRT.addon64"));
            var hadReShade = Game.IsReShade(G.In("dxgi.dll"));
            if (keep) Ui.Log("Left ReShade in place, because another add-on uses it");
            foreach (var i in M.Items.Where(i => i[0] == "file" || i[0] == "user").ToList())
                if (!(keep && (i[1].Is("dxgi.dll") || i[1].Is("ReShade.ini")))) TakeBack(i[0], i[1]);
            foreach (var b in M.Items.Where(i => i[0] == "backup").ToList()) TakeBack(b[1], b[2]);
            // After the suite's add-ons: whichever of the two brought ReShade, it goes with the last one that uses it.
            Ui.Step(50, "Removing ray tracing");
            string problem = null;
            try { BeamRt.Remove(this); } catch (Exception e) { problem = e.Message; }
            Ui.Step(70, "Putting BeamNG's settings back");
            if (File.Exists(G.SettingsFile))
            {
                var json = File.ReadAllText(G.SettingsFile);
                foreach (var s in M.Items.Where(i => i[0] == "setting"))
                    if (FlatJson.Get(json, s[1]) == s[3]) json = s[2].Length > 0 ? FlatJson.Set(json, s[1], s[2]) : FlatJson.Remove(json, s[1]);
                File.WriteAllText(G.SettingsFile, json, Util.Utf8);
            }
            // What the suite and its ReShade wrote while playing.
            File.Delete(G.In("BNGFrameWarp.ini"));
            if (!keep && (ownReShade || (hadReShade && !File.Exists(G.In("dxgi.dll"))))) foreach (var f in Directory.GetFiles(G.Bin64, "ReShade.log*").Concat(new[] { G.In("ReShadePreset.ini") })) File.Delete(f);
            if (Directory.Exists(G.InUser(@"settings\perfsuite"))) Directory.Delete(G.InUser(@"settings\perfsuite"), true);
            foreach (var d in new[] { "reshade-shaders", "BeamNGNative", BackupRoot }) Tidy(G.In(d));
            Dlss5.Tidy(this);
            BeamMp.Remove(this);
            Updater.Remove(G);
            Shortcuts.Remove();
            Tidy(G.InUser("perfsuite"));
            M.Delete();
            Game.Forget();
            if (Directory.Exists(G.In(BackupRoot))) Ui.Log("Parts of older versions are still in " + G.In(BackupRoot) + ". You can delete that folder");
            if (problem != null) throw new Exception(problem + " Run Uninstall-BeamRT.cmd in " + G.Bin64 + " to remove it.");
            Ui.Step(100, "Uninstalled. Your other mods and settings are as they were");
        }
    }
}
