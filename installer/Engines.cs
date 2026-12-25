using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;

namespace PerfSuite.Setup
{
    // A long block: how big the engine is, what it takes and how high it goes.
    class BlockSpec
    {
        public string Id, Name; public double Size = 1, Rating, Friction = 1, Inertia = 1; public int Rpm, Value;
    }

    // What feeds the engine. Air: more of it without boost, 0 to 1. Psi: boost at full power.
    class FeedSpec
    {
        public enum How { Air, Turbo, Roots, Centrifugal }
        public string Id, Name; public How Kind; public double Air, Psi, Min, Max; public int Value;
        public double Full = 0.45;    // the share of the redline where a turbo has its boost
        public double Lag = 1;        // how heavy its wheel is
        public double Look;           // which of the car's own parts it looks like: 0 the first, 1 the last
    }

    // One engine. Curve is what comes out at the flywheel without boost, in Nm.
    class EngineSpec
    {
        public string Key, Name, Size, Sound, About;
        public int Cylinders, Idle, Redline, SportRedline, TopRedline, Mass, Value;
        public bool Inline;
        public double Inertia, Friction, Drag, Brake;
        public double[,] Curve;
        public BlockSpec[] Blocks;
        public FeedSpec[] Feeds;

        static BlockSpec B(string id, string name, double size, double rating, int rpm, int value, double friction = 1, double inertia = 1) => new BlockSpec { Id = id, Name = name, Size = size, Rating = rating, Rpm = rpm, Value = value, Friction = friction, Inertia = inertia };
        static FeedSpec Air(string id, string name, double air, int value, double look) => new FeedSpec { Id = id, Name = name, Kind = FeedSpec.How.Air, Air = air, Value = value, Look = look };
        static FeedSpec Turbo(string id, string name, double psi, double min, double max, double full, double lag, int value, double look) => new FeedSpec { Id = id, Name = name, Kind = FeedSpec.How.Turbo, Psi = psi, Min = min, Max = max, Full = full, Lag = lag, Value = value, Look = look };
        static FeedSpec Blower(FeedSpec.How how, string id, string name, double psi, double min, double max, int value, double look) => new FeedSpec { Id = id, Name = name, Kind = how, Psi = psi, Min = min, Max = max, Value = value, Look = look };
        const FeedSpec.How Roots = FeedSpec.How.Roots, Centrifugal = FeedSpec.How.Centrifugal;

        // One for each sound in SoundSpec.Presets. The first of the blocks and feeds is what the engine comes with.
        public static readonly EngineSpec[] All =
        {
            new EngineSpec
            {
                Key = "sv8", Name = "Street Race V8", Size = "5.0L", Sound = "Street Race V8", About = "High-revving race V8. Likes to be kept above 5000 rpm",
                Cylinders = 8, Idle = 900, Redline = 8000, SportRedline = 8300, TopRedline = 9500, Mass = 205, Value = 18500, Inertia = 0.13, Friction = 20, Drag = 0.030, Brake = 48,
                Curve = new double[,] { { 500, 150 }, { 1000, 300 }, { 2000, 392 }, { 3000, 452 }, { 4000, 500 }, { 5000, 530 }, { 5500, 535 }, { 6500, 520 }, { 7500, 478 }, { 8000, 445 }, { 8500, 408 }, { 9500, 318 }, { 11000, 170 } },
                Blocks = new[] { B("stock", "Stock 5.0L Block", 1, 920, 0, 3500), B("forged", "Forged 5.0L Block", 1, 1200, 300, 8900, 1.05, 1.04), B("stroker", "Forged 5.4L Stroker Block", 1.08, 1300, 0, 11800, 1.08, 1.08), B("race", "Billet 5.0L Race Block", 1, 2100, 900, 24500, 1.1, 0.95) },
                Feeds = new[]
                {
                    Air("stock", "Stock Intake", 0, 900, 0), Air("sport", "Cold Air Intake", 0.5, 1900, 0.5), Air("race", "Individual Throttle Bodies", 1, 6900, 1),
                    Blower(Centrifugal, "sc1", "Stage 1 Supercharger", 7, 0, 0, 7400, 0), Blower(Roots, "sc2", "Stage 2 Supercharger", 13, 8, 18, 11900, 0.6),
                    Turbo("tt1", "Stage 1 Twin Turbo", 9, 0, 0, 0.4, 1, 10900, 0), Turbo("tt2", "Stage 2 Twin Turbo", 16, 10, 22, 0.48, 1.4, 15900, 0.5), Turbo("tt3", "Race Twin Turbo", 24, 12, 36, 0.58, 2.1, 24900, 1),
                },
            },
            new EngineSpec
            {
                Key = "bb8", Name = "Big Block V8", Size = "8.2L", Sound = "Big Block V8", About = "Huge torque from idle, done early. The one for burnouts and drag strips",
                Cylinders = 8, Idle = 750, Redline = 5800, SportRedline = 6100, TopRedline = 7600, Mass = 305, Value = 12500, Inertia = 0.27, Friction = 30, Drag = 0.045, Brake = 75,
                Curve = new double[,] { { 500, 330 }, { 1000, 560 }, { 2000, 682 }, { 3000, 752 }, { 3800, 770 }, { 4500, 745 }, { 5300, 672 }, { 5800, 598 }, { 6500, 490 }, { 7500, 345 }, { 9000, 170 } },
                Blocks = new[] { B("stock", "Stock 8.2L Block", 1, 1050, 0, 3200), B("forged", "Forged 8.2L Block", 1, 1700, 300, 7900, 1.05, 1.04), B("stroker", "Forged 9.4L Stroker Block", 1.15, 1900, 200, 12900, 1.1, 1.12), B("race", "Billet 10.3L Drag Block", 1.26, 3600, 800, 32000, 1.2, 1.1) },
                Feeds = new[]
                {
                    Air("stock", "Four-Barrel Carburetor", 0, 700, 0), Air("sport", "Twin Carburetors", 0.5, 1800, 0.6), Air("race", "Tunnel Ram", 1, 4200, 1),
                    Blower(Roots, "sc1", "Street Blower", 6, 0, 0, 5600, 0), Blower(Roots, "sc2", "Big Street Blower", 12, 8, 16, 8900, 0.5), Blower(Roots, "sc3", "Drag Blower", 22, 14, 34, 17900, 1),
                    Turbo("tt1", "Twin Turbo", 12, 7, 18, 0.45, 1.5, 13900, 0.5), Turbo("tt2", "Drag Twin Turbo", 25, 12, 40, 0.58, 2.6, 26500, 1),
                },
            },
            new EngineSpec
            {
                Key = "ts6", Name = "Tuner Straight Six", Size = "3.0L", Sound = "Tuner Straight Six", About = "Twin-turbo iron six. Mild as it comes, takes more boost than anything its size",
                Cylinders = 6, Inline = true, Idle = 800, Redline = 7000, SportRedline = 7400, TopRedline = 9000, Mass = 225, Value = 11500, Inertia = 0.15, Friction = 17, Drag = 0.026, Brake = 40,
                Curve = new double[,] { { 500, 95 }, { 1000, 165 }, { 2000, 220 }, { 3000, 250 }, { 4000, 266 }, { 4800, 270 }, { 5600, 258 }, { 6500, 236 }, { 7200, 213 }, { 8000, 183 }, { 9000, 142 }, { 10500, 80 } },
                Blocks = new[] { B("stock", "Stock 3.0L Iron Block", 1, 780, 0, 2900), B("forged", "Forged 3.0L Block", 1, 1200, 400, 8200, 1.05, 1.03), B("stroker", "Forged 3.4L Stroker Block", 1.13, 1350, 200, 11900, 1.09, 1.08), B("race", "Billet 3.2L Race Block", 1.07, 2100, 1100, 27500, 1.12, 1) },
                Feeds = new[]
                {
                    Turbo("stock", "Stock Twin Turbo", 11, 0, 0, 0.36, 0.7, 2600, 0), Turbo("t1", "Stage 1 Turbo", 17, 10, 20, 0.44, 1.1, 5400, 0.4), Turbo("t2", "Stage 2 Turbo", 25, 14, 30, 0.52, 1.6, 8900, 0.7), Turbo("t3", "Race Turbo", 38, 18, 50, 0.62, 2.4, 14900, 1),
                    Air("na", "Turbo Delete Intake", 0.4, 900, 0), Air("itb", "Individual Throttle Bodies", 1, 5200, 1),
                },
            },
            new EngineSpec
            {
                Key = "rf4", Name = "Rally Four", Size = "2.0L", Sound = "Rally Four", About = "Turbo four from the special stages, with anti-lag for the exits of hairpins",
                Cylinders = 4, Inline = true, Idle = 900, Redline = 7000, SportRedline = 7400, TopRedline = 8800, Mass = 150, Value = 9800, Inertia = 0.10, Friction = 13, Drag = 0.020, Brake = 32,
                Curve = new double[,] { { 500, 65 }, { 1000, 108 }, { 2000, 152 }, { 3000, 180 }, { 4000, 191 }, { 5000, 188 }, { 6000, 175 }, { 7000, 153 }, { 8000, 126 }, { 9000, 97 }, { 10500, 55 } },
                Blocks = new[] { B("stock", "Stock 2.0L Block", 1, 500, 0, 2400), B("forged", "Forged 2.0L Block", 1, 760, 400, 6200, 1.05, 1.03), B("stroker", "Forged 2.3L Stroker Block", 1.14, 850, 100, 8400, 1.09, 1.08), B("race", "Billet 2.1L Race Block", 1.05, 1300, 1000, 19500, 1.12, 0.97) },
                Feeds = new[]
                {
                    Turbo("stock", "Stock Turbo", 18, 0, 0, 0.42, 0.7, 1900, 0), Turbo("t1", "Rally Turbo", 23, 14, 27, 0.42, 0.75, 5200, 0.5), Turbo("t2", "Stage 2 Turbo", 29, 16, 34, 0.52, 1.2, 7900, 0.7), Turbo("t3", "Race Turbo", 40, 20, 52, 0.62, 1.9, 12900, 1),
                    Air("na", "Turbo Delete Intake", 0.4, 700, 0), Air("itb", "Individual Throttle Bodies", 1, 3900, 1),
                },
            },
            new EngineSpec
            {
                Key = "v10", Name = "Screaming V10", Size = "5.2L", Sound = "Screaming V10", About = "Supercar V10. Power keeps climbing all the way to the limiter",
                Cylinders = 10, Idle = 950, Redline = 8700, SportRedline = 9000, TopRedline = 10500, Mass = 220, Value = 34000, Inertia = 0.13, Friction = 22, Drag = 0.030, Brake = 52,
                Curve = new double[,] { { 500, 150 }, { 1000, 300 }, { 2000, 392 }, { 3000, 440 }, { 4000, 490 }, { 5000, 530 }, { 6500, 560 }, { 7500, 550 }, { 8250, 527 }, { 8700, 498 }, { 9500, 428 }, { 10500, 335 }, { 12000, 190 } },
                Blocks = new[] { B("stock", "Stock 5.2L Block", 1, 1080, 0, 6900), B("forged", "Forged 5.2L Block", 1, 1450, 300, 14900, 1.05, 1.03), B("stroker", "Forged 5.7L Stroker Block", 1.09, 1550, 0, 18900, 1.08, 1.08), B("race", "Billet 5.2L Race Block", 1, 2400, 1000, 39500, 1.1, 0.94) },
                Feeds = new[]
                {
                    Air("stock", "Stock Intake", 0, 1500, 0), Air("sport", "Sport Intake", 0.5, 3400, 0.5), Air("race", "Race Airbox", 1, 8900, 1),
                    Blower(Centrifugal, "sc1", "Supercharger", 8, 0, 0, 12900, 0.5),
                    Turbo("tt1", "Stage 1 Twin Turbo", 9, 0, 0, 0.4, 1, 17900, 0), Turbo("tt2", "Stage 2 Twin Turbo", 16, 10, 22, 0.48, 1.4, 24900, 0.6), Turbo("tt3", "Race Twin Turbo", 25, 12, 38, 0.58, 2.1, 36500, 1),
                },
            },
        };

        public string Title => Name + " " + Size;
        public double At(double rpm)
        {
            int n = Curve.GetLength(0);
            if (rpm <= 0) return 0;
            double r0 = 0, t0 = 0;
            for (int i = 0; i < n; i++) { if (rpm <= Curve[i, 0]) return t0 + (Curve[i, 1] - t0) * (rpm - r0) / (Curve[i, 0] - r0); r0 = Curve[i, 0]; t0 = Curve[i, 1]; }
            return t0;
        }
        public double Peak => Enumerable.Range(0, Curve.GetLength(0)).Max(i => Curve[i, 1]);
        public int MaxRpm => Redline + 200;
    }

    // Makes engines that fit the cars of the installed game. Where an engine sits, its mounts, its shape and its gearbox come from the car's
    // own engine, read from the game on this PC; what it does and what can be fitted to it comes from EngineSpec.
    static class EngineMod
    {
        public const string Id = "PFSENGINES1", File_ = "hub_engines.zip";
        // Not cars one would fit these to, or without a petrol engine to go by.
        static readonly string[] Not = { "simple_traffic", "citybus", "us_semi", "dumptruck", "car_crusher", "large_roller", "md_series", "wl40", "engine_props", "atv", "utv" };

        public class Part { public string Folder, Name; public JMap Body; }

        public class Garage
        {
            public readonly List<Part> Parts = new List<Part>();
            readonly Dictionary<string, List<Part>> bySlot = new Dictionary<string, List<Part>>();
            public void Add(string folder, JMap file)
            {
                foreach (var x in file.Items)
                {
                    if (!(x.Value is JMap body)) continue;
                    var p = new Part { Folder = folder, Name = x.Key, Body = body };
                    Parts.Add(p);
                    foreach (var t in Types(body)) { var k = folder + "|" + t; if (!bySlot.TryGetValue(k, out var l)) bySlot[k] = l = new List<Part>(); l.Add(p); }
                }
            }
            public List<Part> For(string folder, IEnumerable<string> types) => types.SelectMany(t => new[] { folder, "common" }.Distinct().SelectMany(f => bySlot.TryGetValue(f + "|" + t, out var l) ? l : new List<Part>())).Distinct().ToList();
        }

        static IEnumerable<string> Types(JMap part) => part["slotType"] is string s ? new[] { s } : part["slotType"] is List<object> l ? l.OfType<string>() : new string[0];

        // Reads every part next to an engine from the game's vehicles.
        public static Garage Read(string vehicles, Action<int, string> step = null, Action check = null)
        {
            var g = new Garage();
            var zips = Directory.GetFiles(vehicles, "*.zip").OrderBy(f => f, StringComparer.OrdinalIgnoreCase).Where(f => !Not.Contains(Path.GetFileNameWithoutExtension(f))).ToArray();
            for (int i = 0; i < zips.Length; i++)
            {
                check?.Invoke();
                step?.Invoke(60 * i / zips.Length, "Reading " + Path.GetFileNameWithoutExtension(zips[i]));
                using (var z = ZipFile.OpenRead(zips[i]))
                    foreach (var e in z.Entries.Where(e => e.FullName.EndsWith(".jbeam", StringComparison.OrdinalIgnoreCase)).OrderBy(e => e.FullName, StringComparer.Ordinal))
                    {
                        var at = e.FullName.Split('/');
                        if (at.Length < 3 || !at[0].Is("vehicles")) continue;
                        string text;
                        using (var r = new StreamReader(e.Open())) text = r.ReadToEnd();
                        if (text.IndexOf("\"mainEngine\"", StringComparison.Ordinal) < 0) continue;
                        // A file the game itself can't read either is no reason to stop.
                        try { g.Add(at[1], JBeam.Parse(text)); } catch (FormatException) { }
                    }
            }
            return g;
        }

        // ---------------------------------------------------------------- the car's own engine to go by

        public class Fit { public string Folder, Slot; public List<Part> Engines = new List<Part>(); }

        public static List<Fit> Fits(Garage g)
        {
            var all = new List<Fit>();
            foreach (var p in g.Parts)
            {
                var m = p.Body.Map("mainEngine");
                var slot = p.Body.Str("slotType");
                if (m == null || slot == null || !slot.EndsWith("_engine") || !m.Has("torque") || m.Str("requiredEnergyType") != "gasoline" || Rows(p.Body, out _).Count == 0) continue;
                if (!(p.Body.List("powertrain") ?? new List<object>()).OfType<List<object>>().Any(r => r.Count > 1 && r[0] as string == "combustionEngine" && r[1] as string == "mainEngine")) continue;
                var f = all.FirstOrDefault(x => x.Folder == p.Folder && x.Slot == slot);
                if (f == null) all.Add(f = new Fit { Folder = p.Folder, Slot = slot });
                f.Engines.Add(p);
            }
            return all.OrderBy(f => f.Folder + "|" + f.Slot, StringComparer.Ordinal).ToList();
        }

        static int Cylinders(Part p) => (int)(p.Body.Map(p.Body.Map("mainEngine").Str("soundConfig") ?? "soundConfig")?.Num("fundamentalFrequencyCylinderCount") ?? 0);

        // The one that looks most like it: cylinders first, then in line or not, then the newer kind that revs higher, or the biggest for a big one.
        public static Part Like(Fit f, EngineSpec s) => f.Engines.OrderBy(p => Math.Abs(Cylinders(p) - s.Cylinders)).ThenBy(p => s.Inline == System.Text.RegularExpressions.Regex.IsMatch(p.Name, "_v\\d")).ThenByDescending(p => s.Mass > 280 ? Weight(p.Body.List("nodes")) : p.Body.Map("mainEngine").Num("maxRPM")).First();

        // The slots of a part, whichever of the two ways it has them. columns: where type, default and name are.
        static List<List<object>> Rows(JMap part, out bool two)
        {
            two = part.List("slots2") != null;
            return ((two ? part.List("slots2") : part.List("slots")) ?? new List<object>()).Skip(1).OfType<List<object>>().ToList();
        }
        static IEnumerable<string> Allowed(List<object> row, bool two) => two ? (row[1] as List<object>)?.OfType<string>() ?? new string[0] : new[] { row[0] as string };
        static List<object> Slot(bool two, string type, string def, string title, JMap more = null)
        {
            var r = two ? JBeam.Row(type, JBeam.Row(type), JBeam.Row(), def, title) : JBeam.Row(type, def, title);
            if (more != null) r.Add(more);
            return r;
        }

        static string KindOf(Garage g, string folder, List<object> row, bool two)
        {
            var types = Allowed(row, two).ToList();
            var parts = g.For(folder, types).Select(p => p.Body).ToList();
            if (parts.Any(b => b.Map("mainEngine")?.Has("revLimiterRPM") == true)) return "ecu";
            if (types.Any(t => t.Contains("intake"))) return "intake";
            if (types.Any(t => t.Contains("internals"))) return "block";
            return types.Any(t => t.Contains("_ecu")) ? "ecu" : null;
        }

        // ---------------------------------------------------------------- the parts

        static JMap Map(params object[] pairs) { var m = new JMap(); for (int i = 0; i < pairs.Length; i += 2) m[(string)pairs[i]] = pairs[i + 1] is int n ? new JNum(n) : pairs[i + 1] is double d ? new JNum(d) : pairs[i + 1]; return m; }
        static JMap Info(string name, int value) => Map("authors", "BeamNG Mods Hub", "name", name, "value", value);
        static List<object> Table(IEnumerable<double[]> rows, string second = "torque") { var l = JBeam.Row(JBeam.Row("rpm", second)); l.AddRange(rows.Select(r => (object)r.Select(v => (object)new JNum(Math.Round(v, 3))).ToList())); return l; }
        static List<object> Variables(params List<object>[] rows) { var l = JBeam.Row(JBeam.Row("name", "type", "unit", "category", "default", "min", "max", "title", "description")); l.AddRange(rows); return l; }
        static List<object> Range(string name, string unit, double def, double min, double max, double step, string title, string about) => JBeam.Row(name, "range", unit, "Engine", new JNum(def), new JNum(min), new JNum(max), title, about, Map("stepDis", step));

        // At the flywheel friction is already gone; the game takes it off itself, so it goes back on here.
        static List<object> Torque(EngineSpec s, BlockSpec b)
        {
            var rows = new List<double[]> { new double[] { 0, 0 } };
            for (int rpm = 500; rpm <= 12000; rpm += 500) rows.Add(new[] { rpm, s.At(rpm) * b.Size + (s.Friction + s.Drag * rpm * Math.PI / 30) * b.Friction });
            return Table(rows);
        }

        static readonly double[,] Street = { { 0, 1 }, { 0.3, 1 }, { 0.5, 1.02 }, { 0.75, 1.05 }, { 1, 1.07 }, { 1.3, 1.09 } };
        static readonly double[,] Sport = { { 0, 1 }, { 0.3, 0.96 }, { 0.5, 1 }, { 0.75, 1.07 }, { 1, 1.13 }, { 1.3, 1.18 } };
        static readonly double[,] Race = { { 0, 1 }, { 0.15, 0.88 }, { 0.3, 0.88 }, { 0.5, 0.96 }, { 0.75, 1.09 }, { 1, 1.2 }, { 1.3, 1.32 } };
        // Extra torque of a freer intake as a share of the engine's best, at shares of the redline.
        static readonly double[,] Freer = { { 0, 0 }, { 0.15, -0.005 }, { 0.3, -0.01 }, { 0.6, 0.05 }, { 0.85, 0.09 }, { 1, 0.11 }, { 1.3, 0.12 } };
        static IEnumerable<double[]> Scale(double[,] t, double rpm, double by) => Enumerable.Range(0, t.GetLength(0)).Select(i => new[] { Math.Round(t[i, 0] * rpm / 50) * 50, t[i, 1] * by });

        static string P(EngineSpec s, string slot, string id) => "hub_" + s.Key + "_" + slot + (id == null ? "" : "_" + id);

        // What is the same for every car: blocks, camshafts, electronics, flywheels, anti-lag.
        static JMap Shared(EngineSpec s)
        {
            var file = new JMap();
            void Add(string slot, string id, string name, int value, JMap engine, params object[] more)
            {
                var part = Map("information", Info(name, value), "slotType", P(s, slot, null));
                for (int i = 0; i < more.Length; i += 2) part[(string)more[i]] = more[i + 1];
                if (engine != null) part["mainEngine"] = engine;
                file[P(s, slot, id)] = part;
            }
            foreach (var b in s.Blocks)
            {
                var strong = b.Rating / s.Blocks[0].Rating;
                Add("block", b.Id, b.Name, b.Value, Map("torque", Torque(s, b), "$+maxRPM", b.Rpm, "$*friction", b.Friction, "$*dynamicFriction", b.Friction, "$*inertia", b.Inertia, "$*engineBrakeTorque", b.Friction,
                    "maxTorqueRating", b.Rating, "maxOverTorqueDamage", b.Rating * 0.6, "cylinderWallTemperatureDamageThreshold", (int)Math.Min(190, 145 + 12 * strong), "headGasketDamageThreshold", 1500000 * Math.Min(1.6, strong), "pistonRingDamageThreshold", 1500000 * Math.Min(1.6, strong), "connectingRodDamageThreshold", 2000000 * Math.Min(1.6, strong)));
            }
            Add("heads", "stock", "Stock Heads and Camshafts", 1200, new JMap());
            Add("heads", "street", "Street Camshafts", 1900, Map("torqueModMult", Table(Scale(Street, s.Redline, 1)), "$+maxRPM", 200, "$+idleRPM", 25));
            Add("heads", "sport", "Ported Heads and Sport Camshafts", 4600, Map("torqueModMult", Table(Scale(Sport, s.Redline, 1)), "$+maxRPM", 450, "$+idleRPM", 75, "$+idleRPMRoughness", 20));
            Add("heads", "race", "Race Heads and Camshafts", 9800, Map("torqueModMult", Table(Scale(Race, s.Redline, 1)), "$+maxRPM", 900, "$+idleRPM", 200, "$+idleRPMRoughness", 60, "$*instantAfterFireCoef", 1.3, "$*sustainedAfterFireCoef", 1.3));

            JMap Shift(object rpm) => Map("highShiftUpRPM", rpm);
            Add("ecu", "stock", "Stock ECU", 850, Map("revLimiterRPM", s.Redline, "revLimiterType", "soft", "pfsPops", 0.6), "vehicleController", Shift(new JNum(s.Redline - 200)));
            Add("ecu", "sport", "Sport ECU", 2600, Map("revLimiterRPM", s.SportRedline, "revLimiterType", "timeBased", "revLimiterCutTime", 0.08, "pfsPops", 1, "$*instantAfterFireCoef", 1.5, "$*sustainedAfterFireCoef", 1.5), "vehicleController", Shift(new JNum(s.SportRedline - 150)));
            Add("ecu", "race", "Adjustable Race ECU", 7200,
                Map("revLimiterRPM", "$hubLimit", "revLimiterType", "timeBased", "revLimiterCutTime", "$hubCut", "idleRPM", "$hubIdle", "pfsPops", "$hubPops", "instantAfterFireCoef", "$=$hubPops*2", "sustainedAfterFireCoef", "$=$hubPops*1.6"),
                "variables", Variables(
                    Range("$hubLimit", "rpm", s.SportRedline, s.Redline * 0.6, s.TopRedline, 50, "Rev Limit", "Above what the block and camshafts allow, the engine loses power and breaks"),
                    Range("$hubCut", "s", 0.08, 0.02, 0.4, 0.01, "Rev Limit Cut Time", "Short is a fast stutter, long is a slow bang"),
                    Range("$hubIdle", "rpm", s.Idle + 100, s.Idle - 50, s.Idle + 700, 25, "Idle Speed", "Wilder camshafts need more"),
                    Range("$hubPops", "", 1, 0, 1.5, 0.05, "Pops and Bangs", "How much fuel burns in the exhaust off the pedal"),
                    Range("$hubLaunch", "rpm", s.Redline * 0.55, 2000, s.Redline * 0.9, 50, "Launch Control", "Engine speed held for a standing start with two-step on")),
                "controller", JBeam.Row(JBeam.Row("fileName"), JBeam.Row("twoStepLaunch", Map("rpmLimit", "$hubLaunch"))),
                "vehicleController", Shift("$=$hubLimit-150"));
            Add("flywheel", "stock", "Stock Flywheel", 350, new JMap());
            Add("flywheel", "light", "Lightweight Flywheel", 1100, Map("$*inertia", 0.82));
            Add("flywheel", "race", "Race Flywheel", 2400, Map("$*inertia", 0.66, "$+idleRPMRoughness", 20));
            if (s.Feeds.Any(f => f.Kind == FeedSpec.How.Turbo))
                Add("antilag", "race", "Anti-Lag System", 4800, null, "controller", JBeam.Row(JBeam.Row("fileName"), JBeam.Row("powertrainControl/antiLag", Map("name", "antiLag"))),
                    "antiLag", Map("turboTargetRPM", 125000, "minActiveEngineRPM", 2500, "minActiveWheelSpeed", 1, "maxActiveThrottleInput", 0.2, "minActiveBrakeInput", 0.2), "turbocharger", Map("maxAntilagPower", 9000));
            return file;
        }

        // How much of its boost becomes torque: less before it is up to speed, and less at the very top.
        static double Good(EngineSpec s, FeedSpec f, double rpm)
        {
            var x = rpm / s.Redline;
            return x < f.Full ? 0.55 + 0.42 * Math.Pow(x / f.Full, 1.2) : x < 0.8 ? 0.97 : Math.Max(0.6, 0.97 - 0.32 * (x - 0.8));
        }

        // Horsepower at the flywheel as it comes, and with the race parts and the biggest turbo at the boost it comes with. The game makes 6% more torque per psi.
        public static int Power(EngineSpec s, bool race)
        {
            var b = race ? s.Blocks.Last() : s.Blocks[0]; var f = race ? s.Feeds.Last(x => x.Kind == FeedSpec.How.Turbo) : s.Feeds[0];
            double Cams(double rpm) { var t = Scale(Race, s.Redline, 1).ToList(); int i = t.FindIndex(p => p[0] >= rpm); return i < 1 ? 1 : t[i - 1][1] + (t[i][1] - t[i - 1][1]) * (rpm - t[i - 1][0]) / (t[i][0] - t[i - 1][0]); }
            double At(double rpm)
            {
                double lost = (s.Friction + s.Drag * rpm * Math.PI / 30) * b.Friction, boost = f.Kind == FeedSpec.How.Turbo ? 1 + 0.06 * (f.Psi + 0.5) * Good(s, f, rpm) : 1;
                return ((s.At(rpm) * b.Size + lost) * (race ? Cams(rpm) : 1) * boost - lost) * rpm / 7127;
            }
            return (int)Math.Round(Enumerable.Range(0, (race ? s.SportRedline : s.Redline) / 50).Max(i => At(i * 50)) / 5) * 5;
        }

        // A turbo by what it does: full boost at Full of the redline, held by the wastegate from there.
        const double Wheel = 250000 * Math.PI / 30, Back = 0.000035, Reach = 0.72;
        static JMap TurboOf(EngineSpec s, FeedSpec f)
        {
            double top = f.Max > 0 ? f.Max : f.Psi * 1.15, full = f.Full * s.Redline;
            var pressure = JBeam.Row();
            foreach (var x in new[] { new[] { 0, -3.5 / top }, new[] { 30000, -1.5 / top }, new[] { 60000, 0.12 }, new[] { 90000, 0.38 }, new[] { 130000, 0.75 }, new[] { 160000, 1.0 }, new[] { 200000, 1.2 }, new[] { 250000, 1.35 } })
                pressure.Add(JBeam.Row(new JNum(x[0]), new JNum(Math.Round(x[1] * top, 2))));
            var def = JBeam.Row(JBeam.Row(new JNum(0), new JNum(0), new JNum(0)));
            for (double r = 500; r <= 12000; r += 500)
            {
                // The share of its top speed the turbo should have settled at, and the exhaust that takes.
                double g = Reach * Math.Pow(Math.Min(1.4, r / full), 1.8), share = Math.Min(1, g * g * s.Redline / r);
                def.Add(JBeam.Row(new JNum(r), new JNum(Math.Round(Good(s, f, r), 3)), new JNum(Math.Round(share, 3))));
            }
            object start = f.Max > 0 ? (object)"$hubBoost" : new JNum(f.Psi), limit = f.Max > 0 ? (object)"$=$hubBoost+1" : new JNum(f.Psi + 1);
            return Map("wastegateStart", start, "wastegateLimit", limit, "maxExhaustPower", Math.Round(Wheel * Wheel * Back / 0.9), "backPressureCoef", Back, "frictionCoef", 12, "inertia", f.Lag * 3, "pressureRatePSI", 60, "damageThresholdTemperature", 900, "pressurePSI", pressure, "engineDef", def);
        }

        // A blower by what it does: its boost at the redline and what it costs to turn there.
        static JMap BlowerOf(EngineSpec s, FeedSpec f)
        {
            bool roots = f.Kind == FeedSpec.How.Roots;
            double ratio = roots ? 1.7 : 5, there = s.Redline * ratio / 1000, curve = roots ? 0.65 : 1.05, per = 1 / (curve * there);
            var m = Map("gearRatio", ratio, "clutchEngageRPM", 0, "pressureRatePSI", roots ? 250 : 80, "pressurePSIPer1kRPM", f.Max > 0 ? (object)("$=$hubBoost*" + new JNum(per).Raw) : new JNum(f.Psi * per),
                "crankLossPer1kRPM", (roots ? 0.004 + 0.0055 * f.Psi : 0.003 * f.Psi) / there, "type", roots ? "roots" : "centrifugal");
            if (roots) m.With("lobes", new JNum(3)).With("twistedLobes", true);
            return m.With("boostController", JBeam.Row(JBeam.Row(new JNum(0), new JNum(0.2)), JBeam.Row(new JNum(100), new JNum(1))));
        }

        static readonly string[] TurboDoes = { "wastegateStart", "wastegateLimit", "maxExhaustPower", "backPressureCoef", "frictionCoef", "inertia", "pressureRatePSI", "damageThresholdTemperature", "pressurePSI", "engineDef", "maxAntilagPower", "wastegatePCoef", "wastegateICoef", "wastegateDCoef" };

        // An intake for one car: the car's own part as far as it can be seen and hit, with this engine's numbers.
        static JMap Intake(EngineSpec s, FeedSpec f, List<Part> own, Part standard, string type)
        {
            bool Turbo(Part p) => p.Body.Map("turbocharger") != null; bool Blower(Part p) => p.Body.Map("supercharger") != null;
            Part Pick(List<Part> from) => from[(int)Math.Round(f.Look * (from.Count - 1))];
            List<Part> air = own.Where(p => !Turbo(p) && !Blower(p)).ToList(), turbo = own.Where(p => Turbo(p) && !Blower(p)).ToList(), blower = own.Where(Blower).ToList();
            if (standard != null && air.Remove(standard)) air.Insert(0, standard);
            var fits = f.Kind == FeedSpec.How.Turbo ? turbo : f.Kind == FeedSpec.How.Air ? air : blower;
            var from = fits.Count > 0 ? Pick(fits) : air.Count > 0 ? air[0] : standard ?? own[0];

            var part = JBeam.Copy(from.Body);
            part["information"] = Info(f.Name, f.Value);
            part["slotType"] = type;
            var charger = part.Map("turbocharger"); var pump = part.Map("supercharger"); var m = part.Map("mainEngine") ?? new JMap();
            part.Drop(k => k == "turbocharger" || k == "supercharger" || k == "variables" || k == "mainEngine");
            m.Drop(k => k.Contains("torqueMod") || k == "turbocharger" || k == "supercharger" || k == "burnEfficiency" || k.Contains("maxRPM") || k.Contains("idleRPM") || k.Contains("inertia") || k.Contains("riction") || k.Contains("TorqueRating") || k.Contains("revLimiter") || k.Contains("FireCoef")
                || (k == "deformGroups_turbo" && f.Kind != FeedSpec.How.Turbo) || (k == "deformGroups_supercharger" && f.Kind != FeedSpec.How.Roots && f.Kind != FeedSpec.How.Centrifugal));
            // Shift points would be those of the car's own engine.
            part.Map("vehicleController")?.Drop(k => k.Contains("RPM"));

            if (f.Kind == FeedSpec.How.Air) { if (f.Air > 0) m["torqueModIntake"] = Table(Scale(Freer, s.Redline, s.Peak * f.Air)); }
            else if (f.Kind == FeedSpec.How.Turbo)
            {
                charger = charger ?? Map("bovSoundFileName", "event:>Vehicle>Forced_Induction>Turbo_07>turbo_bov_race", "hissLoopEvent", "event:>Vehicle>Forced_Induction>Turbo_07>turbo_hiss_race", "whineLoopEvent", "event:>Vehicle>Forced_Induction>Turbo_07>turbo_spin_race",
                    "turboSizeCoef", 0.6, "bovSoundVolumeCoef", 0.6, "hissVolumePerPSI", 0.035, "whineVolumePer10kRPM", 0.01, "whinePitchPer10kRPM", 0.05);
                charger.Drop(TurboDoes.Contains);
                charger.Items.AddRange(TurboOf(s, f).Items);
                part["turbocharger"] = charger;
                m["turbocharger"] = "turbocharger";
                m["$*instantAfterFireCoef"] = new JNum(1.4); m["$*sustainedAfterFireCoef"] = new JNum(1.4);
                var rows = Rows(part, out var two);
                var key = two ? "slots2" : "slots";
                if (part.List(key) == null) { part["slots2"] = JBeam.Row(JBeam.Row("name", "allowTypes", "denyTypes", "default", "description")); two = true; key = "slots2"; }
                // One anti-lag is enough.
                part.List(key).RemoveAll(r => rows.Contains(r) && Allowed((List<object>)r, two).Any(t => t.Contains("antilag")));
                part.List(key).Add(Slot(two, P(s, "antilag", null), s.Key == "rf4" && f.Id == "t1" ? P(s, "antilag", "race") : "", "Anti-Lag"));
            }
            else
            {
                pump = pump ?? new JMap();
                var sound = pump.Items.Where(x => x.Key.StartsWith("whine")).ToList();
                pump = BlowerOf(s, f);
                if (sound.Count == 0) pump.With("whineLoopEvent", "event:>Vehicle>Forced_Induction>Supercharger_02>supercharger").With("whineVolumePerPSI", new JNum(0.02)).With("whinePitchPer10kRPM", new JNum(0.8));
                pump.Items.AddRange(sound);
                part["supercharger"] = pump;
                m["supercharger"] = "supercharger";
            }
            if (f.Max > 0) part["variables"] = Variables(Range("$hubBoost", "psi", f.Psi, f.Min, f.Max, 0.5, "Boost Pressure", "More boost is more power, and more load on the block"));
            part["mainEngine"] = m;
            return part;
        }

        // The engine for one car, with its intakes.
        static JMap Engine(Garage g, Fit fit, EngineSpec s)
        {
            var from = Like(fit, s);
            var file = new JMap();
            var part = JBeam.Copy(from.Body);
            string Local(string slot, string id) => "hub_" + s.Key + "_" + fit.Slot + "_" + slot + (id == null ? "" : "_" + id);
            part["information"] = Map("authors", "BeamNG, BeamNG Mods Hub", "name", s.Title + " (Mods Hub)", "value", s.Value);

            // Slots: what holds the engine and what it drives stay the car's. The rest is this engine's.
            var rows = Rows(part, out var two);
            var list = part.List(two ? "slots2" : "slots");
            JMap Core() => Map("coreSlot", true);
            var intakes = new List<Part>(); Part standard = null;
            foreach (var r in rows)
            {
                var kind = KindOf(g, fit.Folder, r, two);
                if (kind == null) continue;
                var at = list.IndexOf(r);
                list.RemoveAt(at);
                if (kind != "intake" || intakes.Count > 0) continue;
                intakes = g.For(fit.Folder, Allowed(r, two));
                standard = intakes.FirstOrDefault(p => p.Name == r[two ? 3 : 1] as string);
                if (intakes.Count > 0) list.Insert(at, Slot(two, Local("intake", null), Local("intake", s.Feeds[0].Id), "Intake and Boost", Core()));
            }
            if (intakes.Count == 0) return null;
            var place = 1;
            foreach (var x in new[] { new[] { "block", s.Blocks[0].Id, "Engine Block" }, new[] { "heads", "stock", "Heads and Camshafts" }, new[] { "ecu", "stock", "Engine Management" }, new[] { "flywheel", "stock", "Flywheel" } })
                list.Insert(place++, Slot(two, P(s, x[0], null), P(s, x[0], x[1]), x[2], Core()));

            var m = part.Map("mainEngine");
            m.Drop(k => k.Contains("torqueMod") || k.StartsWith("revLimiter") || k == "hasRevLimiter" || k == "maxPhysicalRPM" || k == "redlineTorqueDropOffRange" || k == "starterTorque" || k == "maxIdleThrottle" || k == "idleRPMRoughnessRate" || k == "torqueCompressionBrake");
            foreach (var x in Map("torque", Torque(s, s.Blocks[0]), "idleRPM", s.Idle, "idleRPMRoughness", 40, "maxRPM", s.MaxRpm, "inertia", s.Inertia, "friction", s.Friction, "dynamicFriction", s.Drag, "engineBrakeTorque", s.Brake,
                "maxTorqueRating", s.Blocks[0].Rating, "maxOverTorqueDamage", s.Blocks[0].Rating * 0.6, "instantAfterFireCoef", 0.8, "sustainedAfterFireCoef", 0.7, "particulates", 0.03, "revLimiterRPM", s.Redline, "pfsSound", s.Sound, "pfsPops", 0.6).Items) m[x.Key] = x.Value;
            var v = part.Map("vehicleController") ?? new JMap();
            v.Drop(k => k.Contains("RPM") || k == "revMatchThrottle");
            v["clutchLaunchStartRPM"] = new JNum(s.Idle + 500); v["clutchLaunchTargetRPM"] = new JNum(Math.Round(s.Redline * 0.33 / 50) * 50);
            v["highShiftDownRPM"] = new[] { 0, 0, 0, 0.47, 0.53, 0.56, 0.6, 0.6 }.Select(x => (object)new JNum(Math.Round(x * s.Redline / 50) * 50)).ToList();
            v["highShiftUpRPM"] = new JNum(s.Redline - 200);
            part["vehicleController"] = v;
            Weigh(part.List("nodes"), s.Mass);

            file["hub_" + s.Key + "_" + fit.Slot] = part;
            foreach (var f in s.Feeds) file[Local("intake", f.Id)] = Intake(s, f, intakes, standard, Local("intake", null));
            return file;
        }

        // Heavier or lighter than the engine it stands in for. Not much lighter: the beams between the nodes are made for their weight.
        public static double Weigh(List<object> nodes, double kilos)
        {
            var total = Weight(nodes);
            if (total <= 0) return 1;
            var by = Math.Max(0.92, Math.Min(1.7, kilos / total));
            foreach (var m in nodes.Skip(1).SelectMany(r => r is List<object> l ? l.OfType<JMap>() : new[] { r as JMap })) if (m?["nodeWeight"] is JNum n) m["nodeWeight"] = new JNum(Math.Round(n.Value * by, 3));
            return by;
        }

        // Kilos of a list of nodes. A weight on a line of its own counts for the nodes after it.
        static double Weight(List<object> nodes)
        {
            double now = 0, total = 0; var seen = new HashSet<string>();
            double Of(object o, double other) => o is JMap m && m["nodeWeight"] is JNum n ? n.Value : other;
            foreach (var r in (nodes ?? new List<object>()).Skip(1))
                if (!(r is List<object> l)) now = Of(r, now);
                else if (l.Count > 3 && l[0] is string id && seen.Add(id)) total += l.Skip(4).Aggregate(now, (w, o) => Of(o, w));
            return total;
        }

        // Every file of the mod by its path.
        public static List<KeyValuePair<string, string>> Files(Garage g, out int cars)
        {
            var all = new List<KeyValuePair<string, string>>();
            void Put(string name, string text) => all.Add(new KeyValuePair<string, string>(name, text));
            var fits = Fits(g);
            cars = 0;
            foreach (var fit in fits)
            {
                var made = EngineSpec.All.Select(s => new { s.Key, File = Engine(g, fit, s) }).Where(x => x.File != null).ToList();
                if (made.Count > 0) cars++;
                foreach (var x in made) Put("vehicles/" + fit.Folder + "/hub_engines/hub_" + x.Key + "_" + fit.Slot + ".jbeam", JBeam.Text(x.File));
            }
            if (cars == 0) throw new Exception("No car with a petrol engine was found in the game.");
            foreach (var s in EngineSpec.All) Put("vehicles/common/hub_engines/hub_" + s.Key + "_parts.jbeam", JBeam.Text(Shared(s)));
            Put("mod_info/" + Id + "/info.json", "{\"title\":\"" + EngineSpec.All.Length + " engines with upgrades\",\"name\":\"" + EngineSpec.All.Length + " engines with upgrades\",\"tagid\":\"" + Id + "\",\"version_string\":\"1.0\",\"username\":\"BeamNG Mods Hub\",\"tag_line\":\"Pick one under Engine in the parts selector, fit its upgrades there, and set boost and rev limit under Tuning\"}");
            return all;
        }

        // Returns how many kinds of engine bay they fit.
        public static int Build(string vehicles, string zip, Action<int, string> step = null, Action check = null)
        {
            if (!Directory.Exists(vehicles)) throw new DirectoryNotFoundException("The game's cars aren't at " + vehicles + ".");
            var g = Read(vehicles, step, check);
            step?.Invoke(65, "Building the engines");
            var files = Files(g, out var cars);
            check?.Invoke();
            File.Delete(zip);
            using (var z = ZipFile.Open(zip, ZipArchiveMode.Create))
                foreach (var f in files)
                {
                    var e = z.CreateEntry(f.Key, CompressionLevel.Optimal);
                    e.LastWriteTime = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);
                    var data = new UTF8Encoding(false).GetBytes(f.Value);
                    using (var o = e.Open()) o.Write(data, 0, data.Length);
                }
            step?.Invoke(100, "Done");
            return cars;
        }
    }
}
