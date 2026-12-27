using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;

namespace PerfSuite.Setup
{
    enum Kind { Check, Slider, Choice }

    // One setting that can be changed before the game starts. The same ones as in the F3 menu, in the same files.
    class Option
    {
        public string Page, Group, Store, Key, Label, Hint = "", Unit = "";
        public Kind Kind;
        public double Min, Max, Step = 1, Scale = 1;   // Scale: shown times this
        public string[][] Choices;                     // value as JSON, name
        public string Default;                         // as JSON; null: the game's or the preset's
        public string Id => Store + ":" + Key;

        public static double Number(string raw) => double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var v) && !double.IsNaN(v) && !double.IsInfinity(v) ? v : double.NaN;
        public static string Raw(double v) => Math.Round(v, 5).ToString("0.#####", CultureInfo.InvariantCulture);
        static bool Same(string a, string b) => a == b || Math.Abs(Number(a) - Number(b)) < 0.006;

        // A value from a file somebody else wrote: within the limits, or null.
        public string Clean(string raw)
        {
            if (raw == null) return null;
            raw = raw.Trim();
            if (Kind == Kind.Check) return raw == "true" || raw == "false" ? raw : null;
            if (Kind == Kind.Choice) return Choices.Select(c => c[0]).FirstOrDefault(c => Same(c, raw));
            var v = Number(raw);
            return double.IsNaN(v) ? null : Raw(Math.Max(Min, Math.Min(Max, v)));
        }
        public string Show(double v) { v *= Scale; var s = Step * Scale; return v.ToString(s >= 1 ? "0" : s >= 0.1 ? "0.0" : s >= 0.01 ? "0.00" : "0.0000", CultureInfo.CurrentCulture) + Unit; }
    }

    // Reads and writes the files behind the settings. Nothing is written until Save.
    class Options
    {
        public const string WarpSection = "Reflex2Warp";   // the name Frame Warp's add-on still uses in its file
        readonly Game g;
        readonly Dictionary<string, object> suite;
        string ray, raySet, game;
        readonly List<string> warp;
        readonly HashSet<string> changed = new HashSet<string>();
        public bool HasRay { get; }
        public bool HasWarp => File.Exists(WarpFile);
        public bool HasZip { get; }
        string SuiteFile => g.InUser(@"settings\perfsuite\suite.json");
        string RayFile => g.In(@"BeamRT\active.json");
        string RaySetFile => g.In(@"BeamRT\settings.json");
        string WarpFile => g.In("BNGFrameWarp.ini");

        public Options(Game game_)
        {
            g = game_;
            suite = Json.File_(SuiteFile) ?? new Dictionary<string, object>();
            HasRay = BeamRt.Version(g) != null; HasZip = Dlss5.Present(g);
            raySet = Read(RaySetFile); game = Read(g.SettingsFile);
            ray = Read(RayFile);
            warp = Ini.Read(WarpFile);
        }
        static string Read(string f) => File.Exists(f) ? File.ReadAllText(f) : "{}";

        // ---------------------------------------------------------------- one value

        // As JSON, null when no file has it yet.
        public string Get(Option o)
        {
            switch (o.Store)
            {
                case "suite": { var v = Json.Get(Json.Sub(suite, o.Key.Split('.')[0]), o.Key.Split('.')[1]); return o.Clean(v == null ? null : Json.Text(v)) ?? o.Default; }
                case "ray": return o.Clean(FlatJson.Get(File.Exists(RayFile) || changed.Contains("ray") ? ray : Read(PresetFile(Preset)), o.Key));
                case "rayset": return o.Clean(FlatJson.Get(raySet, o.Key)) ?? o.Default;
                case "warp": { var v = Ini.Get(warp, WarpSection, o.Key); return o.Clean(o.Kind == Kind.Check && v != null ? Option.Number(v) != 0 ? "true" : "false" : v) ?? o.Default; }
                default: return o.Clean(FlatJson.Get(game, o.Key)) ?? o.Default;
            }
        }

        public void Set(Option o, string raw)
        {
            raw = o.Clean(raw);
            if (raw == null || raw == Get(o)) return;
            changed.Add(o.Store);
            switch (o.Store)
            {
                case "suite":
                    var k = o.Key.Split('.');
                    var part = Json.Sub(suite, k[0]);
                    if (part == null) suite[k[0]] = part = new Dictionary<string, object>();
                    part[k[1]] = Json.Parse(raw);
                    if (k[0] == "lod" && k[1] == "preset") UseDetail(raw.Trim('"'));
                    else if (k[0] == "lod" && k[1] != "enabled") part["preset"] = "Custom";
                    break;
                case "ray":
                    if (ray == "{}") ray = Read(PresetFile(Preset));
                    ray = FlatJson.Set(ray, o.Key, raw);
                    break;
                case "rayset": raySet = FlatJson.Set(raySet, o.Key, raw); break;
                case "warp": Ini.Set(warp, WarpSection, o.Key, o.Kind == Kind.Check ? raw == "true" ? "1" : "0" : raw); break;
                default: game = FlatJson.Set(game, o.Key, raw); break;
            }
        }

        public void Save()
        {
            if (changed.Count == 0) return;
            if (Game.Running && !Program.Testing) throw new Exception("BeamNG is running. Change it there with F3.");
            if (changed.Contains("suite")) Json.Save(SuiteFile, Json.Text(suite));
            if (changed.Contains("ray")) Json.Save(RayFile, ray);
            if (changed.Contains("rayset")) Json.Save(RaySetFile, raySet);
            if (changed.Contains("warp")) Json.Save(WarpFile, string.Join("\r\n", warp) + "\r\n");
            if (changed.Contains("game")) Json.Save(g.SettingsFile, game);
            changed.Clear();
        }

        // ---------------------------------------------------------------- several at once

        string PresetFile(string name) => g.In(@"BeamRT\presets\" + name + ".json");
        public static readonly string[] Presets = { "Performance", "Balanced", "Quality", "Cinematic" };
        public string Preset { get { var n = (FlatJson.Get(raySet, "preset") ?? "").Trim('"'); return Presets.Contains(n) ? n : "Quality"; } }
        // The first start of the game picks a preset for the card, unless one was picked here.
        public bool PresetKnown => File.Exists(RayFile) || changed.Contains("ray");
        public void UsePreset(string name)
        {
            if (!Presets.Contains(name) || !File.Exists(PresetFile(name))) return;
            var on = FlatJson.Get(ray, "enabled");
            ray = FlatJson.Set(File.ReadAllText(PresetFile(name)), "name", "\"" + name + "\"");
            if (on != null) ray = FlatJson.Set(ray, "enabled", on);
            raySet = FlatJson.Set(raySet, "preset", "\"" + name + "\"");
            changed.Add("ray"); changed.Add("rayset");
        }

        static readonly Dictionary<string, double[]> Detail = new Dictionary<string, double[]> { { "Performance", new[] { 0.6, 0.7, 0.8 } }, { "Game", new[] { 1.0, 1, 1 } }, { "Quality", new[] { 1.5, 1.3, 1 } }, { "Ultra", new[] { 2.5, 1.75, 1.25 } } };
        void UseDetail(string name)
        {
            if (!Detail.TryGetValue(name, out var v)) return;
            var lod = Json.Sub(suite, "lod");
            lod["mesh"] = v[0]; lod["grassDistance"] = v[1]; lod["drawDistance"] = v[2];
        }

        // One button for the whole look: ray tracing, detail, and the resolution DLSS starts from.
        public void Look(string name)
        {
            var i = Array.IndexOf(Presets, name);
            if (HasRay) UsePreset(name);
            Set(Find("suite:lod.preset"), "\"" + new[] { "Performance", "Game", "Quality", "Ultra" }[i] + "\"");
            Set(Find("game:GraphicUpscalingQuality"), new[] { "0.5", "0.58", "0.667", "0.667" }[i]);
        }
        public string LookNow() => Presets.FirstOrDefault(n =>
        {
            var i = Array.IndexOf(Presets, n);
            return (!HasRay || (PresetKnown && Preset == n)) && Get(Find("suite:lod.preset")) == "\"" + new[] { "Performance", "Game", "Quality", "Ultra" }[i] + "\"" && Get(Find("game:GraphicUpscalingQuality")) == new[] { "0.5", "0.58", "0.667", "0.667" }[i];
        });

        public bool Shown(Option o) => (o.Store != "ray" && o.Store != "rayset" || HasRay) && (o.Store != "warp" || HasWarp) && (!o.Key.StartsWith("BeamNGNative") || HasZip);

        // Back to what the suite starts with. The game's own settings stay.
        public void Reset(string page)
        {
            if (page == "Ray tracing" && HasRay) UsePreset(Preset);
            foreach (var o in All.Where(o => o.Page == page && o.Default != null && o.Store != "game" && Shown(o)).OrderBy(o => o.Key == "lod.preset" ? 1 : 0)) Set(o, o.Default);
        }

        // For a friend, or to come back to.
        public string Export() => Json.Text(new Dictionary<string, object> { { "hub", 1 }, { "preset", HasRay ? Preset : null }, { "values", All.Where(Shown).Select(o => new { o.Id, V = Get(o) }).Where(x => x.V != null).ToDictionary(x => x.Id, x => Json.Parse(x.V)) } });
        public int Import(string text)
        {
            var values = Json.Sub(Json.Object(text), "values") ?? throw new Exception("That isn't a settings file of this hub.");
            if (HasRay) UsePreset(Json.Str(Json.Object(text), "preset"));
            var n = 0;
            foreach (var o in All.Where(Shown).OrderBy(o => o.Key == "lod.preset" ? 0 : 1))
                if (values.TryGetValue(o.Id, out var v) && v != null && o.Clean(Json.Text(v)) is string raw) { Set(o, raw); n++; }
            // Its own detail values make it Custom, equal ones don't.
            if (values.TryGetValue("suite:lod.preset", out var lod) && lod is string s && s != "Custom") Set(Find("suite:lod.preset"), Json.Text(s));
            return n;
        }

        // ---------------------------------------------------------------- the list

        public static Option Find(string id) => All.First(o => o.Id == id);
        public static readonly string[] Pages = { "Ray tracing", "DLSS", "Frame Warp", "Detail", "Overlay", "Sound", "Wheel", "Tires", "Advanced" };
        public static readonly List<Option> All = Make();

        static List<Option> Make()
        {
            var all = new List<Option>();
            string page = null, group = null, store = null;
            void In(string p, string gr, string s) { page = p; group = gr; store = s; }
            Option Add(string key, string label, Kind kind, string hint, string def) { var o = new Option { Page = page, Group = group, Store = store, Key = key, Label = label, Kind = kind, Hint = hint, Default = def }; all.Add(o); return o; }
            void Check(string key, string label, string def = null, string hint = "") => Add(key, label, Kind.Check, hint, def);
            void Slide(string key, string label, double min, double max, double step, string unit = "", string hint = "", string def = null, double scale = 1) { var o = Add(key, label, Kind.Slider, hint, def); o.Min = min; o.Max = max; o.Step = step; o.Unit = unit; o.Scale = scale; }
            void Pick(string key, string label, string choices, string def = null, string hint = "") { var o = Add(key, label, Kind.Choice, hint, def); o.Choices = choices.Split('|').Select(c => c.Split('=')).ToArray(); }
            const string Size = "1=Full|2=Half|4=Quarter";

            In("Ray tracing", "Ray tracing", "ray");
            Check("enabled", "Ray tracing");
            In("Ray tracing", "Reflections", "ray");
            Check("reflections", "Ray traced reflections", null, "Keep the game's own screen-space reflections off");
            Pick("reflectionScale", "Resolution", Size);
            Slide("reflectionRange", "Range", 20, 1000, 10, " m");
            Slide("reflectionStrength", "Strength", 0, 2, 0.05);
            Slide("maxRoughness", "Roughest surface that reflects", 0.1, 1, 0.05);
            Check("bothLobes", "Trace clear coat and base paint separately", null, "Cleaner paint, more rays");
            In("Ray tracing", "Light", "ray");
            Check("gi", "Ray traced global illumination", null, "Includes ambient occlusion: keep the game's off or low");
            Pick("giScale", "Resolution", Size + "|8=Eighth");
            Slide("giRays", "Rays per pixel in the open", 1, 8, 1);
            Slide("giDarkRays", "Rays in dark and closed places", 1, 16, 1, "", "Raise it if places under cars or indoors are grainy");
            Slide("giBounces", "Bounces", 1, 4, 1);
            Slide("giRange", "Range", 10, 500, 10, " m");
            Slide("secondBounceRange", "Range after the first bounce", 5, 500, 5, " m");
            Slide("giStrength", "Strength", 0, 2, 0.05);
            In("Ray tracing", "Shadows", "ray");
            Check("sunShadows", "Ray traced sun shadows");
            Slide("sunShadowRange", "Sun range, the game's shadows beyond", 10, 400, 5, " m");
            Slide("sunShadowReach", "Length of traced sun shadows", 0.2, 20, 0.1, " m", "Longer shadows are the game's own. Raising this can bring back dark patches in shadows");
            Slide("sunAngle", "Sun size", 0, 2, 0.01, "\u00B0", "Larger makes softer edges. The real sun is 0.53");
            Check("localShadows", "Shadows from lamps");
            Pick("shadowScope", "Where", "0=Sun only|1=Your car|2=Everywhere");
            In("Ray tracing", "Surfaces", "ray");
            Slide("paintRoughness", "Paint roughness", 0.02, 0.5, 0.01);
            Slide("worldRoughness", "World roughness", 0.1, 1, 0.05);
            Slide("wetness", "Wet ground", 0, 1, 0.05);
            In("Ray tracing", "Limits", "ray");
            Slide("rayBudgetMs", "Time limit for the rays", 0, 30, 0.5, " ms", "Over it the light gets fewer rays for a while. 0 is no limit");
            Slide("vramBudgetMB", "Video memory budget", 4096, 16384, 256, " MB");
            In("Ray tracing", "Keys", "rayset");
            Pick("overlayKey", "BeamRT's own window", "45=Insert|36=Home|35=End|46=Delete|33=Page Up|34=Page Down", "45");
            Pick("safeKey", "Safe mode, everything off at once", string.Join("|", Enumerable.Range(1, 12).Select(i => 0x6F + i + "=F" + i)), "117");
            Check("safeShift", "Safe mode needs Shift as well", "true");

            In("DLSS", "Upscaling", "game");
            Check("BeamNGNativeNR", "DLSS 5", null, "Neural rendering: the best picture, and the slowest. Off uses DLSS 4.5, for speed");
            Pick("GraphicUpscalingQuality", "Upscaling", "1=DLAA|0.667=Quality|0.58=Balanced|0.5=Performance|0.333=Ultra perf.", null, "Lower is faster and softer");
            Slide("GraphicUpscalingSharpness", "Sharpness", 0, 1, 0.05);
            store = "suite";
            Pick("dlss.model", "Model while DLSS 5 is off", "0=Automatic|1=DLSS 4.5|2=M|3=L|4=DLSS 4", "0", "Automatic uses DLSS 4 on RTX 20 and 30 cards");
            In("DLSS", "DLSS 5", "game");
            Slide("BeamNGNativeNRStrength", "Intensity", 0, 1, 0.05);
            Pick("BeamNGNativeNRStyle", "Style", "0=Default|1=Natural|2=Cinematic");
            Slide("BeamNGNativeNRScale", "Processing resolution", 0.5, 1, 0.05, "", "Lower is faster");
            Pick("BeamNGNativeNRModel", "Model", "1=Full|2=Light", null, "Light is faster");
            In("DLSS", "Frame generation", "game");
            Pick("BeamNGNativeFG", "Frame generation", "0=Off|2=2x|3=3x|4=4x|5=5x|6=6x");
            Pick("BeamNGNativeFGMode", "Mode", "0=Fixed|1=Dynamic|2=Auto (legacy)", null, "Dynamic changes the multiplier to hold a frame rate");
            Slide("BeamNGNativeFGTarget", "Frame rate for Dynamic, 0 is your monitor's", 0, 360, 5, " fps");
            Pick("BeamNGNativeFGReflex", "Reflex with frame generation", "1=On|2=On + Boost");
            Check("BeamNGNativeFGWheelStability", "Steadier wheels");

            In("Frame Warp", "Frame Warp", "suite");
            Check("warp.enabled", "Frame Warp", "true", "The camera answers sooner. F4 switches it in the game");
            Slide("warp.reduction", "Latency reduction", 0, 1, 0.05, "%", "Higher takes back more delay and stretches the screen's edges more", "0.5", 100);
            Slide("warp.edgeBlur", "Edge blur", 0, 2, 0.1, "", "", "1.5");
            Pick("warp.clean", "Clean warp", "0=Off|1=Auto|2=Small turns", "2");
            Check("warp.withFrameGen", "Warp generated frames too", "true");
            Check("warp.followCamera", "Mouse follows the game camera", "true");
            In("Frame Warp", "Reflex", "suite");
            Pick("reflex.mode", "Reflex", "\"off\"=Off|\"on\"=On|\"boost\"=On + Boost", "\"on\"", "Without Zip's mod. With it, set Reflex under DLSS");
            In("Frame Warp", "More", "warp");
            Slide("MaxAngle", "Largest correction", 1, 45, 1, "\u00B0", "", "20");
            Check("UseGameDepth", "Use the game's depth", "true");
            Check("HudEnable", "Keep the HUD in place", "true");
            Slide("HudThreshold", "Colour difference that counts as HUD", 0.005, 0.2, 0.005, "", "", "0.03");
            Slide("HudDilate", "Border around the HUD", 0, 4, 1, " px", "", "1");
            Check("SkipWhenCursorVisible", "Pause while a mouse cursor shows", "true");
            Pick("PresentMode", "Presentation", "0=In the game's frames|1=On its own", "0");
            Slide("PresentFpsCap", "Rate on its own, 0 is your monitor's", 0, 500, 5, " fps", "", "0");

            In("Detail", "Detail and draw distance", "suite");
            Check("lod.enabled", "Change level of detail", "true");
            Pick("lod.preset", "Preset", "\"Performance\"=Performance|\"Game\"=Game|\"Quality\"=Quality|\"Ultra\"=Ultra|\"Custom\"=Custom", "\"Game\"");
            Slide("lod.mesh", "Object detail", 0.25, 4, 0.05, "x", "", "1");
            Slide("lod.grassDistance", "Grass distance", 0.25, 3, 0.05, "x", "", "1");
            Slide("lod.drawDistance", "Draw distance", 0.05, 2, 0.05, "x", "", "1");
            store = "game";
            Slide("GraphicGrassDensity", "Grass density", 0, 1, 0.05);

            In("Overlay", "Stats overlay", "suite");
            Check("overlay.enabled", "Show the overlay", "true");
            Pick("overlay.corner", "Corner", "\"topleft\"=Top left|\"topright\"=Top right|\"bottomleft\"=Bottom left|\"bottomright\"=Bottom right", "\"topright\"");
            foreach (var i in new[] { "rendered=Rendered FPS", "shown=Shown FPS", "frametime=Frame time", "latency=PC latency", "gpu=GPU use", "vram=Video memory", "cpu=CPU frame time", "graph=Frame time graph" }) Check("overlay." + i.Split('=')[0], i.Split('=')[1], "true");
            In("Overlay", "F3 menu", "suite");
            Slide("menu.scale", "Size", 0.75, 1.75, 0.05, "", "", "1");
            Slide("menu.opacity", "Opacity", 0.5, 1, 0.02, "", "", "0.94");

            In("Sound", "Engine sound from the Sounds page", "suite");
            Check("sound.enabled", "Use it", "true", "Off gives every car its own sound back");
            Check("sound.every", "In every petrol car", "false", "Off leaves cars their own sound, except those you switch on with F3 while sitting in them");
            Pick("sound.pick", "Sound", string.Join("|", SoundSpec.Presets.Select((p, i) => i + 1 + "=" + p.Name)) + "|" + (SoundSpec.Presets.Length + 1) + "=" + SoundMod.Own, "1", "Your own is the one you made last on the Sounds page");
            Check("sound.match", "Engines from the hub play their own", "true", "Off treats them like any other car");
            Slide("sound.volume", "Engine volume", 0, 1, 0.05, "%", "", "1", 100);
            Slide("sound.pops", "Pops and bangs, how many", 0, 1, 0.05, "%", "Off the pedal, on upshifts and at the limiter", "0.8", 100);
            Slide("sound.bangs", "Pops and bangs, how loud", 0, 2, 0.05, "%", "", "1", 100);
            Check("sound.diesel", "Diesels too", "false");
            In("Wheel", "Force feedback", "suite");
            Check("wheel.enabled", "Fine tuning", "true", "Strength, smoothing and the rest of the game's own wheel settings are in the game: press F3 and pick Wheel");
            Slide("wheel.tyres", "Force from the tyres", 0, 3, 0.05, "%", "What the tyres and suspension do to the wheel, next to everything else", "1", 100);
            Slide("wheel.light", "Lighter when the front slides", 0, 1, 0.05, "%", "", "0", 100);
            Slide("wheel.compress", "Round off peaks from", 0.3, 1, 0.05, "%", "Of the limit. Lower keeps detail in hard corners and softens hits", "0.9", 100);
            Slide("wheel.limit", "Largest force", 0.1, 1, 0.05, "%", "The wheel never pulls harder than this, also in a crash", "1", 100);
            Slide("wheel.fullSpeed", "Full strength from", 1, 60, 1, " km/h", "Below it the force fades to that of a parked car", "5");
            Check("wheel.parkingOwn", "Set the strength while parked", "false", "Off leaves it to the game");
            Slide("wheel.parking", "Strength while parked", 0, 1.5, 0.05, "%", "", "0.3", 100);
            In("Wheel", "Vibrations", "suite");
            Slide("wheel.road", "Bumps and kerbs", 0, 1, 0.05, "%", "", "0", 100);
            Slide("wheel.slide", "Sliding front tyres", 0, 1, 0.05, "%", "", "0", 100);
            Slide("wheel.abs", "ABS", 0, 1, 0.05, "%", "", "0", 100);
            Slide("wheel.engine", "Engine", 0, 1, 0.05, "%", "Strongest at idle", "0", 100);
            In("Tires", "While driving", "suite");
            Check("tires.enabled", "Tire editor", "true", "Rubber, sidewall, tread and air are picked in the game for the car you sit in: press F3 and pick Tires");
            Check("tires.heat", "Heat", "true", "Grip and pressure follow the temperature of the tire, in cars with tires of your own");
            Check("tires.warm", "Start warm", "false", "As if they came out of tire warmers");
            Check("tires.water", "Float on wet roads", "true", "Aquaplaning at speed, by pressure, width and tread");
            Slide("tires.wear", "Wear", 0, 50, 1, " times as fast", "1 is real: a set lasts for hours. 0 is none", "1");
            In("Advanced", "Updates", "suite");
            Check("menu.updates", "Update the suite by itself", "true", "Looks for a newer version when the game starts and installs it after you close the game");
            In("Advanced", "Ray tracing", "ray");
            Check("rayReconstruction", "DLSS Ray Reconstruction, the denoiser");
            Slide("meshStep", "Screen mesh, pixels between points", 2, 8, 1, "", "Lower follows shapes more closely and costs more");
            Slide("cacheRange", "Remembered surroundings", 50, 1000, 10, " m");
            Slide("cacheRefresh", "Frames between their updates", 1, 8, 1);
            return all;
        }
    }
}
