using System;
using System.Globalization;
using System.Windows;
using System.Windows.Media;
using System.Windows.Media.Animation;

namespace PerfSuite.Setup
{
    // A rev counter. Standing still it shows how much of the suite is in place; while setup works, how far it is.
    class Gauge : FrameworkElement
    {
        const double From = 150, Sweep = 240;

        public static readonly DependencyProperty ValueProperty = DependencyProperty.Register("Value", typeof(double), typeof(Gauge), new FrameworkPropertyMetadata(0.0, FrameworkPropertyMetadataOptions.AffectsRender));
        public static readonly DependencyProperty ColorProperty = DependencyProperty.Register("Color", typeof(Color), typeof(Gauge), new FrameworkPropertyMetadata(Colors.White, FrameworkPropertyMetadataOptions.AffectsRender));
        public double Value { get => (double)GetValue(ValueProperty); set => SetValue(ValueProperty, value); }
        public Color Color { get => (Color)GetValue(ColorProperty); set => SetValue(ColorProperty, value); }

        static readonly Brush Track = Frozen(Color.FromRgb(0x24, 0x29, 0x31)), Off = Frozen(Color.FromRgb(0x4A, 0x52, 0x5F)), Numbers = Frozen(Color.FromRgb(0x8C, 0x95, 0xA3)), Hub = Frozen(Color.FromRgb(0x12, 0x15, 0x1A));
        static readonly Typeface Face = new Typeface(new FontFamily("Bahnschrift, Segoe UI"), FontStyles.Normal, FontWeights.Normal, FontStretches.SemiCondensed);
        static Brush Frozen(Color c) { var b = new SolidColorBrush(c); b.Freeze(); return b; }

        // Moves there like a needle does: quick, then settling. At once when Windows animations are off.
        public double Target { get; private set; }
        public void Go(double to, double seconds = 0.6)
        {
            Target = to;
            if (!SystemParameters.ClientAreaAnimation || seconds <= 0) { BeginAnimation(ValueProperty, null); Value = to; return; }
            BeginAnimation(ValueProperty, new DoubleAnimation(to, TimeSpan.FromSeconds(seconds)) { EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut } });
        }

        static Point At(Point c, double r, double degrees) { var a = degrees * Math.PI / 180; return new Point(c.X + r * Math.Cos(a), c.Y + r * Math.Sin(a)); }

        static Geometry Arc(Point c, double r, double from, double sweep)
        {
            var g = new StreamGeometry();
            using (var x = g.Open()) { x.BeginFigure(At(c, r, from), false, false); x.ArcTo(At(c, r, from + sweep), new Size(r, r), 0, sweep > 180, SweepDirection.Clockwise, true, false); }
            g.Freeze();
            return g;
        }

        protected override void OnRender(DrawingContext d)
        {
            double v = Math.Max(0, Math.Min(1, Value)), size = Math.Min(ActualWidth, ActualHeight), r = size / 2 - 8;
            if (r < 20) return;
            var c = new Point(ActualWidth / 2, ActualHeight / 2);
            var on = Frozen(Color);
            Pen Line(Brush b, double w, PenLineCap cap = PenLineCap.Flat) => new Pen(b, w) { StartLineCap = cap, EndLineCap = cap };

            d.DrawGeometry(null, Line(Track, 10), Arc(c, r, From, Sweep));
            if (v > 0.002)
            {
                d.DrawGeometry(null, new Pen(new SolidColorBrush(Color) { Opacity = 0.16 }, 22), Arc(c, r, From, Sweep * v));
                d.DrawGeometry(null, Line(on, 10), Arc(c, r, From, Sweep * v));
            }
            for (int i = 0; i <= 50; i++)
            {
                var at = i / 50.0;
                var a = From + Sweep * at;
                var big = i % 10 == 0;
                var lit = v > 0.002 && at <= v + 0.001;
                d.DrawLine(Line(lit ? on : Off, big ? 2.5 : 1), At(c, r - 13, a), At(c, r - (big ? 25 : 18), a));
                if (!big) continue;
                var t = new FormattedText((i * 2).ToString(CultureInfo.InvariantCulture), CultureInfo.InvariantCulture, FlowDirection.LeftToRight, Face, 13, lit ? Brushes.White : Numbers, VisualTreeHelper.GetDpi(this).PixelsPerDip);
                var p = At(c, r - 40, a);
                d.DrawText(t, new Point(p.X - t.Width / 2, p.Y - t.Height / 2));
            }
            var n = From + Sweep * v;
            var needle = new StreamGeometry();
            using (var x = needle.Open())
            {
                x.BeginFigure(At(c, r - 54, n), true, true);
                x.LineTo(At(c, 5, n + 90), true, true); x.LineTo(At(c, 20, n + 180), true, true); x.LineTo(At(c, 5, n - 90), true, true);
            }
            d.DrawGeometry(Brushes.White, null, needle);
            d.DrawEllipse(Hub, Line(on, 3), c, 11, 11);
        }
    }
}
