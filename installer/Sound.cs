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
        public int Aggression = 85, Growl = 60, Rasp = 65, Whine = 45, Boom = 80;   // Boom: how big the bangs are

        public SoundSpec Copy() => (SoundSpec)MemberwiseClone();

        // All made from scratch by the code below. The first one is the test sound: the straight-cut race V8 of street racing games.
        public static readonly SoundSpec[] Presets =
        {
            new SoundSpec(),
            new SoundSpec { Name = "Big Block V8", Uneven = true, Redline = 6800, Aggression = 75, Growl = 95, Rasp = 40, Whine = 5, Boom = 90 },
            new SoundSpec { Name = "Tuner Straight Six", Cylinders = 6, Redline = 8200, Aggression = 80, Growl = 45, Rasp = 75, Whine = 30, Boom = 85 },
            new SoundSpec { Name = "Rally Four", Cylinders = 4, Uneven = true, Redline = 7600, Aggression = 90, Growl = 70, Rasp = 80, Whine = 35, Boom = 100 },
            new SoundSpec { Name = "Screaming V10", Cylinders = 10, Redline = 9400, Aggression = 80, Growl = 35, Rasp = 60, Whine = 35, Boom = 65 },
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
            s.Aggression = Limit(Aggression, 0, 100); s.Growl = Limit(Growl, 0, 100); s.Rasp = Limit(Rasp, 0, 100); s.Whine = Limit(Whine, 0, 100); s.Boom = Limit(Boom, 0, 100);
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
        readonly double aggression, growl, rasp, whine, boom;
        public SoundMaker(SoundSpec spec)
        {
            s = spec.Clean();
            aggression = s.Aggression / 100.0; growl = s.Growl / 100.0; rasp = s.Rasp / 100.0; whine = s.Whine / 100.0; boom = s.Boom / 100.0;
        }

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
            for (double r = 750; r < s.Redline * 0.97; r *= r < 2000 ? 1.32 : r < 5000 ? 1.22 : 1.15) all.Add((int)Math.Round(r / 10) * 10);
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
            int cycles = Math.Max(8, (int)Math.Round(1.5 * Rate / cycle)), length = (int)Math.Round(cycles * cycle);
            cycle = (double)length / cycles;
            var fire = Firing();
            var bank = new[] { new double[length], new double[length] };
            var hiss = new double[length];
            // Headers of different lengths: the pulses arrive a little early or late. That is the burble of a boxer or an old V8.
            var header = fire.Select((f, i) => (s.Uneven ? 0.0011 : 0.00012) * Rate * (0.5 + 0.5 * Math.Sin(i * 2.4 + 1))).ToArray();
            var own = fire.Select(f => 1 + (0.10 + 0.12 * aggression) * dice.Both()).ToArray();   // no two cylinders alike: what makes it rough
            double sharp = (on ? 0.00026 : 0.00052) * (1.5 - 0.75 * aggression) * Rate;          // rise of a pulse
            double wide = Math.Min((on ? 0.0034 : 0.0024) * Rate, cycle / s.Cylinders * 0.55);     // its length
            for (int c = 0; c < cycles; c++)
            {
                var breath = 1 + (on ? 0.05 : 0.12) * dice.Both();
                for (int f = 0; f < fire.Length; f++)
                {
                    var at = (c + fire[f][0]) * cycle + header[f] + dice.Both() * (on ? 0.0015 : 0.005) * cycle / s.Cylinders;
                    var size = own[f] * breath * (1 + (on ? 0.08 : 0.3) * dice.Both());
                    if (!on && dice.Next() < 0.06 + 0.1 * aggression) size *= 1.9;                 // unburnt fuel going off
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
            var x = exhaust ? Exhaust(bank, hiss, on, speed) : Engine(bank, hiss, on, speed, cycles, cycle, dice);
            // Louder towards the redline, and a foot off the pedal is quieter.
            var level = 0.105 + 0.105 * Math.Pow(speed, 0.8);
            if (!on) level *= exhaust ? 0.62 : 0.55;
            return Level(x, level);
        }

        double[] Exhaust(double[][] bank, double[] hiss, bool on, double speed)
        {
            int n = hiss.Length;
            var x = new double[n];
            Around(hiss, Filter.High(900), Filter.Low(5200 + 3800 * rasp));
            for (int b = 0; b < 2; b++)
            {
                // The pipe: what reaches the open end comes back upside down.
                int delay = (int)(Rate * (0.0083 + 0.0031 * b + (s.Uneven ? 0.0022 : 0)));
                var line = new double[delay];
                double soft = 0, back = 0.42 + 0.16 * growl;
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
            var noise = (0.10 + 0.55 * rasp) * (on ? 1 : 0.8);
            for (int i = 0; i < n; i++) x[i] += noise * hiss[i];
            Around(x, Filter.High(38), Filter.Peak(95 + 35 * speed, 0.9, 7 * growl), Filter.Peak(430, 1.1, 3 + 3 * aggression), Filter.Peak(3000, 0.5, 5 + 7 * aggression));
            Drive(x, (on ? 1.2 : 0.8) + 4.2 * aggression * (on ? 1 : 0.55), 0.22);
            // The silencer that isn't there: a bark around 1 kHz, a rasp above it.
            Around(x, Filter.High(42), Filter.Peak(240, 0.9, 2 + 3 * growl), Filter.Peak(1050 + 350 * speed, 1.2, 2 + 5 * aggression), Filter.Peak(3100, 0.7, (on ? 5 : 2) + (on ? 7 : 5) * rasp),
                Filter.Low((on ? 6200 : 4200) + 5000 * (0.5 * rasp + 0.5 * aggression)));
            return x;
        }

        double[] Engine(double[][] bank, double[] hiss, bool on, double speed, int cycles, double cycle, Dice dice)
        {
            int n = hiss.Length;
            var intake = new double[n];
            for (int i = 0; i < n; i++) intake[i] = bank[0][i] + bank[1][i] + 0.25 * hiss[i];
            var honk = (double[])intake.Clone(); var bite = (double[])intake.Clone();
            Around(honk, Filter.Band(310 + 120 * speed, 1.6)); Around(bite, Filter.Band(820 + 260 * speed, 1.8));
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
            Around(x, Filter.High(70), Filter.Peak(170, 0.8, 3 * growl), Filter.Peak(2300, 0.6, 5 + 5 * aggression), Filter.Low(on ? 8500 : 6000));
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
            double size = new[] { 0.16, 0.45, 1.0, 0.85 }[kind] * (0.6 + 0.5 * boom);
            int n = (int)(Rate * new[] { 0.16, 0.34, 0.95, 0.75 }[kind]);
            var x = new double[n];
            void Hit(double at, double loud)
            {
                int from = (int)(at * Rate);
                double fall = (0.0045 + 0.016 * size) * Rate * (0.85 + 0.3 * dice.Next()), tail = fall * 4.5;
                double hz = (175 - 95 * size) * (0.88 + 0.24 * dice.Next()), turn = 0;
                double shock = (0.0005 + 0.0011 * size) * Rate;
                for (int i = from; i < n; i++)
                {
                    double t = i - from;
                    turn += 2 * Math.PI * hz * (1 + 1.5 * Math.Exp(-t / (0.007 * Rate))) / Rate;
                    var front = t < 2.4 * shock ? 1.7 * (1 - t / (1.2 * shock)) : 0;                // the shock wave
                    var body = Math.Sin(turn) * Math.Exp(-t / (fall * 2.6)) * (0.35 + 1.0 * size);  // the thump
                    var fire = dice.Both() * (1.0 * Math.Exp(-t / fall) + 0.16 * size * Math.Exp(-t / tail));
                    x[i] += loud * (front + body + fire);
                }
            }
            Hit(0, 1);
            if (kind == 1 && dice.Next() < 0.5) Hit(0.028 + 0.03 * dice.Next(), 0.5);
            if (kind == 2) { Hit(0.012 + 0.01 * dice.Next(), 0.55); if (dice.Next() < 0.6) Hit(0.07 + 0.05 * dice.Next(), 0.35); }
            if (kind == 3) Hit(0.045 + 0.02 * dice.Next(), 0.8);
            // The same pipe the engine plays through, and a wall across the street.
            int pipe = (int)(0.0083 * Rate), wall = (int)((0.071 + 0.02 * dice.Next()) * Rate);
            var y = new double[n];
            double soft = 0, far = 0;
            for (int i = 0; i < n; i++)
            {
                if (i >= pipe) soft += 0.4 * (y[i - pipe] - soft);
                y[i] = x[i] - 0.45 * soft;
            }
            for (int i = n - 1; i >= wall; i--) x[i] = y[i];
            for (int i = 0; i < n; i++) { if (i >= wall) far += 0.16 * (y[i - wall] - far); x[i] = Math.Tanh((1.5 + 2.2 * aggression) * (y[i] + 0.3 * size * far)); }
            var filters = new[] { Filter.High(45), Filter.Peak(1500, 0.9, 4 + 3 * rasp), Filter.Low(5200 + 5200 * (1 - size * 0.6)) };
            foreach (var f in filters) for (int i = 0; i < n; i++) x[i] = f.Run(x[i]);
            var peak = x.Max(v => Math.Abs(v)) + 1e-9; var top = new[] { 0.5, 0.72, 0.97, 0.92 }[kind];
            int end = (int)(0.02 * Rate);
            return x.Select((v, i) => (float)(v / peak * top * Math.Min(1, (n - 1 - i) / (double)end))).ToArray();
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
            void Hit(int kind, double loud) => run.Bangs.Add(Tuple.Create(rpm.Count, kind, (int)(dice.Next() * 97), loud * (0.75 + 0.35 * dice.Next()), 0.9 + 0.22 * dice.Next()));
            void Go(double seconds, double to, double throttle, double curve = 1)
            {
                double from = now; int n = (int)(seconds * Rate);
                for (int i = 0; i < n; i++) { now = from + (to - from) * Math.Pow(i / (double)n, curve); rpm.Add(now + (throttle < 0.05 && to < 1100 ? 25 * Math.Sin(i * 0.0011) : 0)); gas.Add(throttle); }
            }
            void Crackle(double seconds, double to, double much)
            {
                // Off the pedal: thick at first, then thinner.
                Hit(2, 0.8 * much);
                double from = now, wait = 0.05; int n = (int)(seconds * Rate);
                for (int i = 0; i < n; i++)
                {
                    var t = i / (double)n; now = from + (to - from) * Math.Pow(t, 0.8);
                    rpm.Add(now); gas.Add(0);
                    wait -= 1.0 / Rate;
                    if (wait > 0 || t > 0.85) continue;
                    var d = dice.Next();
                    Hit(d < 0.1 * pops ? 2 : d < 0.45 ? 1 : 0, much * (1 - 0.6 * t));
                    wait = (dice.Next() < 0.6 ? 0.03 + 0.05 * dice.Next() : 0.09 + 0.2 * dice.Next()) * (0.7 + t) / Math.Max(0.25, pops);
                }
            }
            Go(1.3, 950, 0);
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
