using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Linq;
using System.Runtime.InteropServices;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace DualLog
{
    internal static class WindowFrame
    {
        private const int UseImmersiveDarkMode = 20, CornerPreference = 33, Round = 2;

        [DllImport("user32.dll")]
        internal static extern uint GetDpiForWindow(IntPtr handle);

        [DllImport("dwmapi.dll")]
        private static extern int DwmSetWindowAttribute(IntPtr handle, int attr, ref int value, int size);

        // Both windows use the compositor's contour, including at fractional DPI.
        // A WinForms Region on the top-level HWND would disable DWM rounding.
        internal static bool Apply(IntPtr handle, bool night)
        {
            int mode = night ? 1 : 0, corners = Round;
            if (DwmSetWindowAttribute(handle, UseImmersiveDarkMode, ref mode, 4) != 0)
                DwmSetWindowAttribute(handle, 19, ref mode, 4);
            return DwmSetWindowAttribute(handle, CornerPreference, ref corners, 4) == 0;
        }
    }

    internal sealed class DrawerItem
    {
        public string kind { get; set; }
        public string id { get; set; }
        public string title { get; set; }
        public string detail { get; set; }
        public string color { get; set; }
        public bool linked { get; set; }
    }

    internal sealed class DrawerData
    {
        public string activeId { get; set; }
        public string total { get; set; }
        public DrawerItem[] items { get; set; }
        internal static DrawerData Parse(string json)
        {
            if (json.Length > 256 * 1024) return null;
            try
            {
                var data = new JavaScriptSerializer { RecursionLimit = 6 }.Deserialize<DrawerData>(json);
                if (data == null || data.items == null || data.items.Length > 132 ||
                    data.items.Any(x => x == null || String.IsNullOrEmpty(x.id) || String.IsNullOrEmpty(x.title)))
                    return null;
                return data;
            }
            catch (ArgumentException) { return null; }
            catch (InvalidOperationException) { return null; }
        }
    }

    // The calendar owns the timer and storage. This window only renders local
    // snapshots and sends selections back to the same WebView.
    internal sealed class TimerDrawer : Form
    {
        // Match the web controls in src/index.css, in logical pixels. Subtract
        // the scaled inset after rounding so concentric corners stay aligned.
        internal const int ControlRadius = 12, ControlInset = 3, SurfaceInset = 16;
        internal const int ActionSize = 36, ActionGap = 8;
        private const int DrawerWidth = 352, ListTop = 170, RowHeight = 48, MaxRows = 6;
        private const int FooterHeight = 60;
        private int Radius { get { return Px(ControlRadius); } }
        private int MarginPx { get { return Px(SurfaceInset); } }
        internal bool SystemCorners { get; private set; }
        private int InnerRadius { get { return Radius - Px(ControlInset); } }

        private readonly Label total = Caption(), title = Caption(), time = Caption(), blank = Caption(), page = Caption();
        private readonly DrawerButton calendar = new DrawerButton(), primary = new DrawerButton(), finish = new DrawerButton(), action = new DrawerButton();
        private readonly DrawerButton prev = new DrawerButton(), next = new DrawerButton();
        private readonly DrawerButton[] tabs = { new DrawerButton(), new DrawerButton(), new DrawerButton() };
        private readonly DrawerButton[] rows = Enumerable.Range(0, MaxRows).Select(i => new DrawerButton()).ToArray();
        private readonly Timer refresh = new Timer { Interval = 4000 }, notice = new Timer { Interval = 3300 };
        private readonly ToolTip hints = new ToolTip();
        private readonly Action<string> send;
        private readonly string[] kinds = { "plan", "task", "log" };
        private string state = "loading";
        private float scale = 1;
        private int tab, offset, capacity = MaxRows, pageSize = 3;
        private bool paged;
        private Point? anchor;
        private bool dark;
        private DrawerData data;
        private Color accent, muted, group, line, segmentTrack, segmentSelected;
        private bool Active { get { return state == "running" || state == "paused"; } }
        private static Label Caption()
        {
            return new Label { AutoEllipsis = true, UseMnemonic = false, TextAlign = ContentAlignment.MiddleLeft };
        }

        internal TimerDrawer(Action<string> command)
        {
            send = command;
            Text = "Parallel 计时";
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.Manual;
            AutoScaleMode = AutoScaleMode.None;
            DoubleBuffered = TopMost = KeyPreview = true;
            ShowInTaskbar = false;
            Controls.AddRange(new Control[] { total, calendar, title, time, primary, finish, blank, action, prev, page, next });
            blank.TextAlign = page.TextAlign = ContentAlignment.MiddleCenter;
            calendar.Text = "打开日历";
            calendar.Click += delegate { send("calendar"); };
            primary.Click += delegate { Command("timer:toggle:" + state); };
            finish.Text = "结束";
            finish.AccessibleName = "结束计时";
            finish.AccessibleDescription = "结束并编辑记录。按住 Ctrl 点击可按当前名称和标签保存。";
            hints.SetToolTip(finish, "结束并编辑记录\nCtrl + 单击直接保存");
            finish.Click += delegate { EndTimer((ModifierKeys & Keys.Control) != 0); };
            action.Click += delegate
            {
                if (!Active) send(tab < 2 ? "timer:new:" + kinds[tab] : "timer:today");
            };
            prev.Text = "‹"; next.Text = "›";
            prev.Arrow = -1; next.Arrow = 1;
            prev.AccessibleName = "上一页"; next.AccessibleName = "下一页";
            prev.Click += delegate { offset -= pageSize; Render(); };
            next.Click += delegate { offset += pageSize; Render(); };
            var titles = new[] { "今日计划", "待办", "最近" };
            for (int i = 0; i < tabs.Length; i++)
            {
                int n = i;
                tabs[n].Text = titles[n];
                tabs[n].Segment = true;
                tabs[n].Click += delegate { tab = n; offset = 0; Render(); };
            }
            for (int i = 0; i < rows.Length; i++)
            {
                int n = i;
                rows[n].Click += delegate
                {
                    var item = rows[n].Item;
                    if (item != null && !item.linked) Command("timer:pick:" + item.id);
                };
            }
            Controls.AddRange(tabs); Controls.AddRange(rows);
            Deactivate += delegate { Hide(); };
            FormClosing += delegate(object sender, FormClosingEventArgs e)
            {
                if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; Hide(); }
            };
            KeyDown += delegate(object o, KeyEventArgs e) { if (e.KeyCode == Keys.Escape) Hide(); };
            refresh.Tick += delegate { send("timer:refresh"); };
            VisibleChanged += delegate { refresh.Enabled = Visible; };
            notice.Tick += delegate { notice.Stop(); Render(); };
            Disposed += delegate { refresh.Dispose(); notice.Dispose(); hints.Dispose(); };
            SetTheme(false);
            Display(null);
        }

        internal void EndTimer(bool quick)
        {
            if (!Active || !finish.Enabled) return;
            if (quick && data != null && !String.IsNullOrEmpty(data.activeId))
                Command("timer:save:" + data.activeId);
            else Command("timer:finish");
        }

        private void Command(string request)
        {
            if (!primary.Enabled) return;
            primary.Enabled = finish.Enabled = action.Enabled = false;
            send(request);
        }

        internal void Notice(string message)
        {
            notice.Stop();
            total.Text = message;
            hints.SetToolTip(total, message);
            notice.Start();
        }

        internal void Display(string value)
        {
            var parts = (value ?? "").Split(new [] { '|' }, 4);
            time.Text = parts.Length == 4 ? parts[2] : "--:--:--";
            if (parts.Length == 4 && parts[1] == state && primary.Enabled && title.Tag as string == parts[3]) return;
            if (parts.Length == 4 && parts[1] == "busy" && Active)
            {
                primary.Enabled = finish.Enabled = action.Enabled = false;
                return;
            }
            state = parts.Length == 4 ? parts[1] : "loading";
            refresh.Interval = state == "running" ? 500 : 4000;
            string name = parts.Length == 4 ? parts[3] : "Parallel";
            title.Tag = name;
            title.Text = (state == "paused" ? "已暂停  ·  " : "") + name;
            hints.SetToolTip(title, name);
            primary.Text = state == "running" ? "暂停" : state == "paused" ? "继续" :
                state == "loading" ? "正在连接…" : state == "busy" ? "正在保存…" : "开始计时";
            primary.AccessibleName = primary.Text;
            hints.SetToolTip(primary, primary.Text);
            finish.Enabled = primary.Enabled = Active || state == "idle";
            finish.Visible = Active;
            LayoutButtons();
            Render();
        }

        internal void SetData(DrawerData value, bool reset)
        {
            data = value;
            if (reset)
            {
                notice.Stop();
                tab = offset = 0;
                if (data != null && data.items.Length > 0)
                {
                    int first = Array.IndexOf(kinds, data.items[0].kind);
                    if (first >= 0) tab = first;
                }
            }
            Render();
        }

        private void Render()
        {
            if (!notice.Enabled)
            {
                total.Text = data == null ? "Parallel" : "今日已记录  " + data.total;
                hints.SetToolTip(total, "");
            }
            var items = data == null ? new DrawerItem[0] : data.items.Where(x => x.kind == kinds[tab]).ToArray();
            // Keep the tabs still when switching between lists of different lengths.
            int longest = data == null ? 0 : data.items.GroupBy(x => x.kind).Select(g => g.Count()).DefaultIfEmpty().Max();
            pageSize = Math.Min(capacity, Math.Max(3, longest));
            int pages = Math.Max(1, (items.Length + pageSize - 1) / pageSize);
            paged = pages > 1;
            LayoutList(!Active || longest > pageSize);
            offset = Math.Max(0, Math.Min(offset / pageSize, pages - 1) * pageSize);
            for (int i = 0; i < tabs.Length; i++)
            {
                tabs[i].BackColor = i == tab ? segmentSelected : segmentTrack;
                tabs[i].ForeColor = i == tab ? ForeColor : muted;
                tabs[i].AccessibleDescription = i == tab ? "已选中" : "";
            }
            for (int i = 0; i < rows.Length; i++)
            {
                var row = rows[i];
                var item = i < pageSize && offset + i < items.Length ? items[offset + i] : null;
                row.Item = item;
                row.Visible = item != null;
                if (item == null)
                {
                    row.Text = row.AccessibleName = "";
                    hints.SetToolTip(row, "");
                    continue;
                }
                row.Enabled = primary.Enabled && !item.linked;
                row.Text = item.linked ? "已关联" : Active ? "关联" : "开始";
                row.AccessibleName = row.Text + " " + item.title + " " + item.detail;
                hints.SetToolTip(row, item.title + " · " + item.detail);
                row.Invalidate();
            }
            blank.Visible = items.Length == 0;
            blank.Text = data == null ? "正在读取日历…" : tab == 0 ? "今天还没有安排" :
                tab == 1 ? "没有待办" : "最近没有计时记录";
            prev.Visible = page.Visible = next.Visible = paged;
            prev.Enabled = offset > 0; next.Enabled = offset + pageSize < items.Length;
            page.Text = (1 + offset / pageSize) + " / " + pages;
            action.Visible = !Active;
            action.Enabled = !Active && primary.Enabled;
            action.Text = tab == 0 ? "＋ 新建计划" : tab == 1 ? "＋ 新建待办" : "查看今日记录";
            title.ForeColor = state == "running" ? accent : muted;
            Invalidate();
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            SystemCorners = WindowFrame.Apply(Handle, dark);
        }

        internal void SetTheme(bool night)
        {
            dark = night;
            if (IsHandleCreated) SystemCorners = WindowFrame.Apply(Handle, night);
            BackColor = night ? Color.FromArgb(24, 25, 28) : Color.White;
            ForeColor = night ? Color.FromArgb(247, 247, 249) : Color.FromArgb(25, 27, 32);
            muted = night ? Color.FromArgb(173, 178, 188) : Color.FromArgb(104, 109, 120);
            accent = night ? Color.FromArgb(104, 176, 255) : Color.FromArgb(6, 103, 213);
            group = night ? Color.FromArgb(36, 38, 44) : Color.FromArgb(242, 243, 247);
            line = night ? Color.FromArgb(55, 57, 64) : Color.FromArgb(222, 223, 228);
            // Match --segment-track and --segment-selected in src/index.css.
            segmentTrack = night ? line : group;
            segmentSelected = night ? Color.FromArgb(86, 87, 94) : BackColor;
            total.ForeColor = blank.ForeColor = page.ForeColor = muted;
            time.ForeColor = ForeColor;
            foreach (DrawerButton b in Controls.OfType<DrawerButton>())
            {
                b.BackColor = BackColor; b.ForeColor = accent; b.Muted = muted; b.Hover = group;
                b.Invalidate();
            }
            primary.BackColor = night ? Color.FromArgb(0, 105, 223) : Color.FromArgb(9, 116, 238);
            primary.ForeColor = Color.White;
            finish.BackColor = night ? Color.FromArgb(47, 34, 36) : Color.FromArgb(249, 234, 233);
            finish.ForeColor = night ? Color.FromArgb(255, 114, 104) : Color.FromArgb(198, 44, 36);
            prev.BackColor = next.BackColor = group;
            Render();
        }

        private int Px(int unit) { return (int)Math.Round(unit * scale); }
        private void LayoutButtons()
        {
            int size = Px(ActionSize), x = Track.Right - size, y = time.Top + (time.Height - size) / 2;
            primary.SetBounds(x, y, size, size);
            finish.SetBounds(x - size - Px(ActionGap), y, size, size);
        }
        private static void Style(Control c, string family, float size, FontStyle style)
        {
            var old = c.Font;
            // WinForms may keep the current Font for an equal assignment. Never
            // dispose a font still attached to a control when reopening the drawer.
            var next = new Font(family, size, style, GraphicsUnit.Pixel);
            c.Font = next;
            if (!ReferenceEquals(c.Font, next)) next.Dispose();
            if (!ReferenceEquals(c.Font, old) && !ReferenceEquals(old, c.Parent.Font)) old.Dispose();
        }

        internal static int RowCapacity(float available)
        {
            return Math.Max(2, Math.Min(MaxRows, (int)((available * 0.75f - ListTop - FooterHeight) / RowHeight)));
        }
        private int ListBottom { get { return ListTop + pageSize * RowHeight; } }

        private void LayoutList(bool footer)
        {
            var size = new Size(Px(DrawerWidth), Px(ListBottom + (footer ? FooterHeight : SurfaceInset)));
            if (ClientSize != size)
            {
                ClientSize = size;
                if (Visible && anchor.HasValue)
                    Location = Position(Screen.FromPoint(anchor.Value).WorkingArea, anchor.Value, Size, Px(10));
            }
            blank.SetBounds(Track.Left, Px(ListTop), Track.Width, Px(pageSize * RowHeight));
            int button = Px(ActionSize), y = ClientSize.Height - MarginPx - button;
            int right = Active ? (ClientSize.Width + Px(46)) / 2 + button : Track.Right;
            action.SetBounds(Track.Left, y, Px(126), button);
            prev.SetBounds(right - button*2 - Px(46), y, button, button);
            page.SetBounds(right - button - Px(46), y, Px(46), button);
            next.SetBounds(right - button, y, button, button);
        }

        internal void Arrange(float factor, int limit = MaxRows)
        {
            scale = factor;
            capacity = limit;
            SuspendLayout();
            Render();
            total.SetBounds(Px(19), MarginPx, Px(215), Px(30));
            calendar.SetBounds(Track.Right - Px(84), MarginPx, Px(84), Px(30));
            // Share rounded edges so the opaque stopwatch never paints over the title at fractional DPI.
            int clockTop = Px(72);
            title.SetBounds(Px(19), total.Bottom, Px(314), clockTop - total.Bottom);
            time.SetBounds(Px(15), clockTop, Px(226), Px(48));
            LayoutButtons();
            for (int i = 0; i < tabs.Length; i++)
                tabs[i].Bounds = SegmentBounds(i);
            for (int i = 0; i < rows.Length; i++)
                rows[i].SetBounds(Track.Left, Px(ListTop + i * RowHeight), Track.Width, Px(RowHeight));
            foreach (Control c in Controls)
            {
                if (c == title) Style(c, "Microsoft YaHei UI", 14 * scale, FontStyle.Bold);
                else if (c == time) Style(c, "Segoe UI Semibold", 34 * scale, FontStyle.Regular);
                else if (c == prev || c == next) Style(c, "Segoe UI", 21 * scale, FontStyle.Regular);
                else Style(c, "Microsoft YaHei UI", 13 * scale, FontStyle.Regular);
            }
            foreach (var row in rows) row.SetDetailFont(scale);
            ResumeLayout();
        }

#if FRAME_PREVIEW
        internal void DrawPreviewControls(Bitmap image)
        {
            // The hidden parent makes Control.Visible false for every child.
            foreach (Control child in Controls)
            {
                if (child == blank || (child == action && Active) || (child == finish && !Active)) continue;
                if (!paged && (child == prev || child == next || child == page)) continue;
                var row = child as DrawerButton;
                if (row != null && rows.Contains(row) && row.Item == null) continue;
                child.DrawToBitmap(image, child.Bounds);
            }
        }
#endif

        internal static Point Position(Rectangle area, Point p, Size size, int gap)
        {
            int x = Math.Max(area.Left, Math.Min(area.Right - size.Width, p.X - size.Width / 2));
            int y = p.Y - gap - size.Height;
            if (y < area.Top) y = p.Y + gap;
            return new Point(x, Math.Max(area.Top, Math.Min(area.Bottom - size.Height, y)));
        }

        internal void ShowAt(Point p, double fallback)
        {
            anchor = p;
            var area = Screen.FromPoint(p).WorkingArea;
            Location = new Point(area.Left + 1, area.Top + 1);
            // WinForms DeviceDpi can stay at 96 on .NET Framework. Query the
            // same per-monitor value as the main window after moving the HWND.
            uint actual = WindowFrame.GetDpiForWindow(Handle);
            float dpi = actual > 0 ? actual / 96f : (float)fallback;
            var factor = Math.Min(dpi, Math.Min(area.Width / (float)DrawerWidth,
                area.Height / (float)(ListTop + 2 * RowHeight + FooterHeight)));
            Arrange(factor, RowCapacity(area.Height / factor));
            Location = Position(area, p, Size, Px(10));
            Show();
            Activate();
        }

        private static GraphicsPath Shape(SizeF size, float radius)
        {
            var path = new GraphicsPath();
            float d = Math.Min(Math.Min(size.Width, size.Height), 2 * radius);
            path.AddArc(0, 0, d, d, 180, 90);
            path.AddArc(size.Width - d, 0, d, d, 270, 90);
            path.AddArc(size.Width - d, size.Height - d, d, d, 0, 90);
            path.AddArc(0, size.Height - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        private Rectangle Track
        {
            get { return new Rectangle(MarginPx, Px(124), ClientSize.Width - 2 * MarginPx, Px(36)); }
        }

        private Rectangle SegmentBounds(int i)
        {
            Rectangle r = Rectangle.Inflate(Track, -Px(ControlInset), -Px(ControlInset));
            return Rectangle.FromLTRB(r.Left + r.Width*i/3, r.Top, r.Left + r.Width*(i+1)/3, r.Bottom);
        }

        private void PaintTabs(Graphics g)
        {
            // Render the entire track and selection in parent coordinates.
            // All segments, including the last one, use the same inset.
            foreach (var r in new[] { Track, SegmentBounds(tab) })
            {
                var saved = g.Save();
                g.TranslateTransform(r.X, r.Y);
                using (var path = Shape(r.Size, r == Track ? Radius : InnerRadius))
                using (var paint = new SolidBrush(r == Track ? segmentTrack : segmentSelected))
                    g.FillPath(paint, path);
                g.Restore(saved);
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            var g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.PixelOffsetMode = PixelOffsetMode.Half;
            // Older Windows versions use square windows and need an explicit edge.
            if (!SystemCorners)
                using (var pen = new Pen(line)) g.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
            PaintTabs(g);
            if (!Active)
                using (var pen = new Pen(line)) g.DrawLine(pen, Track.Left, Px(ListBottom + 2), Track.Right, Px(ListBottom + 2));
        }

        private sealed class DrawerButton : Button
        {
            internal DrawerItem Item;
            internal Color Muted, Hover;
            internal bool Segment;
            internal int Arrow;
            private Font detailFont;
            internal void SetDetailFont(float s)
            {
                if (detailFont != null) detailFont.Dispose();
                detailFont = new Font("Microsoft YaHei UI", 11.5f * s, FontStyle.Regular, GraphicsUnit.Pixel);
            }
            protected override void Dispose(bool disposing)
            {
                if (disposing && detailFont != null) { detailFont.Dispose(); detailFont = null; }
                base.Dispose(disposing);
            }
            public DrawerButton() { FlatStyle = FlatStyle.Flat; FlatAppearance.BorderSize = 0; UseMnemonic = false; DoubleBuffered = true; }
            // Same 20-unit glyphs as TimerControls. Keep Text for keyboard and
            // accessibility clients, and draw the symbol at the actual monitor DPI.
            private void PaintTimer(Graphics g, TimerDrawer drawer, Color ink)
            {
                var saved = g.Save();
                g.TranslateTransform(Width / 2f, Height / 2f);
                g.ScaleTransform(drawer.scale, drawer.scale);
                using (var fill = new SolidBrush(ink))
                {
                    if (this == drawer.finish)
                    {
                        g.TranslateTransform(-7, -7);
                        using (var stop = Shape(new SizeF(14, 14), 3)) g.FillPath(fill, stop);
                    }
                    else if (drawer.state == "running")
                    {
                        using (var bar = Shape(new SizeF(4.5f, 14), 1.5f))
                        {
                            g.TranslateTransform(-6, -7);
                            g.FillPath(fill, bar);
                            g.TranslateTransform(7.5f, 0);
                            g.FillPath(fill, bar);
                        }
                    }
                    else if (!Enabled)
                    {
                        for (int i = -1; i <= 1; i++) g.FillEllipse(fill, 5*i - 1.5f, -1.5f, 3, 3);
                    }
                    else
                    {
                        var tri = new[] { new PointF(-4, -5.5f), new PointF(6, 0), new PointF(-4, 5.5f) };
                        using (var pen = new Pen(ink, 2.5f))
                        {
                            pen.LineJoin = LineJoin.Round;
                            g.FillPolygon(fill, tri);
                            g.DrawPolygon(pen, tri);
                        }
                    }
                }
                g.Restore(saved);
            }
            protected override void OnPaint(PaintEventArgs e)
            {
                var g = e.Graphics;
                g.SmoothingMode = SmoothingMode.AntiAlias;
                g.PixelOffsetMode = PixelOffsetMode.Half;
                var drawer = (TimerDrawer)Parent;
                bool timer = this == drawer.primary || this == drawer.finish;
                float radius = timer || Arrow != 0 ? Math.Min(Width, Height) / 2f : drawer.Radius;
                bool over = Enabled && ClientRectangle.Contains(PointToClient(Cursor.Position));
                g.Clear(Parent.BackColor);
                if (Segment)
                {
                    var saved = g.Save();
                    g.TranslateTransform(-Left, -Top);
                    drawer.PaintTabs(g);
                    g.Restore(saved);
                }
                else
                using (var path = Shape(ClientSize, radius))
                using (var paint = new SolidBrush(over && BackColor == Parent.BackColor ? Hover : BackColor))
                {
                    g.FillPath(paint, path);
                    if (over && MouseButtons != MouseButtons.None)
                        using (var tint = new SolidBrush(Color.FromArgb(25, Color.Black))) g.FillPath(tint, path);
                }
                if (Focused && ShowFocusCues)
                {
                    int inset = drawer.Px(2);
                    using (var ring = Shape(new Size(Width - 2*inset, Height - 2*inset),
                        (Segment ? drawer.InnerRadius : radius) - inset))
                    using (var pen = new Pen(drawer.accent, Math.Max(1, inset / 2f)))
                    {
                        g.TranslateTransform(inset, inset);
                        g.DrawPath(pen, ring);
                        g.ResetTransform();
                    }
                }
                const TextFormatFlags flags = TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine;
                var ink = Enabled ? ForeColor : Muted;
                if (timer)
                {
                    PaintTimer(g, drawer, ink);
                    return;
                }
                if (Arrow != 0)
                {
                    float x = Width / 2f, y = Height / 2f, r = Height * .15f;
                    using (var pen = new Pen(ink, Math.Max(1.5f, Height / 18f)))
                    {
                        pen.StartCap = pen.EndCap = LineCap.Round;
                        pen.LineJoin = LineJoin.Round;
                        g.DrawLines(pen, new[] { new PointF(x - Arrow*r/2, y-r),
                            new PointF(x + Arrow*r/2, y), new PointF(x - Arrow*r/2, y+r) });
                    }
                    return;
                }
                if (Item == null || detailFont == null)
                {
                    TextRenderer.DrawText(g, Text, Font, ClientRectangle, ink, flags | TextFormatFlags.HorizontalCenter);
                    return;
                }
                int unit = Height / 6;
                Color dot = Muted;
                int rgb;
                if (Item.color != null && Item.color.Length == 7 && Int32.TryParse(Item.color.Substring(1),
                    System.Globalization.NumberStyles.HexNumber, null, out rgb))
                    dot = Color.FromArgb(255, Color.FromArgb(rgb));
                using (var brush = new SolidBrush(dot)) g.FillEllipse(brush, unit, (Height-unit)/2, unit, unit);
                int left = 3 * unit, w = Width - 12 * unit;
                TextRenderer.DrawText(g, Item.title, Font, new Rectangle(left, unit/2, w, Height/2), Parent.ForeColor, flags);
                TextRenderer.DrawText(g, Item.detail, detailFont, new Rectangle(left, Height/2, w, Height/2 - unit/2), Muted, flags);
                TextRenderer.DrawText(g, Text, Font, new Rectangle(Width - unit * 9, 0, unit * 8, Height), ink, flags | TextFormatFlags.Right);
            }
        }
    }
}
