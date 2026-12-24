using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;

namespace PerfSuite.Setup
{
    // Packs an engine sound as a BeamNG mod: the loops, the lists that tell the game which loop belongs to which engine speed,
    // the bangs, and the script that gives the sound to the car one drives.
    static class SoundMod
    {
        public const string Id = "PFSSOUND1", File_ = "hub_engine_sound.zip", Root = "art/sound/pfs/";

        static string Quote(string s)
        {
            var b = new StringBuilder("\"");
            foreach (var c in s) b.Append(c == '"' || c == '\\' ? "\\" + c : c < ' ' ? " " : c.ToString());
            return b.Append('"').ToString();
        }

        public static void Build(SoundSpec spec, string script, string zip, Action<int, string> step = null, Action check = null)
        {
            var s = spec.Clean();
            var maker = new SoundMaker(s);
            var speeds = maker.Speeds();
            // A new folder name for every sound: the game keeps files it has read under their name.
            var folder = Root + Key(s) + "/";
            File.Delete(zip);
            using (var z = ZipFile.Open(zip, ZipArchiveMode.Create))
            {
                void Put(string name, byte[] data)
                {
                    var e = z.CreateEntry(name, CompressionLevel.Fastest);
                    e.LastWriteTime = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
                    using (var o = e.Open()) o.Write(data, 0, data.Length);
                }
                void Say(string name, string text) => Put(name, new UTF8Encoding(false).GetBytes(text));
                string FileOf(SoundMaker.Part p, int rpm) => folder + p.ToString().ToLowerInvariant() + "_" + rpm.ToString("00000") + ".wav";
                var done = 0;
                foreach (var p in SoundMaker.Parts)
                {
                    check?.Invoke();
                    step?.Invoke(5 + 80 * done++ / 4, "Making the sound of the " + (p.ToString().StartsWith("Exhaust") ? "exhaust" : "engine"));
                    var wavs = speeds.AsParallel().AsOrdered().Select(r => SoundMaker.Wav(maker.Loop(p, r))).ToArray();
                    for (int i = 0; i < speeds.Length; i++) Put(FileOf(p, speeds[i]), wavs[i]);
                }
                string List(SoundMaker.Part p) => "[" + string.Join(",", speeds.Select(r => "[" + Quote(FileOf(p, r)) + "," + r + "]")) + "]";
                string Blend(SoundMaker.Part on, SoundMaker.Part off) => "{\"header\":{\"version\":1},\"eventName\":\"event:>Engine>default\",\"samples\":[" + List(on) + "," + List(off) + "]}";
                Say(folder + "engine.sfxBlend2D.json", Blend(SoundMaker.Part.EngineOn, SoundMaker.Part.EngineOff));
                Say(folder + "exhaust.sfxBlend2D.json", Blend(SoundMaker.Part.ExhaustOn, SoundMaker.Part.ExhaustOff));
                step?.Invoke(88, "Making the pops and bangs");
                var bangs = new List<string>();
                for (int k = 0; k < SoundMaker.BangKinds.Length; k++)
                {
                    var names = Enumerable.Range(0, SoundMaker.BangCounts[k]).Select(i => folder + SoundMaker.BangKinds[k] + "_" + i + ".wav").ToArray();
                    for (int i = 0; i < names.Length; i++) Put(names[i], SoundMaker.Wav(maker.Bang(k, i)));
                    bangs.Add(Quote(SoundMaker.BangKinds[k]) + ":[" + string.Join(",", names.Select(Quote)) + "]");
                }
                Say(Root + "sound.json", "{\"name\":" + Quote(s.Name) + ",\"engine\":" + Quote(folder + "engine.sfxBlend2D.json") + ",\"exhaust\":" + Quote(folder + "exhaust.sfxBlend2D.json")
                    + ",\"engineGain\":0,\"exhaustGain\":4,\"bangs\":{" + string.Join(",", bangs) + "}}");
                Say("lua/vehicle/extensions/auto/pfsSound.lua", script);
                Say("mod_info/" + Id + "/info.json", "{\"title\":" + Quote("Engine sound: " + s.Name) + ",\"name\":" + Quote("Engine sound: " + s.Name) + ",\"tagid\":\"" + Id + "\",\"version_string\":\"1.0\",\"username\":\"BeamNG Mods Hub\",\"tag_line\":"
                    + Quote("Every petrol car you drive sounds like this, with pops and bangs. Change it under Sounds in the hub") + "}");
            }
            step?.Invoke(100, "Done");
        }

        // The same sound gets the same name.
        public static string Key(SoundSpec s)
        {
            uint h = 2166136261;
            foreach (var c in Text(s)) h = (h ^ c) * 16777619;
            return "s" + h.ToString("x8");
        }
        static string Text(SoundSpec s) => string.Join("|", s.Name, s.Cylinders, s.Redline, s.Uneven, s.Aggression, s.Growl, s.Rasp, s.Whine, s.Boom);
    }
}
