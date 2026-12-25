using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;

namespace PerfSuite.Setup
{
    // What an engine sounds like. Every number from 0 to 100, like the sliders on the Sounds page.
    class SoundSpec
    {
        public string Name = "Street Race V8";
        public int Cylinders = 8, Redline = 8600;
        public bool Uneven;      // cross-plane V8, or unequal headers on the others: the burble
        public int Aggression = 85, Growl = 60, Rasp = 65, Whine = 45, Boom = 80, Depth = 80, Chop = 75, Idle = 1, Size = 5000, Exhaust = 3;   // Boom: how big the bangs are. Depth: the bass one feels, at every engine speed. Chop: the lope of a race cam at idle. Idle, Exhaust: which of those below. Size: in cc

        public static readonly string[] Idles = { "Deep", "Big cam", "Open pipe" };
        public static readonly string[] Exhausts = { "Stock", "Sport", "Long pipe", "Race", "Short pipe" };

        public SoundSpec Copy() => (SoundSpec)MemberwiseClone();

        // All made from scratch by the code below. The first one is the test sound: the straight-cut race V8 of street racing games.
        public static readonly SoundSpec[] Presets =
        {
            new SoundSpec(),
            new SoundSpec { Name = "Big Block V8", Size = 8200, Exhaust = 1, Uneven = true, Redline = 6800, Aggression = 75, Growl = 95, Rasp = 40, Whine = 5, Boom = 90, Depth = 100, Chop = 100 },
            new SoundSpec { Name = "Tuner Straight Six", Size = 3000, Exhaust = 2, Cylinders = 6, Redline = 8200, Aggression = 80, Growl = 45, Rasp = 75, Whine = 30, Boom = 85, Depth = 80, Chop = 60 },
            new SoundSpec { Name = "Rally Four", Size = 2000, Exhaust = 4, Cylinders = 4, Uneven = true, Redline = 7600, Aggression = 90, Growl = 70, Rasp = 80, Whine = 35, Boom = 100, Depth = 85, Chop = 75 },
            new SoundSpec { Name = "Screaming V10", Size = 5200, Exhaust = 4, Cylinders = 10, Redline = 9400, Aggression = 80, Growl = 35, Rasp = 60, Whine = 35, Boom = 65, Depth = 70, Chop = 50 },
        };

        static int Limit(double v, int lo, int hi) => double.IsNaN(v) ? lo : (int)Math.Round(Math.Max(lo, Math.Min(hi, v)));
        // Within what the maker can handle, whatever a file says.
        public SoundSpec Clean()
        {
            var s = Copy();
            s.Name = string.IsNullOrWhiteSpace(Name) ? "My engine" : Name.Trim();
            if (s.Name.Length > 40) s.Name = s.Name.Substring(0, 40);
            s.Cylinders = new[] { 4, 5, 6, 8, 10, 12 }.OrderBy(c => Math.Abs(c - Cylinders)).First();
            s.Redline = Limit(Redline, 5000, 11000);
            s.Aggression = Limit(Aggression, 0, 100); s.Growl = Limit(Growl, 0, 100); s.Rasp = Limit(Rasp, 0, 100); s.Whine = Limit(Whine, 0, 100); s.Boom = Limit(Boom, 0, 100); s.Depth = Limit(Depth, 0, 100); s.Chop = Limit(Chop, 0, 100); s.Idle = Limit(Idle, 0, Idles.Length - 1); s.Size = Limit(Size, 1000, 9000); s.Exhaust = Limit(Exhaust, 0, Exhausts.Length - 1);
            return s;
        }
    }

    // The engine sound maker. Loops at fixed engine speeds, which the game bends and fades into each other, and single bangs.
    // Nothing is recorded: each cylinder's pulse goes through a model of headers, pipe and silencer.
    class SoundMaker
    {
        public const int Rate = 44100;
        public enum Part { EngineOn, EngineOff, ExhaustOn, ExhaustOff }
        public static readonly Part[] Parts = { Part.EngineOn, Part.EngineOff, Part.ExhaustOn, Part.ExhaustOff };

        readonly SoundSpec s;
        readonly double aggression, growl, rasp, whine, boom, depth, chop;
        // The tone: what a bigger or smaller engine does to every pitch in it, and what its exhaust does. 1 is a five litre V8 with a race exhaust.
        readonly double pitch, bass, length, ring, open, hollow;
        public SoundMaker(SoundSpec spec)
        {
            s = spec.Clean();
            aggression = s.Aggression / 100.0; growl = s.Growl / 100.0; rasp = s.Rasp / 100.0; whine = s.Whine / 100.0; boom = s.Boom / 100.0; depth = s.Depth / 100.0; chop = s.Chop / 100.0;
            // Big cylinders empty slowly and big engines have wide pipes and boxes: all of it sounds lower.
            pitch = Math.Pow(625.0 * s.Cylinders / s.Size, 0.40) * Math.Pow(5000.0 / s.Size, 0.32);
            bass = Math.Pow(pitch, 0.75);
            var pipe = Pipes[s.Exhaust]; length = pipe[0]; ring = pipe[1]; open = pipe[2]; hollow = pipe[3];
        }

        // Of each exhaust: how long its pipe is, how much it rings, how far its top end reaches, and the decibels of its own note.
        static readonly double[][] Pipes = { new[] { 1.30, 0.70, 0.55, 1.0 }, new[] { 1.15, 1.00, 0.80, 3 }, new[] { 1.55, 1.45, 1.00, 10 }, new[] { 0.90, 1.00, 1.15, 4 }, new[] { 0.55, 0.85, 1.70, 7 } };
        // That note: a pipe open at one end sounds at three quarters of a wave, and that is the one that gives it a voice.
        double Note => Math.Min(900, 215 / length * Math.Sqrt(pitch));

        // The same numbers on every PC and .NET version, unlike Random.
        class Dice
        {
            uint x;
            public Dice(int seed) { x = (uint)seed * 2654435761u + 88172645u; if (x == 0) x = 1; for (int i = 0; i < 8; i++) Next(); }
            public double Next() { x ^= x << 13; x ^= x >> 17; x ^= x << 5; return x / 4294967296.0; }
            public double Both() => Next() * 2 - 1;
        }

        // A second-order filter (the well-known audio EQ cookbook).
        class Filter
        {
            double b0, b1, b2, a1, a2, x1, x2, y1, y2;
            Filter(double b0, double b1, double b2, double a0, double a1, double a2) { this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0; this.a1 = a1 / a0; this.a2 = a2 / a0; }
            static double W(double hz) => 2 * Math.PI * Math.Min(hz, Rate * 0.45) / Rate;
            public static Filter Low(double hz, double q = 0.707) { double w = W(hz), c = Math.Cos(w), a = Math.Sin(w) / (2 * q); return new Filter((1 - c) / 2, 1 - c, (1 - c) / 2, 1 + a, -2 * c, 1 - a); }
            public static Filter High(double hz, double q = 0.707) { double w = W(hz), c = Math.Cos(w), a = Math.Sin(w) / (2 * q); return new Filter((1 + c) / 2, -(1 + c), (1 + c) / 2, 1 + a, -2 * c, 1 - a); }
            public static Filter Band(double hz, double q) { double w = W(hz), c = Math.Cos(w), a = Math.Sin(w) / (2 * q); return new Filter(a, 0, -a, 1 + a, -2 * c, 1 - a); }
            public static Filter Peak(double hz, double q, double db) { double w = W(hz), c = Math.Cos(w), a = Math.Sin(w) / (2 * q), g = Math.Pow(10, db / 40); return new Filter(1 + a * g, -2 * c, 1 - a * g, 1 + a / g, -2 * c, 1 - a / g); }
            public double Run(double x) { var y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y + 1e-20; return y; }
        }

        // Runs a loop through filters twice and keeps the second time, so its end runs into its start without a click.
        static void Around(double[] a, params Filter[] filters)
        {
            foreach (var f in filters)
            {
                for (int i = 0; i < a.Length; i++) f.Run(a[i]);
                for (int i = 0; i < a.Length; i++) a[i] = f.Run(a[i]);
            }
        }

        // ---------------------------------------------------------------- the loops

        public int[] Speeds()
        {
            var all = new List<int>();
            // Close together, as the game's own engines have them: two loops far apart warble where one fades into the other.
            for (double r = 600; r < s.Redline; r *= r < 1500 ? 1.12 : 1.10) all.Add((int)Math.Round(r / 10) * 10);
            all.Add((int)Math.Round(s.Redline * 1.06 / 10) * 10);
            return all.ToArray();
        }

        // When each cylinder fires, as a share of the two turns, and which side of the engine it is on.
        double[][] Firing()
        {
            int n = s.Cylinders;
            if (n == 8 && s.Uneven) return new[] { 0, 1, 1, 0, 1, 0, 0, 1 }.Select((bank, i) => new[] { i / 8.0, (double)bank }).ToArray();
            return Enumerable.Range(0, n).Select(i => new[] { (double)i / n, n >= 8 ? i % 2 : 0 }).ToArray();
        }

        // One loop, for a number of whole engine cycles.
        public float[] Loop(Part part, int rpm)
        {
            bool on = part == Part.EngineOn || part == Part.ExhaustOn, exhaust = part == Part.ExhaustOn || part == Part.ExhaustOff;
            var dice = new Dice(rpm * 4 + (int)part + s.Cylinders * 100003);
            double cycle = 120.0 / rpm * Rate, speed = Math.Min(1, rpm / (double)s.Redline);
            int cycles = Math.Max(8, (int)Math.Round(1.0 * Rate / cycle)), length;
            if (rpm < IdleEnd) cycles = IdleCycles;
            cycles += cycles % 2;   // the chop at idle takes two, and in every loop it has to be at the same place
            length = (int)Math.Round(cycles * cycle);
            cycle = (double)length / cycles;
            var fire = Firing();
            var bank = new[] { new double[length], new double[length] };
            var hiss = new double[length];
            // Headers of different lengths: the pulses arrive a little early or late. That is the burble of a boxer or an old V8.
            var header = fire.Select((f, i) => (s.Uneven ? 0.0011 * (1 - 0.6 * speed) : 0.00012) * Rate * (0.5 + 0.5 * Math.Sin(i * 2.4 + 1))).ToArray();
            // No two cylinders alike: what makes it rough. The same ones at every engine speed, or the bass would change its tune on the way up.
            var build = new Dice(s.Cylinders * 100003 + (exhaust ? 1 : 2));
            var own = fire.Select(f => 1 + (0.05 + 0.08 * aggression) * (1 - 0.6 * speed) * build.Both()).ToArray();
            double sharp = (on ? 0.00026 : 0.00052) * (1.5 - 0.75 * aggression) * Rate;          // rise of a pulse
            double wide = Math.Min((on ? 0.0034 : 0.0024) * Rate, cycle / s.Cylinders * 0.55);     // its length
            double lope = chop * Math.Max(0, Math.Min(1, (2300 - rpm) / 1300.0));                  // gone once it pulls
            for (int c = 0; c < cycles; c++)
            {
                // Hardly any chance in it: what changes from one turn to the next is heard as stutter.
                var breath = 1 + (on ? 0.012 : 0.025) * dice.Both();
                for (int f = 0; f < fire.Length; f++)
                {
                    var at = (c + fire[f][0]) * cycle + header[f] + dice.Both() * (on ? 0.001 : 0.002) * cycle / s.Cylinders
                        + 0.28 * lope * Math.Sin(Math.PI * (c + fire[f][0])) * cycle / s.Cylinders;   // it slows down and catches itself
                    var size = own[f] * breath * (1 + (on ? 0.025 : 0.06) * dice.Both());
                    var to = bank[(int)fire[f][1]];
                    int first = (int)Math.Ceiling(at), last = first + (int)(wide * 3);
                    for (int i = first; i < last; i++)
                    {
                        var t = i - at;
                        var k = ((i % length) + length) % length;
                        var rise = 1 - Math.Exp(-t / sharp);
                        var p = rise * Math.Exp(-t / wide * 2.6) * Math.Cos(Math.PI * Math.Min(1.6, t / wide));   // pushes, then sucks back
                        to[k] += size * p;
                        hiss[k] += size * rise * Math.Exp(-t / wide * 2.0) * dice.Both();
                    }
                }
            }
            var x = exhaust ? Exhaust(bank, hiss, on, speed, cycles, cycle) : Engine(bank, hiss, on, speed, cycles, cycle, dice);
            // Below that it is an engine at idle: made in a way of its own, and faded into the running one on the way up.
            var idle = Math.Max(0, Math.Min(1, (IdleEnd - rpm) / 1400.0)); idle = idle * idle * (3 - 2 * idle);
            if (idle > 0)
            {
                var calm = Idle(on, exhaust, cycles, cycle, fire, lope);
                double a = Math.Sqrt(1 - idle) / Loud(x), b = Math.Sqrt(idle) / Loud(calm);
                for (int i = 0; i < length; i++) x[i] = a * x[i] + b * calm[i];
            }
            // A race cam at idle: strong, weak, strong, weak, in one smooth swing over two cycles.
            if (lope > 0) for (int i = 0; i < length; i++) x[i] *= 1 - 0.72 * (1 - idle) * lope * Math.Pow(0.5 - 0.5 * Math.Cos(Math.PI * i / cycle), 1.4);
            // Louder towards the redline, and a foot off the pedal is quieter.
            var level = 0.17 + 0.15 * Math.Pow(speed, 0.8);
            if (!on) level *= exhaust ? 0.62 : 0.55;
            level += (0.225 - level) * idle;   // an idle has weight, on the pedal or off it
            return Level(x, level);
        }

        // The bass under it all. High up, the firing itself is far above the bass and nothing would be left there. So it is made apart, as loud as the rest
        // wants it, and it doesn't go through the overdrive, which would flatten it. Low down it comes from the pulses. High up it is a chord of
        // whole parts of the firing rate that is always the same: bass that changed from turn to turn would stutter.
        double[] Deep(double[][] bank, double speed, int cycles, double cycle)
        {
            int n = bank[0].Length;
            double[] low = new double[n], chord = new double[n];
            for (int i = 0; i < n; i++) low[i] = bank[0][i] + 0.72 * bank[1][i];
            Around(low, Filter.High(30), Filter.Low((105 + 75 * speed) * bass), Filter.Low((170 + 90 * speed) * bass), Filter.Peak(62 * bass, 1.0, 5), Filter.Peak(118 * bass, 1.2, 3));
            for (int k = 1; k <= 2 * s.Cylinders; k++)
            {
                double hz = k * Rate / cycle, off = Math.Log(hz / (88 * bass), 2) / 0.75;
                if (hz < 34 || hz > 330) continue;
                var part = k % s.Cylinders == 0 ? 1.0 : 2 * k % s.Cylinders == 0 ? 0.9 : 4 * k % s.Cylinders == 0 ? 0.6 : s.Uneven ? 0.3 : 0.16;
                var loud = part * Math.Exp(-off * off); var turn = 2 * Math.PI * k * cycles / n;
                for (int i = 0; i < n; i++) chord[i] += loud * Math.Sin(turn * i + k * 1.7);
            }
            var up = Math.Max(0, Math.Min(1, (120.0 * Rate / cycle - 1500) / 2000)); up = up * up * (3 - 2 * up);
            double a = Loud(low), b = Loud(chord);
            for (int i = 0; i < n; i++) low[i] = Math.Sqrt(1 - up) * low[i] / a + Math.Sqrt(up) * chord[i] / b;
            // Bent over a little: the overtones let small speakers have it too.
            Drive(low, 1.7, 0.25);
            Around(low, Filter.High(30), Filter.Low(420));
            return low;
        }

        static double Loud(double[] v) => Math.Sqrt(v.Sum(x => x * x) / v.Length) + 1e-9;

        // Adds b to a, at a share of a's own loudness.
        static void Under(double[] a, double[] b, double share)
        {
            var gain = share * Loud(a) / Loud(b);
            for (int i = 0; i < a.Length; i++) a[i] += gain * b[i];
        }

        // Ground and walls close by: short, soft echoes that give it size.
        static void Room(double[] x, double much)
        {
            int n = x.Length;
            var dry = (double[])x.Clone();
            Around(dry, Filter.High(120), Filter.Low(2600));
            foreach (var (ms, gain) in new[] { (7.3, 0.30), (13.1, -0.26), (21.7, 0.24), (34.9, -0.19), (52.3, 0.15) })
            {
                int late = (int)(ms * Rate / 1000) % n;
                for (int i = 0; i < n; i++) x[i] += much * gain * dry[(i - late + n) % n];
            }
        }

        // ---------------------------------------------------------------- idle

        // The same cycles in every idle loop: where one fades into the next they beat together. So many that nobody hears them come round again.
        const int IdleEnd = 2600, IdleCycles = 24;
        // Of each idle style: how much of the lope takes two cycles instead of one, how deep it goes, how much air one hears, how hard it is driven.
        static readonly double[][] IdleStyles = { new[] { 0, 0.35, 0.6, 0.7 }, new[] { 0.35, 0.7, 1, 1 }, new[] { 0.15, 0.5, 2.2, 1.8 } };

        // At idle one hears every cylinder by itself, and no two of them are the same: each burns a little stronger or weaker, earlier or later, and a
        // strong one is brighter as well as louder. The gas leaves with a push and a rush, not with a tone, and rings the pipes, the box and the yard.
        double[] Idle(bool on, bool exhaust, int cycles, double cycle, double[][] fire, double lope)
        {
            double slow = IdleStyles[s.Idle][0], depthOf = IdleStyles[s.Idle][1], air = IdleStyles[s.Idle][2], hard = IdleStyles[s.Idle][3];
            int n = (int)Math.Round(cycles * cycle), count = fire.Length;
            var chance = new Dice(77003 + s.Cylinders * 100003);     // doesn't know the engine speed: every idle loop tells the same story
            var grain = new Dice(n * 2 + (exhaust ? 1 : 0));
            var own = fire.Select(f => 1 + 0.16 * chance.Both()).ToArray();
            var late = fire.Select(f => (s.Uneven ? 0.0016 : 0.0007) * Rate * chance.Next()).ToArray();
            var pipes = new[] { new double[n], new double[n] };
            var rush = new double[n];
            // A cylinder keeps its own shape from cycle to cycle. Level and timing only drift, slowly: chance from one hit to the next is heard as dirt.
            var fallOf = fire.Select(f => 0.88 + 0.24 * chance.Next()).ToArray();
            double drift = 0, stray = 0, ms = Rate / 1000.0, gap = cycle / count;
            for (int c = 0; c < cycles; c++)
            {
                var deep = 1 + 0.2 * chance.Both();                 // no two swings of the cam are the same either
                for (int f = 0; f < count; f++)
                {
                    drift = 0.85 * drift + 0.15 * chance.Both(); stray = 0.93 * stray + 0.07 * chance.Both();
                    double turn = c + fire[f][0], swing = (1 - slow) * (0.5 - 0.5 * Math.Cos(2 * Math.PI * (turn - 0.06))) + slow * (0.5 - 0.5 * Math.Cos(Math.PI * turn)), early = chance.Both(), burn = chance.Both(), miss = chance.Next();
                    var force = own[f] * (1 + 0.30 * drift + 0.03 * burn) * (1 - depthOf * lope * deep * Math.Pow(swing, 1.3));
                    if (miss < 0.05 * lope * swing) force *= 0.6;    // the cam lets so much burnt gas back in that one hardly burns
                    force = Math.Max(0.12, force);
                    var at = turn * cycle + late[f] + 0.006 * early * gap + 0.12 * stray * gap + 0.008 * lope * Math.Sin(2 * Math.PI * turn) * cycle;
                    // The valve opens on what pressure is left, and then the piston pushes the rest out.
                    double rise = (1.1 + 0.6 / (0.4 + force)) / pitch * ms, fall = (3.4 + 1.4 * growl) / pitch * fallOf[f] * ms, push = 0.17 * cycle;
                    var to = pipes[(int)fire[f][1]];
                    int first = (int)Math.Ceiling(at), last = first + (int)(push * 1.15);
                    for (int i = first; i < last; i++)
                    {
                        double t = i - at; var k = ((i % n) + n) % n;
                        var blow = (1 - Math.Exp(-t / rise)) * Math.Exp(-t / fall);
                        var hump = t < push ? Math.Sin(Math.PI * t / push) : 0; hump *= hump;
                        to[k] += force * (blow + 0.16 * hump);
                        rush[k] += force * (0.85 * blow * force + 0.13 * hump);
                    }
                }
            }
            // The rush of the gas: noise that swells with every push and never quite stops.
            double soft = 0, floor = 0.4 * rush.Average();
            for (int i = 0; i < n; i++) { soft += 0.45 * (grain.Both() - soft); rush[i] = (rush[i] + floor) * soft; }
            var x = new double[n];
            if (exhaust)
            {
                for (int b = 0; b < 2; b++)
                {
                    // Down the pipe and back, upside down and duller each time.
                    int delay = (int)(Rate * (0.0094 + 0.0027 * b) * length / Math.Sqrt(pitch)); var line = new double[delay]; double back = 0; int at = 0;
                    for (int pass = 0; pass < 2; pass++)
                        for (int i = 0; i < n; i++)
                        {
                            back += 0.16 * (line[at] - back);
                            var y = pipes[b][i] - Math.Min(0.86, (0.46 + 0.14 * growl) * ring) * back;
                            line[at] = y; at = (at + 1) % delay;
                            if (pass == 1) x[i] += y * (b == 0 ? 1 : 0.8);
                        }
                }
                // Measured on real tailpipes at idle: nearly all of it is between 50 and 250 Hz, and 1 kHz is 30 to 40 dB below that. Every hit is a
                // round swell. So the air is only a breath behind it, and hardly anything is driven: flat tops and hiss are what sounds digital.
                Around(rush, Filter.High(300), Filter.Low(900 + 700 * rasp), Filter.Low(2600));
                Around(x, Filter.High(42), Filter.Peak(82 * bass, 0.9, 2 + 3 * depth), Filter.Peak(150 * pitch, 1.0, 3 + 3 * growl), Filter.Low((300 + 90 * aggression) * pitch * Math.Sqrt(open), 0.6),
                    Filter.Peak(Note, 2.2, hollow), Filter.Peak(520 * pitch * Math.Sqrt(open), 0.9, 2 + 3 * rasp + 5 * open));
                Under(x, rush, (0.022 + 0.03 * rasp) * air * open);
                Drive(x, 0.55 * hard, 0.12);
                Around(x, Filter.High(36), Filter.Low((2600 + 1800 * rasp) * open));
            }
            else
            {
                for (int i = 0; i < n; i++) x[i] = pipes[0][i] + pipes[1][i];
                Around(x, Filter.High(55), Filter.Low(420 * pitch), Filter.Peak(260 * pitch, 0.9, 7), Filter.Peak(105 * bass, 1.0, 4 * depth));
                Around(rush, Filter.High(300), Filter.Peak(900, 0.8, 6), Filter.Low(4200));
                Under(x, rush, 0.05);
                // Valve gear: every valve has a sound of its own, and it comes back every cycle.
                var tick = new double[n]; int valves = count * 2;
                var tone = Enumerable.Range(0, valves).Select(v => new[] { 0.35 + 0.65 * chance.Next(), 1500 + 2600 * chance.Next(), chance.Both() }).ToArray();
                for (int c = 0; c < cycles; c++) for (int v = 0; v < valves; v++)
                {
                    int from = (int)((c + (v + 0.25 * tone[v][2]) / valves) * cycle + 0.4 * ms * grain.Both()); var hit = tone[v][0] * (0.7 + 0.6 * grain.Next());
                    for (int i = 0; i < 260; i++) tick[(((from + i) % n) + n) % n] += hit * Math.Exp(-i / 45.0) * (Math.Sin(2 * Math.PI * tone[v][1] * i / Rate) + 0.6 * grain.Both());
                }
                Around(tick, Filter.High(700), Filter.Low(3400));
                Under(x, tick, on ? 0.035 : 0.045);
                Drive(x, 0.6, 0.12);
            }
            Yard(x);
            return x;
        }

        // The ground, the walls and the car itself: every hit gets a short tail of its own instead of stopping dead.
        static void Yard(double[] x)
        {
            int n = x.Length;
            var wet = (double[])x.Clone();
            Around(wet, Filter.High(90), Filter.Low(3200));
            foreach (var ms in new[] { 4.7, 7.9, 12.7, 19.3 })
            {
                int delay = (int)(ms * Rate / 1000), at = 0; var line = new double[delay]; var y = new double[n];
                for (int pass = 0; pass < 2; pass++)
                    for (int i = 0; i < n; i++) { var old = line[at]; var v = wet[i] + 0.58 * old; line[at] = v; at = (at + 1) % delay; y[i] = old - 0.58 * v; }
                wet = y;
            }
            Under(x, wet, 0.34);
        }

        double[] Exhaust(double[][] bank, double[] hiss, bool on, double speed, int cycles, double cycle)
        {
            int n = hiss.Length;
            var x = new double[n];
            Around(hiss, Filter.High(900), Filter.Low(5200 + 3800 * rasp));
            for (int b = 0; b < 2; b++)
            {
                // The pipe: what reaches the open end comes back upside down.
                int delay = (int)(Rate * (0.0083 + 0.0031 * b + (s.Uneven ? 0.0022 : 0)) * length / Math.Sqrt(pitch));
                var line = new double[delay];
                double soft = 0, back = Math.Min(0.84, (0.42 + 0.16 * growl) * ring);
                int at = 0;
                for (int pass = 0; pass < 3; pass++)
                    for (int i = 0; i < n; i++)
                    {
                        soft += 0.34 * (line[at] - soft);
                        var y = bank[b][i] - back * soft;
                        line[at] = y; at = (at + 1) % delay;
                        if (pass == 2) x[i] += y * (b == 0 ? 1 : 0.68);   // one tailpipe is closer
                    }
            }
            // Idle is round. The edge comes with the revs.
            double edge = Math.Max(0, Math.Min(1, (120.0 * Rate / cycle - 700) / 2300));
            var noise = (0.05 + 0.32 * rasp) * (on ? 1 : 0.8) * (0.25 + 0.75 * edge) * Math.Sqrt(open);
            for (int i = 0; i < n; i++) x[i] += noise * hiss[i];
            Around(x, Filter.High(38), Filter.Peak((95 + 35 * speed) * bass, 0.9, 7 * growl), Filter.Peak(Note, 2.0, hollow), Filter.Peak(430 * pitch, 1.1, 3 + 3 * aggression), Filter.Peak(3000, 0.5, 2 + 4 * aggression));
            Drive(x, ((on ? 1.2 : 0.8) + 4.2 * aggression * (on ? 1 : 0.55)) * (0.4 + 0.6 * edge), 0.22);
            // The silencer that isn't there: a bark around 1 kHz, a rasp above it.
            Around(x, Filter.High(42), Filter.Peak(240 * pitch, 0.9, 2 + 3 * growl + 2 * depth), Filter.Peak(Note, 2.0, 0.6 * hollow), Filter.Peak((1050 + 350 * speed) * pitch, 1.2, (2 + 5 * aggression) * Math.Sqrt(open)), Filter.Peak(3100, 0.7, (on ? 3 : 1) + (on ? 5 : 4) * rasp),
                Filter.Low(((on ? 6200 : 4200) + 5000 * (0.5 * rasp + 0.5 * aggression)) * (0.35 + 0.65 * edge) * open));
            Room(x, 0.3 + 0.4 * depth);
            Under(x, Deep(bank, speed, cycles, cycle), (on ? 0.85 : 0.8) * depth);
            return x;
        }

        double[] Engine(double[][] bank, double[] hiss, bool on, double speed, int cycles, double cycle, Dice dice)
        {
            int n = hiss.Length;
            var intake = new double[n];
            for (int i = 0; i < n; i++) intake[i] = bank[0][i] + bank[1][i] + 0.12 * hiss[i];
            var honk = (double[])intake.Clone(); var bite = (double[])intake.Clone();
            Around(honk, Filter.Band((310 + 120 * speed) * pitch, 1.6)); Around(bite, Filter.Band((820 + 260 * speed) * pitch, 1.8));
            // Valve gear: a tick for every valve.
            var tick = new double[n];
            int ticks = cycles * s.Cylinders * 2;
            for (int t = 0; t < ticks; t++)
            {
                var from = (int)((t + 0.12 * dice.Both()) * n / ticks); var size = 0.6 + 0.8 * dice.Next();
                for (int i = 0; i < 130; i++) tick[(((from + i) % n) + n) % n] += size * Math.Exp(-i / 26.0) * dice.Both();
            }
            Around(tick, Filter.Band(3400, 0.9));
            var x = new double[n];
            for (int i = 0; i < n; i++) x[i] = 0.5 * intake[i] + 1.2 * honk[i] + (1.0 + 1.6 * aggression) * bite[i] + (on ? 0.4 : 0.6) * tick[i];
            Drive(x, (on ? 1.1 : 0.7) + 2.2 * aggression, 0.15);
            // Straight-cut gears: whole teeth per cycle, so it stays in the loop. The spread of neighbours makes it a whine, not a beep.
            var loud = Math.Pow(speed, 1.1) * whine * (on ? 0.34 : 0.42);
            foreach (var tooth in new[] { new[] { 23, 1.0 }, new[] { 22, 0.22 }, new[] { 24, 0.22 }, new[] { 46, 0.42 }, new[] { 35, 0.3 }, new[] { 69, 0.12 } })
            {
                var turn = 2 * Math.PI * tooth[0] * cycles / n; var start = dice.Next() * 6.283;
                if (tooth[0] / cycle > 0.4) continue;
                for (int i = 0; i < n; i++) x[i] += loud * tooth[1] * Math.Sin(turn * i + start + 0.35 * Math.Sin(2 * Math.PI * cycles * i / n));
            }
            Around(x, Filter.High(70), Filter.Peak(170, 0.8, 3 * growl), Filter.Peak(2300, 0.6, 2 + 3 * aggression), Filter.Low(on ? 8500 : 6000));
            Under(x, Deep(bank, speed, cycles, cycle), 0.55 * depth);
            return x;
        }

        // Overdrive, a little more on one side than on the other, as pressure is.
        static void Drive(double[] x, double drive, double lean)
        {
            var rms = Math.Sqrt(x.Sum(v => v * v) / x.Length) + 1e-9;
            for (int i = 0; i < x.Length; i++) x[i] = Math.Tanh(x[i] / rms * 0.5 * drive + lean) - Math.Tanh(lean);
        }

        static float[] Level(double[] x, double rms)
        {
            var mean = x.Average();
            var gain = rms / (Math.Sqrt(x.Sum(v => (v - mean) * (v - mean)) / x.Length) + 1e-9);
            // Peaks bend over above 0.7 and never reach 1.
            return x.Select(v => { v = (v - mean) * gain; var a = Math.Abs(v); return (float)(a < 0.7 ? v : Math.Sign(v) * (0.7 + 0.27 * Math.Tanh((a - 0.7) / 0.27))); }).ToArray();
        }

        // ---------------------------------------------------------------- pops and bangs

        public static readonly string[] BangKinds = { "crackle", "pop", "bang", "shift" };
        public static readonly int[] BangCounts = { 8, 8, 5, 4 };

        // kind: 0 a crackle, 1 a pop, 2 a bang, 3 the double bang of a shift with the fuel cut
        public float[] Bang(int kind, int number)
        {
            var dice = new Dice(7919 * (kind + 1) + number * 104729);
            // Unburnt fuel going off in a wide pipe, as on a tuned Supra or GT-R: one hard push of air, low and short, with the ring of the pipe on it.
            // Hardly any hiss: that is what makes a bang sound small.
            double size = new[] { 0.22, 0.5, 1.0, 0.8 }[kind] * (0.65 + 0.4 * boom);
            int n = (int)(Rate * new[] { 0.32, 0.5, 0.95, 0.85 }[kind]);
            var x = new double[n];
            void Shot(double at, double loud)
            {
                int from = (int)(at * Rate);
                double ms = Rate / 1000.0, vary = 0.88 + 0.24 * dice.Next();
                double push = (1.7 + 2.2 * size) * vary * ms;                                     // how long the blast pushes before it sucks back
                double hold = (3 + 4 * size) * vary * ms, fall = (8 + 10 * size) * vary * ms;      // the burning gas
                double deep = (98 - 36 * size) * bass * vary, chest = (20 + 26 * size) * ms;              // the thump
                double turn = 0, gas = 0, gas2 = 0;
                for (int i = from; i < n; i++)
                {
                    double t = i - from, fade = t < hold ? 1 : Math.Exp(-(t - hold) / fall), rise = Math.Min(1, (t + 1) / 5);
                    var crack = dice.Both() * 1.5 * Math.Exp(-t / (1.1 * ms));
                    var blast = t < 12 * push ? 2.4 * (1 - t / push) * Math.Exp(-t / push) : 0;
                    // The gas is bright while it burns and dull as it cools.
                    var open = 0.035 + (0.14 + 0.12 * rasp) * Math.Exp(-t / (fall * 0.6));
                    gas += open * (dice.Both() - gas); gas2 += Math.Min(1, open * 1.6) * (gas - gas2);
                    turn += 2 * Math.PI * deep * (1 + 2.4 * Math.Exp(-t / (8 * ms))) / Rate;
                    var thump = Math.Sin(turn) * Math.Exp(-t / chest) * (1.0 + 0.5 * size);
                    x[i] += loud * rise * (crack + blast + (3.0 + 1.2 * aggression) * gas2 * fade + thump);
                }
            }
            Shot(0, 1);
            if (kind == 2 && dice.Next() < 0.4) Shot(0.085 + 0.04 * dice.Next(), 0.5);
            if (kind == 3) Shot(0.062 + 0.02 * dice.Next(), 0.85);
            // The pipe rings for a moment, upside down as it comes back from the open end.
            int pipe = (int)((0.0040 + 0.0012 * size) * length / Math.Sqrt(pitch) * Rate); double back = 0;
            for (int i = pipe; i < n; i++) { back += 0.22 * (x[i - pipe] - back); x[i] -= 0.42 * back; }
            // Squeezed hard: that is the punch, and its overtones carry the bass to small speakers.
            for (int i = 0; i < n; i++) x[i] = Math.Tanh((1.0 + 0.6 * aggression) * x[i]);
            // The answer of the street: a few walls, and a dull tail behind them.
            var dry = (double[])x.Clone();
            double wide = 0.8 + 0.5 * dice.Next();
            foreach (var (ms, gain) in new[] { (23.0, 0.10), (41.0, 0.10), (67.0, 0.08), (103.0, 0.06) })
            {
                int late = (int)(ms * wide * Rate / 1000); double soft = 0;
                for (int i = late; i < n; i++) { soft += 0.2 * (dry[i - late] - soft); x[i] += gain * (0.5 + size) * soft; }
            }
            double air = 0, air2 = 0, last = (0.05 + 0.15 * size) * Rate;
            for (int i = 0; i < n; i++)
            {
                air += 0.16 * (dice.Both() - air); air2 += 0.16 * (air - air2);
                x[i] += (0.18 + 0.25 * size) * air2 * (1 - Math.Exp(-i / (0.012 * Rate))) * Math.Exp(-i / last);
            }
            foreach (var f in new[] { Filter.High(38), Filter.Peak(125, 0.8, 1 + 3 * boom), Filter.Peak(950, 0.9, 3), Filter.Low((6800 - 2200 * size) * Math.Sqrt(open)) }) for (int i = 0; i < n; i++) x[i] = f.Run(x[i]);
            var peak = x.Max(v => Math.Abs(v)) + 1e-9; var top = new[] { 0.72, 0.92, 0.98, 0.97 }[kind];
            int end = (int)(0.06 * Rate);
            // The highest peaks bend over, so the rest of the shot comes out louder.
            return x.Select((v, i) => (float)(Math.Tanh(1.5 * v / peak) / Math.Tanh(1.5) * top * Math.Min(1, (n - 1 - i) / (double)end))).ToArray();
        }

        public static byte[] Wav(float[] x)
        {
            using (var m = new MemoryStream()) using (var w = new BinaryWriter(m))
            {
                w.Write(Encoding.ASCII.GetBytes("RIFF")); w.Write(36 + x.Length * 2); w.Write(Encoding.ASCII.GetBytes("WAVEfmt "));
                w.Write(16); w.Write((short)1); w.Write((short)1); w.Write(Rate); w.Write(Rate * 2); w.Write((short)2); w.Write((short)16);
                w.Write(Encoding.ASCII.GetBytes("data")); w.Write(x.Length * 2);
                foreach (var v in x) w.Write((short)Math.Round(Math.Max(-1f, Math.Min(1f, v)) * 32767));
                return m.ToArray();
            }
        }

        // ---------------------------------------------------------------- a drive to listen to

        // Fades and bends the loops like the game does, over a short made-up drive: idle, two blips, up through the gears, the limiter, off the pedal.
        public float[] Drive(double pops = 0.8)
        {
            var speeds = Speeds();
            var loops = Parts.ToDictionary(p => p, p => speeds.AsParallel().AsOrdered().Select(r => Loop(p, r)).ToArray());
            var bangs = BangCounts.Select((c, k) => Enumerable.Range(0, c).Select(i => Bang(k, i)).ToArray()).ToArray();
            var play = Path_(pops);
            var x = new double[play.Rpm.Length];
            var at = Parts.ToDictionary(p => p, p => new double[speeds.Length]);
            double load = 0;
            for (int i = 0; i < x.Length; i++)
            {
                double rpm = play.Rpm[i]; load += (play.Throttle[i] - load) * 0.0009;
                int hi = 1; while (hi < speeds.Length - 1 && speeds[hi] < rpm) hi++;
                var mix = Math.Max(0, Math.Min(1, (rpm - speeds[hi - 1]) / (speeds[hi] - speeds[hi - 1])));
                foreach (var p in Parts)
                {
                    bool on = p == Part.EngineOn || p == Part.ExhaustOn, exhaust = p == Part.ExhaustOn || p == Part.ExhaustOff;
                    var loud = Math.Sqrt(on ? load : 1 - load) * (exhaust ? 1.0 : 0.6);
                    for (int k = hi - 1; k <= hi; k++)
                    {
                        var a = loops[p][k]; var pos = at[p][k]; int j = (int)pos; var part = pos - j;
                        x[i] += loud * Math.Sqrt(k == hi ? mix : 1 - mix) * (a[j] * (1 - part) + a[(j + 1) % a.Length] * part);
                        pos += rpm / speeds[k]; at[p][k] = pos >= a.Length ? pos - a.Length : pos;
                    }
                }
            }
            foreach (var b in play.Bangs)
            {
                var a = bangs[b.Item2][b.Item3 % bangs[b.Item2].Length];
                double pos = 0;
                for (int i = b.Item1; i < x.Length && pos < a.Length - 1; i++, pos += b.Item5) { int j = (int)pos; x[i] += b.Item4 * (a[j] + (a[j + 1] - a[j]) * (pos - j)); }
            }
            return x.Select(v => (float)(0.98 * Math.Tanh(v * 1.25))).ToArray();
        }

        class Run { public double[] Rpm, Throttle; public List<Tuple<int, int, int, double, double>> Bangs = new List<Tuple<int, int, int, double, double>>(); }

        Run Path_(double pops)
        {
            var dice = new Dice(4242);
            var rpm = new List<double>(); var gas = new List<double>(); var run = new Run();
            double now = 950, top = s.Redline;
            void Hit(int kind, double loud) => run.Bangs.Add(Tuple.Create(rpm.Count, kind, (int)(dice.Next() * 97), loud * (0.75 + 0.35 * dice.Next()), 0.93 + 0.12 * dice.Next()));
            void Go(double seconds, double to, double throttle, double curve = 1)
            {
                double from = now; int n = (int)(seconds * Rate);
                for (int i = 0; i < n; i++) { now = from + (to - from) * Math.Pow(i / (double)n, curve); rpm.Add(now + (throttle < 0.05 && to < 1100 ? 25 * Math.Sin(i * 0.0011) : 0)); gas.Add(throttle); }
            }
            void Crackle(double seconds, double to, double much)
            {
                // Off the pedal: thick at first, then thinner.
                Hit(2, 0.8 * much);
                double from = now, wait = 0.16; int n = (int)(seconds * Rate), row = 2;
                for (int i = 0; i < n; i++)
                {
                    var t = i / (double)n; now = from + (to - from) * Math.Pow(t, 0.8);
                    rpm.Add(now); gas.Add(0);
                    wait -= 1.0 / Rate;
                    if (wait > 0 || t > 0.85) continue;
                    var d = dice.Next();
                    Hit(d < 0.14 * pops ? 2 : d < 0.8 ? 1 : 0, much * (1 - 0.5 * t));
                    row = row > 0 ? row - 1 : (int)(1 + 3 * dice.Next());
                    wait = (row > 0 ? 0.095 + 0.015 * dice.Next() : 0.26 + 0.3 * dice.Next()) * (0.85 + 0.4 * t) / Math.Max(0.4, pops);
                }
            }
            Go(3.0, 950, 0);
            Go(0.28, top * 0.62, 1, 0.8); Crackle(0.75, 1300, 0.7); Go(0.3, 1000, 0);
            Go(0.36, top * 0.86, 1, 0.8); Crackle(1.1, 1300, 0.9); Go(0.3, 1000, 0);
            Go(0.35, top * 0.45, 0.8);
            foreach (var g in new[] { new[] { 1.5, 0.62 }, new[] { 2.1, 0.68 }, new[] { 2.7, 0.73 } })
            {
                Go(g[0], top * 0.985, 1, 0.85);
                Hit(3, 0.95); Go(0.09, top * (g[1] + 0.12), 0.1); Go(0.05, top * g[1], 0.6);
            }
            Go(2.4, top * 0.99, 1, 0.8);
            for (int i = 0; i < 9; i++) { Hit(i % 3 == 0 ? 2 : 1, 0.75); Go(0.035, top * 0.955, 0.1); Go(0.055, top * 0.995, 1); }   // the limiter
            Crackle(1.7, top * 0.5, 1);
            Go(0.14, top * 0.78, 0.9); Crackle(1.2, top * 0.42, 0.9);
            Go(0.14, top * 0.7, 0.9); Crackle(1.6, 1400, 0.8);
            Go(1.4, 950, 0, 0.4);
            run.Rpm = rpm.ToArray(); run.Throttle = gas.ToArray();
            return run;
        }
    }
}
