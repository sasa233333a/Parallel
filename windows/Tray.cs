using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Windows.Forms;

namespace DualLog
{
    internal sealed partial class CalendarWindow
    {
        private NotifyIcon tray;
        private TimerDrawer drawer;
        private bool quitting, keepRunning = true;
        private string timerState;
        private DrawerData drawerData;
        private readonly TrayClicks clicks = new TrayClicks();

        internal static bool ShouldHide(CloseReason reason, bool exit, bool icon, bool enabled)
        {
            return reason == CloseReason.UserClosing && !exit && icon && enabled;
        }

        private void CreateTray()
        {
            if (checking || tray != null) return;
            var menu = new ContextMenuStrip();
            var preference = Path.Combine(root, "ExitOnClose");
            keepRunning = !File.Exists(preference);
            menu.Items.Add("打开日历", null, delegate { BringBack(); });
            menu.Items.Add("计时", null, delegate { OpenTimer(Cursor.Position); });
            menu.Items.Add(new ToolStripSeparator());
            var stay = new ToolStripMenuItem("关闭窗口后在后台运行") { Checked = keepRunning };
            stay.Click += delegate
            {
                try
                {
                    if (keepRunning) File.WriteAllText(preference, "1");
                    else File.Delete(preference);
                    stay.Checked = keepRunning = !keepRunning;
                }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
            };
            menu.Items.Add(stay);
            localMenu = menu.Items.Add("切回本机日历…", null, delegate { ReturnFromTray(); });
            localMenu.Visible = !Program.LocalOnly;
            if (updates != null)
                menu.Items.Add("检查更新…", null, delegate { UpdateCommand(CheckId); });
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("退出 Parallel", null, delegate { quitting = true; Close(); });
            tray = new NotifyIcon { Icon = Icon, Text = Program.Title, ContextMenuStrip = menu };
            tray.BalloonTipClicked += delegate
            {
                if (done || quitting || updates == null) return;
                clicks.Cancel();
                BringBack();
                string version = updates.Ready;
                if (version == null) return;
                try
                {
                    var core = browser == null ? null : browser.CoreWebView2;
                    if (calendarReady && core != null && Local(core.Source))
                        core.PostWebMessageAsString("updates:notes:" + version);
                }
                catch (InvalidOperationException) { }
                catch (System.Runtime.InteropServices.COMException) { }
            };
            clicks.Single = OpenTimer;
            clicks.Double = BringBack;
            // Use a single event stream. The shell may also emit a click on
            // button release after the double-click notification.
            tray.MouseDown += delegate(object o, MouseEventArgs e)
            {
                if (e.Button == MouseButtons.Left) clicks.Press(Cursor.Position, e.Clicks);
                else clicks.Cancel();
            };
            menu.Opening += delegate { clicks.Cancel(); if (drawer != null) drawer.Hide(); };
            FormClosed += delegate
            {
                clicks.Dispose();
                tray.Visible = false;
                tray.Dispose();
                menu.Dispose();
                if (drawer != null) drawer.Dispose();
            };
            tray.Visible = true;
        }

        private void OpenTimer(Point anchor)
        {
            if (done || checking) return;
            if (drawer == null || drawer.IsDisposed)
            {
                drawer = new TimerDrawer(SendTimer);
                drawer.SetTheme(dark);
            }
            drawer.Display(timerState);
            drawer.SetData(drawerData, true);
            drawer.ShowAt(anchor, DpiScale);
            SendTimer("timer:read");
        }

        private void SendTimer(string request)
        {
            if (done || checking) return;
            if (request == "calendar") { BringBack(); return; }
            try
            {
                var core = browser == null ? null : browser.CoreWebView2;
                if (calendarReady && core != null && Local(core.Source))
                {
                    core.PostWebMessageAsString(request);
                    if (request == "timer:finish" || request == "timer:today" ||
                        request.StartsWith("timer:new:", StringComparison.Ordinal)) BringBack();
                    return;
                }
            }
            catch (InvalidOperationException) { }
            catch (System.Runtime.InteropServices.COMException) { }
            if (drawer != null) drawer.Display(null);
        }

        private void TimerMessage(string message)
        {
            if (message.StartsWith("timer:drawer:", StringComparison.Ordinal))
            {
                drawerData = DrawerData.Parse(message.Substring("timer:drawer:".Length));
                if (drawer != null && drawer.Visible) drawer.SetData(drawerData, false);
                return;
            }
            if (message.StartsWith("timer:notice:", StringComparison.Ordinal))
            {
                if (drawer != null && drawer.Visible) drawer.Notice(message.Substring("timer:notice:".Length));
                return;
            }
            if (message == "timer:editing")
            {
                if (drawer != null) drawer.Notice("请先完成日历中的编辑");
                return;
            }
            if (!message.StartsWith("timer|", StringComparison.Ordinal) || message.Length > 512) return;
            timerState = message;
            if (drawer != null && drawer.Visible) drawer.Display(timerState);
        }
    }

    // Windows delivers the first click before it knows whether a second one follows.
    internal sealed class TrayClicks : IDisposable
    {
        private readonly Timer delay = new Timer { Interval = SystemInformation.DoubleClickTime + 30 };
        private Point position;
        internal Action<Point> Single;
        internal Action Double;
        internal TrayClicks() { delay.Tick += delegate { if (delay.Enabled) { Cancel(); Single(position); } }; }
        internal void Press(Point p, int count)
        {
            bool pair = count >= 2 || delay.Enabled;
            Cancel();
            if (pair) { Double(); return; }
            position = p;
            delay.Interval = SystemInformation.DoubleClickTime + 30;
            delay.Start();
        }
        internal void Cancel() { delay.Stop(); }
        public void Dispose() { delay.Dispose(); }
    }
}
