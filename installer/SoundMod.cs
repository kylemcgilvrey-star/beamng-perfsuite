using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;

namespace PerfSuite.Setup
{
    // Packs engine sounds as a BeamNG mod: the loops, the lists that tell the game which loop belongs to which engine speed,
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

        // The five that come with the hub, always in the same places, and then the user's own if there is one.
        public static List<SoundSpec> All(SoundSpec own)
        {
            var all = SoundSpec.Presets.Select(x => x.Copy()).ToList();
            if (own != null) { own = own.Clean(); own.Name = Own; all.Add(own); }
            return all;
        }
        public const string Own = "Your own";

        // Where a sound is among the ready-made ones, from 1. 0: it was changed, so it's the user's own.
        public static int Place(SoundSpec s) => Array.FindIndex(SoundSpec.Presets, x => Key(x) == Key(s)) + 1;

        public static void Build(IList<SoundSpec> specs, string script, string zip, Action<int, string> step = null, Action check = null)
        {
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
                var entries = new List<string>();
                foreach (var spec in specs)
                {
                    check?.Invoke();
                    step?.Invoke(5 + 90 * entries.Count / specs.Count, "Making " + spec.Name);
                    entries.Add(One(spec.Clean(), Put, Say, check));
                }
                Say(Root + "sound.json", "{\"sounds\":[" + string.Join(",", entries) + "]}");
                Say("lua/vehicle/extensions/auto/pfsSound.lua", script);
                var title = specs.Count == 1 ? "Engine sound: " + specs[0].Name : specs.Count + " engine sounds";
                Say("mod_info/" + Id + "/info.json", "{\"title\":" + Quote(title) + ",\"name\":" + Quote(title) + ",\"tagid\":\"" + Id + "\",\"version_string\":\"1.0\",\"username\":\"BeamNG Mods Hub\",\"tag_line\":"
                    + Quote("For the cars you switch it on for in the F3 menu, with pops and bangs. Change the sound there, or make your own under Sounds in the hub") + "}");
            }
            step?.Invoke(100, "Done");
        }

        // Puts the files of one sound in the zip. Returns its entry in sound.json.
        static string One(SoundSpec s, Action<string, byte[]> put, Action<string, string> say, Action check)
        {
            var maker = new SoundMaker(s);
            var speeds = maker.Speeds();
            // A folder of its own for every sound: the game keeps files it has read under their name.
            var folder = Root + Key(s) + "/";
            string FileOf(SoundMaker.Part p, int rpm) => folder + p.ToString().ToLowerInvariant() + "_" + rpm.ToString("00000") + ".wav";
            foreach (var p in SoundMaker.Parts)
            {
                check?.Invoke();
                var wavs = speeds.AsParallel().AsOrdered().Select(r => SoundMaker.Wav(maker.Loop(p, r))).ToArray();
                for (int i = 0; i < speeds.Length; i++) put(FileOf(p, speeds[i]), wavs[i]);
            }
            string List(SoundMaker.Part p) => "[" + string.Join(",", speeds.Select(r => "[" + Quote(FileOf(p, r)) + "," + r + "]")) + "]";
            // Off the pedal first, then on it: the order of the game's own lists (000_ and 100_ in B4.sfxBlend2D.json).
            string Blend(SoundMaker.Part on, SoundMaker.Part off) => "{\"header\":{\"version\":1},\"eventName\":\"event:>Engine>default\",\"samples\":[" + List(off) + "," + List(on) + "]}";
            say(folder + "engine.sfxBlend2D.json", Blend(SoundMaker.Part.EngineOn, SoundMaker.Part.EngineOff));
            say(folder + "exhaust.sfxBlend2D.json", Blend(SoundMaker.Part.ExhaustOn, SoundMaker.Part.ExhaustOff));
            var bangs = new List<string>();
            for (int k = 0; k < SoundMaker.BangKinds.Length; k++)
            {
                var names = Enumerable.Range(0, SoundMaker.BangCounts[k]).Select(i => folder + SoundMaker.BangKinds[k] + "_" + i + ".wav").ToArray();
                for (int i = 0; i < names.Length; i++) put(names[i], SoundMaker.Wav(maker.Bang(k, i)));
                bangs.Add(Quote(SoundMaker.BangKinds[k]) + ":[" + string.Join(",", names.Select(Quote)) + "]");
            }
            return "{\"name\":" + Quote(s.Name) + ",\"litres\":" + (s.Size / 1000) + "." + (s.Size % 1000 / 100) + ",\"engine\":" + Quote(folder + "engine.sfxBlend2D.json") + ",\"exhaust\":" + Quote(folder + "exhaust.sfxBlend2D.json")
                + ",\"engineGain\":-5,\"exhaustGain\":0,\"bangs\":{" + string.Join(",", bangs) + "}}";
        }

        // The same sound gets the same name. Counted up when the maker itself sounds different, so the game doesn't play files it still remembers.
        const string Make = "6|";
        public static string Key(SoundSpec s)
        {
            uint h = 2166136261;
            foreach (var c in Make + Text(s)) h = (h ^ c) * 16777619;
            return "s" + h.ToString("x8");
        }
        static string Text(SoundSpec s) => string.Join("|", s.Name, s.Cylinders, s.Redline, s.Uneven, s.Aggression, s.Growl, s.Rasp, s.Whine, s.Boom, s.Depth, s.Chop, s.Idle, s.Size, s.Exhaust);
    }
}
