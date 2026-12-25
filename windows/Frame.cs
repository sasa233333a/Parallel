using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace DualLog
{
    internal sealed partial class CalendarWindow
    {
        // Retain WS_CAPTION, WS_THICKFRAME and the system menu. Only remove the
        // title's allocation, leaving the OS in charge of the other three edges.
        private const int NcCalcSize = 0x83, NcHitTest = 0x84, NcMouseMove = 0xa0;
        private const int NcLeftDown = 0xa1, NcLeftDouble = 0xa3, NcMouseLeave = 0x2a2;
        private const int Caption = 2, MaxButton = 9, TopEdge = 12;
        private const int FrameChanged = 0x20, NoMoveSizeOrderActivate = 0x17;
        private CaptionKey[] keys;
        private bool integrated = true;
        private bool overMax, pressedMax, calendarReady;
        private double zoom = 1;

        [StructLayout(LayoutKind.Sequential)]
        private struct TrackInfo
        {
            internal int Size, Flags;
            internal IntPtr Window;
            internal int Time;
        }

        [DllImport("user32.dll")]
        private static extern bool IsZoomed(IntPtr hWnd);
        [DllImport("user32.dll")]
        private static extern bool TrackMouseEvent(ref TrackInfo track);
        [DllImport("user32.dll")]
        private static extern bool SetWindowPos(IntPtr window, IntPtr after, int x, int y, int w, int h, int flags);

        private void CreateCaption()
        {
            keys = new[] { new CaptionKey(0, "最小化"), new CaptionKey(1, "最大化"), new CaptionKey(2, "关闭") };
            keys[0].Click += delegate { WindowState = FormWindowState.Minimized; };
            keys[1].Click += delegate { ToggleMaximized(); };
            keys[2].Click += delegate { Close(); };
            foreach (var key in keys) Controls.Add(key);
            // Keep an offline or loading window movable before WebView2 is ready.
            cover.MouseDown += delegate(object sender, MouseEventArgs e)
            {
                if (e.Button != MouseButtons.Left || e.Y >= keys[0].Bottom || !integrated) return;
                if (e.Clicks == 2) { ToggleMaximized(); return; }
                cover.Capture = false;
                DefWndCaptionDrag();
            };
            PositionCaption();
        }

        private void DefWndCaptionDrag()
        {
            Point p = Cursor.Position;
            var msg = Message.Create(Handle, NcLeftDown, (IntPtr)Caption, (IntPtr)((p.Y << 16) | (p.X & 0xffff)));
            DefWndProc(ref msg);
        }

        private void ToggleMaximized()
        {
            WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
        }

        private void UseSystemCaption()
        {
            integrated = false;
            PositionCaption();
            SetWindowPos(Handle, IntPtr.Zero, 0, 0, 0, 0, FrameChanged | NoMoveSizeOrderActivate);
        }

        private double DpiScale { get { return IsHandleCreated ? WindowFrame.GetDpiForWindow(Handle) / 96.0 : 1; } }

        private void PositionCaption()
        {
            if (keys == null || IsDisposed || Disposing || WindowState == FormWindowState.Minimized) return;
            bool maximized = WindowState == FormWindowState.Maximized;
            double dpi = DpiScale;
            int edge = !integrated || maximized ? 0 : (int)Math.Round(4 * dpi);
            if (Padding.Top != edge) Padding = new Padding(0, edge, 0, 0);
            // The web layout always reserves 3 x 44 CSS pixels. Zooming in must
            // never let the native buttons grow past the available client area.
            double scale = dpi * Math.Min(1, zoom);
            int w = (int)Math.Round(44 * scale);
            int h = (int)Math.Round(48 * scale);
            for (int i = 0; i < keys.Length; i++)
            {
                var key = keys[i];
                key.Visible = integrated;
                key.SetBounds(ClientSize.Width - (3 - i) * w, edge, w, h);
                key.RenderState(dark, maximized, scale);
                key.BringToFront();
            }
            ClipCaption(cover);
            ClipCaption(browser);
            Invalidate(new Rectangle(0, 0, ClientSize.Width, edge + 1));
        }

        private void ClipCaption(Control child)
        {
            // HTTRANSPARENT on the maximize key must fall through to the Form,
            // not to WebView2's HWND or the offline cover underneath it.
            if (child == null || child.IsDisposed) return;
            if (!integrated) { child.Region = null; return; }
            var region = new Region(child.ClientRectangle);
            region.Exclude(new Rectangle(keys[0].Left - child.Left, keys[0].Top - child.Top,
                                         ClientSize.Width - keys[0].Left, keys[0].Height));
            child.Region = region;
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            PositionCaption();
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            if (!integrated || !calendarReady || Padding.Top == 0) return;
            // Continue the navigation rail through the top resize strip.
            double pixel = DpiScale * zoom;
            double w = ClientSize.Width / pixel, h = (ClientSize.Height - Padding.Top) / pixel;
            double rail = w >= 1140 ? Math.Max(238, Math.Min(272, w * .18)) :
                (w >= 540 && h <= 500 ? 64 : (w >= 660 && w < 900 ? 78 : 0));
            if (rail <= 0) return;
            using (var brush = new SolidBrush(dark ? Color.FromArgb(17, 18, 21) : Color.FromArgb(247, 248, 250)))
                e.Graphics.FillRectangle(brush, 0, 0, (int)Math.Round(rail * pixel), Padding.Top);
        }

        private void UpdateMaxHover(bool over)
        {
            if (over == overMax || keys == null) return;
            overMax = over;
            if (over)
            {
                var info = new TrackInfo { Size = Marshal.SizeOf(typeof(TrackInfo)), Window = Handle, Flags = 0x12 };
                TrackMouseEvent(ref info); // TME_NONCLIENT | TME_LEAVE
            }
            keys[1].Highlight(over, pressedMax);
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            if (pressedMax) UpdateMaxHover(keys[1].Bounds.Contains(e.Location));
            base.OnMouseMove(e);
        }

        protected override void OnMouseUp(MouseEventArgs e)
        {
            if (pressedMax && e.Button == MouseButtons.Left)
            {
                bool inside = keys[1].Bounds.Contains(e.Location);
                Capture = false;
                if (inside) ToggleMaximized();
            }
            base.OnMouseUp(e);
        }

        protected override void OnMouseCaptureChanged(EventArgs e)
        {
            if (pressedMax && !Capture)
            {
                pressedMax = overMax = false;
                keys[1].Highlight(false, false);
            }
            base.OnMouseCaptureChanged(e);
        }

        protected override void WndProc(ref Message m)
        {
            if (m.Msg == 0x112 && updates != null) // WM_SYSCOMMAND
            {
                int command = (int)(m.WParam.ToInt64() & 0xfff0);
                if (command == CheckId || command == AutoId)
                {
                    BeginInvoke(new Action(delegate { UpdateCommand(command); }));
                    m.Result = IntPtr.Zero;
                    return;
                }
            }
            if (integrated && m.Msg == NcCalcSize && m.LParam != IntPtr.Zero)
            {
                // Both forms of WM_NCCALCSIZE start with a RECT. A maximized
                // window extends beyond the monitor by the native frame width.
                int left = Marshal.ReadInt32(m.LParam), top = Marshal.ReadInt32(m.LParam, 4);
                base.WndProc(ref m);
                int inset = IsZoomed(m.HWnd) ? Math.Max(0, Marshal.ReadInt32(m.LParam) - left) : 0;
                Marshal.WriteInt32(m.LParam, 4, top + inset);
                m.Result = IntPtr.Zero;
                return;
            }
            if (integrated && keys != null)
            {
                if (m.Msg == NcHitTest)
                {
                    int packed = unchecked((int)m.LParam.ToInt64());
                    var p = PointToClient(new Point((short)packed, (short)(packed >> 16)));
                    if (ClientRectangle.Contains(p))
                    {
                        if (p.Y < Padding.Top)
                            m.Result = (IntPtr)(p.X < Padding.Top * 2 ? TopEdge + 1 :
                                (p.X >= ClientSize.Width - Padding.Top * 2 ? TopEdge + 2 : TopEdge));
                        else m.Result = (IntPtr)(keys[1].Bounds.Contains(p) ? MaxButton : 1);
                        return;
                    }
                }
                if (m.Msg == NcMouseMove || m.Msg == NcMouseLeave)
                {
                    UpdateMaxHover(m.Msg == NcMouseMove && m.WParam == (IntPtr)MaxButton);
                }
                if ((m.Msg == NcLeftDown || m.Msg == NcLeftDouble) && m.WParam == (IntPtr)MaxButton)
                {
                    Capture = true;
                    pressedMax = true;
                    keys[1].Highlight(true, true);
                    m.Result = IntPtr.Zero;
                    return;
                }
            }
            base.WndProc(ref m);
            if (m.Msg == 0x2e0) PositionCaption(); // WM_DPICHANGED
        }

        // Real sibling controls remain available above WebView2, including when
        // the web app has an open modal, is starting up or has lost its renderer.
        private sealed class CaptionKey : Button
        {
            private readonly int index;
            private bool night, restore, hot, down;
            private double scale = 1;

            public CaptionKey(int kind, string name)
            {
                index = kind;
                AccessibleName = name;
                TabStop = false;
                SetStyle(ControlStyles.UserPaint | ControlStyles.OptimizedDoubleBuffer |
                         ControlStyles.AllPaintingInWmPaint, true);
                SetStyle(ControlStyles.Selectable, false);
                FlatStyle = FlatStyle.Flat;
            }

            public void RenderState(bool dark, bool maximized, double dpi)
            {
                if (night == dark && restore == maximized && scale == dpi) return;
                night = dark;
                restore = maximized;
                scale = dpi;
                if (index == 1) AccessibleName = restore ? "还原" : "最大化";
                Invalidate();
            }

            public void Highlight(bool hovered, bool pressed)
            {
                hot = hovered;
                down = pressed;
                Invalidate();
            }

            protected override void WndProc(ref Message m)
            {
                // Pass through to the top-level HWND so Windows 11 sees
                // HTMAXBUTTON, rather than a client-area web or child button.
                if (m.Msg == NcHitTest && index == 1) { m.Result = (IntPtr)(-1); return; }
                base.WndProc(ref m);
            }

            protected override void OnMouseEnter(EventArgs e) { Highlight(true, down); base.OnMouseEnter(e); }
            protected override void OnMouseLeave(EventArgs e) { Highlight(false, down); base.OnMouseLeave(e); }
            protected override void OnMouseDown(MouseEventArgs e) { Highlight(true, true); base.OnMouseDown(e); }
            protected override void OnMouseCaptureChanged(EventArgs e)
            {
                if (!Capture) Highlight(hot, false);
                base.OnMouseCaptureChanged(e);
            }

            protected override void OnPaint(PaintEventArgs e)
            {
                var g = e.Graphics;
                Color bg = night ? Color.FromArgb(24, 25, 28) : Color.White;
                Color fg = night ? Color.FromArgb(220, 222, 227) : Color.FromArgb(56, 59, 66);
                if (hot && index == 2)
                {
                    bg = down ? Color.FromArgb(189, 21, 32) : Color.FromArgb(196, 43, 28);
                    fg = Color.White;
                }
                else if (hot) bg = night ? (down ? Color.FromArgb(67, 68, 71) : Color.FromArgb(51, 52, 56))
                                        : (down ? Color.FromArgb(216, 217, 220) : Color.FromArgb(235, 236, 239));
                g.Clear(bg);
                int size = (int)Math.Round(10 * scale);
                int x = (Width - size) / 2, y = (Height - size) / 2;
                using (var pen = new Pen(fg, Math.Max(1, (float)Math.Round(scale))))
                {
                    if (index == 0) g.DrawLine(pen, x, y + size / 2, x + size, y + size / 2);
                    else if (index == 2)
                    {
                        g.SmoothingMode = SmoothingMode.AntiAlias;
                        pen.Width = (float)scale;
                        g.DrawLine(pen, x, y, x + size, y + size);
                        g.DrawLine(pen, x + size, y, x, y + size);
                    }
                    else if (restore)
                    {
                        int d = (int)Math.Round(2.5 * scale);
                        g.DrawRectangle(pen, x, y + d, size - d, size - d);
                        g.DrawLines(pen, new[] { new Point(x + d, y + d), new Point(x + d, y),
                            new Point(x + size, y), new Point(x + size, y + size - d),
                            new Point(x + size - d, y + size - d) });
                    }
                    else g.DrawRectangle(pen, x, y, size, size);
                }
            }
        }
    }
}
