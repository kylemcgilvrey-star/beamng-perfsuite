using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace PerfSuite.Setup
{
    static class Theme
    {
        public static readonly Color Back = Color.FromArgb(14, 16, 20), Card = Color.FromArgb(23, 26, 32), Line = Color.FromArgb(40, 44, 53), Text = Color.FromArgb(234, 236, 240),
            Muted = Color.FromArgb(150, 156, 168), Accent = Color.FromArgb(118, 185, 0), AccentHover = Color.FromArgb(140, 208, 20), Warn = Color.FromArgb(242, 180, 0),
            Fail = Color.FromArgb(242, 85, 85), Info = Color.FromArgb(110, 168, 255);

        public static Color Of(State s) => s == State.Ok ? Accent : s == State.Warn ? Warn : s == State.Fail ? Fail : Info;

        public static GraphicsPath Round(Rectangle r, int radius)
        {
            var p = new GraphicsPath();
            int d = radius * 2;
            p.AddArc(r.X, r.Y, d, d, 180, 90);
            p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
            p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
            p.CloseFigure();
            return p;
        }
    }

    class FlatButton : Button
    {
        public bool Primary;
        bool hover;

        public FlatButton() { SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true); Cursor = Cursors.Hand; }
        protected override void OnMouseEnter(EventArgs e) { hover = true; Invalidate(); base.OnMouseEnter(e); }
        protected override void OnMouseLeave(EventArgs e) { hover = false; Invalidate(); base.OnMouseLeave(e); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Parent.BackColor);
            var on = hover && Enabled;
            var fill = !Enabled ? Theme.Card : Primary ? (on ? Theme.AccentHover : Theme.Accent) : on ? Theme.Line : Theme.Card;
            using (var p = Theme.Round(new Rectangle(0, 0, Width - 1, Height - 1), Font.Height / 3))
            using (var b = new SolidBrush(fill))
            using (var pen = new Pen(Focused && ShowFocusCues ? Theme.Text : Primary && Enabled ? fill : Theme.Line))
            {
                g.FillPath(b, p);
                g.DrawPath(pen, p);
            }
            TextRenderer.DrawText(g, Text, Font, ClientRectangle, !Enabled ? Theme.Muted : Primary ? Theme.Back : Theme.Text, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        }
    }

    class DrawPanel : Panel { public DrawPanel() { DoubleBuffered = true; ResizeRedraw = true; } }

    class MainForm : Form, IUi
    {
        readonly float dpi;
        readonly Label path = new Label(), status = new Label(), update = new Label();
        readonly DrawPanel checks = new DrawPanel(), bar = new DrawPanel(), qrPanel = new DrawPanel();
        readonly TextBox log = new TextBox();
        readonly FlatButton install = new FlatButton { Primary = true }, change = new FlatButton(), dlss5 = new FlatButton(), ray = new FlatButton(), remove = new FlatButton(), details = new FlatButton(), admin = new FlatButton();
        List<Check> list = new List<Check>();
        Game game;
        bool[,] qr;
        int percent;
        CancellationTokenSource running;
        readonly string userFolder;

        int S(int v) => (int)Math.Round(v * dpi);

        public MainForm(string gameFolder, string user)
        {
            using (var g = CreateGraphics()) dpi = g.DpiX / 96f;
            userFolder = user;
            Text = "BeamNG Performance Suite Setup";
            using (var s = Util.Resource("app.ico")) Icon = new Icon(s);
            Font = new Font("Segoe UI", 9.75f);
            BackColor = Theme.Back;
            ForeColor = Theme.Text;
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;

            Add(new Label { Text = "BeamNG Performance Suite", Font = new Font("Segoe UI Semibold", 17f), ForeColor = Theme.Text, AutoSize = true }, 22, 16);
            Add(new Label { Text = "DLSS 5, frame generation, Reflex, Frame Warp, LOD and stats under F3. Version " + Util.AppVersion, ForeColor = Theme.Muted, AutoSize = true }, 24, 52);
            path.ForeColor = Theme.Muted; path.AutoEllipsis = true; path.TextAlign = ContentAlignment.MiddleLeft;
            Add(path, 24, 82, 440, 30);
            Add(change, 476, 82, 140, 30, "Change folder", (o, e) => PickFolder());
            checks.Paint += PaintChecks;
            Add(checks, 24, 122, 592, 262);
            Add(install, 24, 398, 230, 42, "Install", (o, e) => Run(s => s.Install()));
            Add(dlss5, 264, 398, 170, 42, "Add DLSS 5", (o, e) => AddDlss5());
            Add(ray, 444, 398, 172, 42, "Add ray tracing", (o, e) => ToggleRay());
            status.ForeColor = Theme.Text; status.AutoEllipsis = true;
            Add(status, 24, 452, 592, 40);
            bar.Paint += (o, e) => { using (var b = new SolidBrush(Theme.Line)) e.Graphics.FillRectangle(b, bar.ClientRectangle); using (var b = new SolidBrush(Theme.Accent)) e.Graphics.FillRectangle(b, 0, 0, bar.Width * percent / 100, bar.Height); };
            Add(bar, 24, 496, 592, 4);
            Add(details, 24, 512, 130, 30, "Show details", (o, e) => ShowDetails(!log.Visible));
            Add(admin, 164, 512, 200, 30, "Restart as administrator", (o, e) => Elevate());
            Add(remove, 486, 512, 130, 30, "Uninstall", (o, e) => ConfirmRemove());
            update.ForeColor = Theme.Accent; update.Cursor = Cursors.Hand; update.AutoSize = true; update.Visible = false;
            update.Click += (o, e) => Open(Installer.ReleasesPage);
            Add(update, 372, 519);
            log.Multiline = true; log.ReadOnly = true; log.BorderStyle = BorderStyle.None; log.BackColor = Theme.Card; log.ForeColor = Theme.Muted; log.ScrollBars = ScrollBars.Vertical; log.Visible = false;
            log.Font = new Font("Consolas", 9f);
            Add(log, 24, 554, 592, 170);
            qrPanel.Paint += PaintQr; qrPanel.Visible = false; qrPanel.BackColor = Color.White;
            Add(qrPanel, 170, 122, 300, 262);
            qrPanel.BringToFront();
            ShowDetails(false);

            FormClosing += (o, e) => { if (running != null) { running.Cancel(); e.Cancel = true; status.Text = "Stopping..."; } };
            var bin = Game.Normalize(gameFolder) ?? Game.Find();
            game = bin != null ? new Game(bin, userFolder) : null;
            Shown += (o, e) =>
            {
                Recheck();
                Task.Run(() => Installer.NewerRelease()).ContinueWith(t => { if (t.Result != null && !IsDisposed) BeginInvoke((Action)(() => { update.Text = "Version " + t.Result + " is out. Get it"; update.Visible = true; })); });
            };
        }

        void Add(Control c, int x, int y, int w = 0, int h = 0, string text = null, EventHandler click = null)
        {
            c.Location = new Point(S(x), S(y));
            if (w > 0) c.Size = new Size(S(w), S(h));
            if (text != null) c.Text = text;
            if (click != null) c.Click += click;
            Controls.Add(c);
        }

        void ShowDetails(bool on)
        {
            log.Visible = on;
            details.Text = on ? "Hide details" : "Show details";
            ClientSize = new Size(S(640), S(on ? 740 : 558));
        }

        static void Open(string url) { try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch (Exception) { } }

        // ---------------------------------------------------------------- drawing

        void PaintChecks(object sender, PaintEventArgs e)
        {
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (var p = Theme.Round(new Rectangle(0, 0, checks.Width - 1, checks.Height - 1), S(8)))
            using (var b = new SolidBrush(Theme.Card)) using (var pen = new Pen(Theme.Line)) { g.FillPath(b, p); g.DrawPath(pen, p); }
            int row = Math.Min(S(28), (checks.Height - S(12)) / Math.Max(1, list.Count)), y = S(6);
            foreach (var c in list)
            {
                using (var b = new SolidBrush(Theme.Of(c.State))) g.FillEllipse(b, S(14), y + row / 2 - S(4), S(8), S(8));
                var flags = TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
                TextRenderer.DrawText(g, c.Name, Font, new Rectangle(S(30), y, S(130), row), Theme.Text, flags);
                TextRenderer.DrawText(g, c.Text, Font, new Rectangle(S(160), y, checks.Width - S(170), row), c.State == State.Ok || c.State == State.Info ? Theme.Muted : Theme.Of(c.State), flags);
                y += row;
            }
        }

        void PaintQr(object sender, PaintEventArgs e)
        {
            if (qr == null) return;
            int n = qr.GetLength(0), size = Math.Min(qrPanel.Width, qrPanel.Height) / (n + 6), x0 = (qrPanel.Width - n * size) / 2, y0 = (qrPanel.Height - n * size) / 2;
            for (int y = 0; y < n; y++) for (int x = 0; x < n; x++) if (qr[y, x]) e.Graphics.FillRectangle(Brushes.Black, x0 + x * size, y0 + y * size, size, size);
        }

        // ---------------------------------------------------------------- what setup reports, from its own thread

        void OnUi(Action a) { if (InvokeRequired) BeginInvoke(a); else a(); }
        void IUi.Step(int p, string t) => OnUi(() => { percent = p; bar.Invalidate(); status.ForeColor = Theme.Text; status.Text = t; });
        void IUi.Log(string t) => OnUi(() => log.AppendText(t + Environment.NewLine));
        void IUi.ShowQr(bool[,] q) => OnUi(() => { qr = q; qrPanel.Visible = q != null; qrPanel.Invalidate(); });
        bool IUi.AskSteam() => (bool)Invoke((Func<bool>)(() =>
        {
            var a = MessageBox.Show(this, "Frame Warp needs one NVIDIA file (about 1 MB) that comes with THE FINALS, a free game on Steam. It's downloaded with DepotDownloader, straight from Steam.\n\n"
                + "1. THE FINALS has to be in your Steam library. You don't need to install it.\n2. A QR code appears here. Scan it with the Steam app on your phone (Steam Guard).\n\n"
                + "Yes: show the QR code\nNo: open THE FINALS on Steam first\nCancel: skip this for now", "One Steam step", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Information);
            if (a != DialogResult.No) return a == DialogResult.Yes;
            Open("https://store.steampowered.com/app/2073850/");
            return MessageBox.Show(this, "Press OK when THE FINALS is in your library.", "One Steam step", MessageBoxButtons.OKCancel) == DialogResult.OK;
        }));

        // ---------------------------------------------------------------- actions

        async void Recheck()
        {
            var g = game;
            path.Text = g != null ? "Game folder: " + Path.GetDirectoryName(g.Bin64) : "BeamNG.drive wasn't found";
            Enable(false);
            list = await Task.Run(() => Game.CheckAll(g));
            checks.Invalidate();
            Enable(running == null);
        }

        void Enable(bool on)
        {
            var ok = on && game != null;
            install.Text = game?.Installed == true ? "Update / reinstall" : "Install";
            install.Enabled = ok && !list.Exists(c => c.State == State.Fail);
            dlss5.Enabled = ok && Game.Rtx50 && File.Exists(game.In(Manifest.Name));
            dlss5.Text = game != null && Dlss5.Present(game) ? "Update DLSS 5" : "Add DLSS 5";
            ray.Enabled = ok && File.Exists(game.In(Manifest.Name));
            ray.Text = game != null && RayTracing.Installed(game) ? "Remove ray tracing" : "Add ray tracing";
            remove.Enabled = ok && File.Exists(game.In(Manifest.Name));
            change.Enabled = on;
            admin.Visible = ok && !game.Writable();
        }

        async void Run(Action<Installer> work)
        {
            if (running != null || game == null) return;
            running = new CancellationTokenSource();
            var token = running.Token;
            Enable(false);
            try
            {
                await Task.Run(() => { using (var s = new Installer(game, this, token)) try { work(s); } finally { if (File.Exists(game.In(Manifest.Name))) s.M.Save(); } });
            }
            catch (OperationCanceledException) { Say("Stopped. Press Update to finish later", Theme.Warn); }
            catch (Exception e) { Say(e.Message, Theme.Fail); ((IUi)this).Log("Failed: " + e); }
            running = null;
            qrPanel.Visible = false;
            Recheck();
        }

        void Say(string text, Color color) { percent = 0; bar.Invalidate(); status.ForeColor = color; status.Text = text; }

        void PickFolder()
        {
            using (var d = new OpenFileDialog { Title = "Pick BeamNG.drive.exe or BeamNG.drive.x64.exe", Filter = "BeamNG.drive|BeamNG.drive*.exe", InitialDirectory = game != null ? Path.GetDirectoryName(game.Bin64) : "" })
            {
                if (d.ShowDialog(this) != DialogResult.OK) return;
                var bin = Game.Normalize(d.FileName);
                if (bin == null) { Say("That isn't BeamNG.drive's folder", Theme.Fail); return; }
                game = new Game(bin, userFolder);
                Recheck();
            }
        }

        void AddDlss5()
        {
            using (var d = new OpenFileDialog { Title = "Pick the DLSS 5 zip you downloaded from Nexus Mods (Zip's mod 472)", Filter = "Zip files|*.zip" })
            {
                var known = Dlss5.Suggest();
                if (known != null) { d.InitialDirectory = Path.GetDirectoryName(known); d.FileName = Path.GetFileName(known); }
                if (d.ShowDialog(this) == DialogResult.OK) Run(s => s.AddDlss5(d.FileName));
            }
        }

        void ToggleRay()
        {
            var on = RayTracing.Installed(game);
            Run(s =>
            {
                if (on) RayTracing.Remove(s); else RayTracing.Install(s);
                s.Ui.Step(100, on ? "Ray tracing removed" : "Ray tracing added. Turn it on in ReShade's menu (Shift+F3): vort_MotionEffects, then NGLighting");
            });
        }

        void ConfirmRemove()
        {
            var text = "Remove the Performance Suite, and what this setup added with it?\n\nFiles and game settings it replaced are put back. Your other mods stay. The suite's own settings are deleted.";
            if (MessageBox.Show(this, text, "Uninstall", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) == DialogResult.OK) Run(s => s.Uninstall());
        }

        // The user folder goes along, because an administrator can be another account.
        void Elevate()
        {
            try
            {
                Process.Start(new ProcessStartInfo(Assembly.GetExecutingAssembly().Location, "/game \"" + game.Bin64 + "\" /user \"" + game.User + "\"") { UseShellExecute = true, Verb = "runas" });
                Close();
            }
            catch (System.ComponentModel.Win32Exception) { }  // the user said no
        }
    }
}
