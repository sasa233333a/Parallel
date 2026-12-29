using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace DualLog
{
    internal sealed partial class CalendarWindow
    {
        internal int CheckResult { get; private set; }
        private bool offlinePass;
        private bool SimulateOffline { get { return offlinePass || Program.LocalOnly; } }

        internal void CheckWithoutShowing()
        {
            if (!checking) throw new InvalidOperationException();
            CheckResult = 3;
            var handle = Handle;
            BeginInvoke(new Action(async delegate
            {
                StartCalendar();
#if FRAME_PREVIEW
                await Task.Delay(300000);
#else
                await Task.Delay(155000);
#endif
                if (!done) Finish(3, "timeout");
            }));
        }

        private void Finish(int code, string result)
        {
            if (done) return;
            done = true;
            CheckResult = code;
            Console.WriteLine("Parallel check: " + result);
            BeginInvoke(new Action(delegate
            {
                if (browser != null) browser.Dispose();
                Application.ExitThread();
            }));
        }

        private int HitAt(int x, int y)
        {
            var p = PointToScreen(new System.Drawing.Point(x, y));
            var msg = Message.Create(Handle, NcHitTest, IntPtr.Zero, (IntPtr)((p.Y << 16) | (p.X & 0xffff)));
            WndProc(ref msg);
            return msg.Result.ToInt32();
        }

        private async Task CheckTray(CoreWebView2 core)
        {
            if (!checking || Visible || tray != null) throw new InvalidOperationException();
            if (!ShouldHide(CloseReason.UserClosing, false, true, true) ||
                ShouldHide(CloseReason.UserClosing, true, true, true) ||
                ShouldHide(CloseReason.WindowsShutDown, false, true, true) ||
                ShouldHide(CloseReason.UserClosing, false, false, true) ||
                ShouldHide(CloseReason.UserClosing, false, true, false))
                throw new InvalidOperationException("Close policy");
            int singles = 0, doubles = 0;
            using (var test = new TrayClicks())
            {
                test.Single = delegate { singles++; };
                test.Double = delegate { doubles++; };
                test.Press(Point.Empty, 1);
                test.Press(Point.Empty, 2);
                test.Press(Point.Empty, 1);
                test.Press(Point.Empty, 1);
                await Task.Delay(SystemInformation.DoubleClickTime + 180);
                if (singles != 0 || doubles != 2) throw new InvalidOperationException("Double click");
                test.Press(Point.Empty, 1);
                await Task.Delay(SystemInformation.DoubleClickTime + 180);
                if (singles != 1 || doubles != 2) throw new InvalidOperationException("Single click");
            }
            var screen = new Rectangle(-1920, 0, 1920, 1000);
            if (drawerData == null || drawerData.items.Length != 0 ||
                await core.ExecuteScriptAsync("window.parallelDesktop?.version") != "\"" + DesktopUpdates.Current + "\"")
                throw new InvalidOperationException("Desktop metadata or guest drawer missing");
            string drawerCommand = null;
            using (var popup = new TimerDrawer(command => drawerCommand = command))
            {
                if (popup.Handle == IntPtr.Zero || systemCorners != popup.SystemCorners ||
                    (!systemCorners && Environment.OSVersion.Version.Build >= 22000))
                    throw new InvalidOperationException("Window corner preferences disagree");
                // Compare the hosted calendar and the actual tray controls in the active theme.
                popup.SetTheme(dark);
                var selected = popup.Controls.Cast<Control>().First(c => c.Text == "今日计划");
                var track = popup.Controls.Cast<Control>().First(c => c.Text == "最近");
                var colors = await core.ExecuteScriptAsync(@"(() => {
                  const probe = document.createElement('span');
                  probe.hidden = true;
                  document.body.appendChild(probe);
                  const result = ['--segment-track', '--segment-selected'].map(token => {
                    probe.style.backgroundColor = 'var(' + token + ')';
                    return getComputedStyle(probe).backgroundColor;
                  });
                  probe.remove();
                  return result.join('|');
                })()");
                Func<Color, string> rgb = c => String.Format("rgb({0}, {1}, {2})", c.R, c.G, c.B);
                if (colors != "\"" + rgb(track.BackColor) + "|" + rgb(selected.BackColor) + "\"")
                    throw new InvalidOperationException("Calendar and tray segment colors disagree: " + colors);
                popup.SetData(DrawerData.Parse(@"{""activeId"":""running"",""total"":""2时17分"",""items"":[
                    {""kind"":""plan"",""id"":""sample1"",""color"":""#116cd7"",""title"":""阅读专业文献"",""detail"":""10:00 – 11:30 · 学习"",""linked"":true},
                    {""kind"":""plan"",""id"":""sample2"",""color"":""#0d846c"",""title"":""整理实验数据"",""detail"":""13:30 – 15:00 · 工作""},
                    {""kind"":""plan"",""id"":""sample3"",""color"":""#d8403c"",""title"":""公园慢跑"",""detail"":""17:30 – 18:15 · 运动""}]}"), true);
                foreach (var scale in new[] { 1.0f, 1.25f, 1.5f, 2.0f })
                {
                    popup.Arrange(scale);
                    if (popup.Region != null || Region != null)
                        throw new InvalidOperationException("Custom window clip overrides system corners");
                    popup.Display("timer|idle|00:00:00|计时");
                    var play = popup.Controls.Cast<Control>().First(c => c.AccessibleName == "开始计时");
                    var stop = popup.Controls.Cast<Control>().First(c => c.AccessibleName == "结束计时");
                    var initial = play.Bounds;
                    popup.Display("timer|paused|01:23:45|阅读专业文献");
                    if (play.Bounds != initial || play.AccessibleName != "继续")
                        throw new InvalidOperationException("Tray resume moved");
                    popup.Display("timer|running|01:23:45|阅读专业文献");
                    if (play.Bounds != initial || play.AccessibleName != "暂停" || play.Width != play.Height ||
                        play.Width != Math.Round(TimerDrawer.ActionSize * scale) || stop.Size != play.Size ||
                        play.Top != stop.Top || play.Left - stop.Right != Math.Round(TimerDrawer.ActionGap * scale))
                        throw new InvalidOperationException("Mismatched tray buttons");
                    var heading = popup.Controls.OfType<Label>().Single(c => c.Text == "阅读专业文献");
                    var stopwatch = popup.Controls.OfType<Label>().Single(c => c.Text == "01:23:45");
                    if (heading.Height < heading.PreferredHeight || heading.Bottom > stopwatch.Top)
                        throw new InvalidOperationException("Tray title clipped at scale " + scale);
                    if (stopwatch.PreferredSize.Width > stopwatch.Width)
                        throw new InvalidOperationException("Tray stopwatch clipped");
                    foreach (var point in new[] { new Point(-5, 1040), new Point(-1910, 5) })
                        if (!screen.Contains(new Rectangle(TimerDrawer.Position(screen, point, popup.Size, 10), popup.Size)))
                            throw new InvalidOperationException("Tray placement");
                    if (popup.Visible) throw new InvalidOperationException();
#if FRAME_PREVIEW
                    var folder = Environment.GetEnvironmentVariable("DUALLOG_PREVIEW");
                    if (scale == 1.5f && !String.IsNullOrEmpty(folder))
                    {
                        using (var image = new Bitmap(popup.Width, popup.Height))
                        {
                            popup.DrawToBitmap(image, popup.ClientRectangle);
                            popup.DrawPreviewControls(image);
                            image.Save(Path.Combine(folder, "drawer.png"), System.Drawing.Imaging.ImageFormat.Png);
                        }
                    }
#endif
                }
                popup.SetData(new DrawerData {
                    activeId = "session",
                    items = Enumerable.Range(1, 12).Select(i => new DrawerItem {
                        kind = "log", id = "log" + i, title = "记录" + i, detail = "30分"
                    }).ToArray()
                }, true);
                foreach (var height in new[] { 540, 640, 800 })
                {
                    int expected = height == 540 ? 3 : height == 640 ? 5 : 6;
                    popup.Arrange(1.25f, TimerDrawer.RowCapacity(height));
                    var list = popup.Controls.Cast<Control>().Where(c => c.Text == "关联").ToArray();
                    if (list.Length != expected || list.Last().Bottom > popup.Height ||
                        list.Any(c => c.Height != 60) || popup.Height > height * 1.25f)
                        throw new InvalidOperationException("Tray recent items");
                }
                popup.EndTimer(true);
                if (drawerCommand != "timer:save:session") throw new InvalidOperationException("Quick save");
                popup.Display("timer|paused|01:23:45|阅读专业文献");
                popup.EndTimer(false);
                if (drawerCommand != "timer:finish") throw new InvalidOperationException("Finish and edit");
            }
            // Exercise the actual native-to-WebView messages, in the disposable
            // guest profile only. There is no login and the main form stays hidden.
            foreach (var step in new [] {
                new [] { "timer:read", "idle" }, new [] { "timer:toggle:idle", "running" },
                new [] { "timer:toggle:running", "paused" }, new [] { "timer:toggle:paused", "running" },
                new [] { "timer:finish", "paused" }
            })
            {
                timerState = null;
                core.PostWebMessageAsString(step[0]);
                var expected = "timer|" + step[1] + "|";
                for (int i = 0; i < 45 && (timerState == null || !timerState.StartsWith(expected)); i++)
                    await Task.Delay(100);
                if (timerState == null || !timerState.StartsWith(expected))
                    throw new InvalidOperationException("Tray command " + step[0]);
                var clock = timerState.Split('|')[2];
                if (clock.Split(':').Length != 3)
                    throw new InvalidOperationException("Tray stopwatch format");
                if (step[0] == "timer:toggle:idle" || step[0] == "timer:toggle:running")
                {
                    await Task.Delay(1350);
                    var changed = timerState.Split('|')[2] != clock;
                    if (changed != (step[1] == "running"))
                        throw new InvalidOperationException("Tray stopwatch " + step[1]);
                    if (await core.ExecuteScriptAsync("document.querySelector('.counter').textContent") != "\"" + timerState.Split('|')[2] + "\"")
                        throw new InvalidOperationException("Tray stopwatch disagrees with the calendar stopwatch");
                }
            }
            if (await core.ExecuteScriptAsync("!!document.querySelector('dialog[open] .time-summary')") != "true")
                throw new InvalidOperationException("Timer save");
            Console.WriteLine("Tray: close, exit, clicks, 4 DPI sizes, start, pause, resume and save sheet OK");
        }

        private async Task CheckFrame(CoreWebView2 core)
        {
            if (Visible || !checking || !integrated || !core.Settings.IsNonClientRegionSupportEnabled)
                throw new InvalidOperationException("No integrated title bar");
            var size = Size;
            // Hidden WebView2 can defer a frame until the next minute tick.
            // Keep this isolated diagnostic renderer painting during resize checks.
            await core.ExecuteScriptAsync(@"window.__qaPaint=setInterval(()=>{
              const el=document.querySelector('.toolbar');
              if(el)el.style.outlineColor=el.style.outlineColor==='red'?'blue':'red';
              window.dispatchEvent(new Event('resize'));
            },250)");
            // Resize only this process's invisible window. At fractional monitor DPI
            // a CSS viewport may round by one pixel, so measure the actual edges.
#if FRAME_PREVIEW
            int[] widths = { 1268, 1440, 1140, 1024, 900, 899, 896, 756, 720, 660, 600, 540, 512, 392, 360 };
#else
            int[] widths = { 1268, 900, 720, 540, 360 };
#endif
            foreach (int width in widths)
            {
                int height = width == 540 || width == 1024 ? 420 : 740;
                Size = new System.Drawing.Size(Width - browser.Width + (int)Math.Round(width * DpiScale),
                                               Height - browser.Height + (int)Math.Round(height * DpiScale));
                // A second pass at the same size must not cycle the caption HWNDs
                // through the front of the docked control stack.
                bool reordered = false;
                LayoutEventHandler watch = (s, e) => { if (e.AffectedProperty == "ChildIndex") reordered = true; };
                Layout += watch;
                try { PositionCaption(); }
                finally { Layout -= watch; }
                if (reordered || keys.Any(key => Controls.GetChildIndex(key) >= keys.Length))
                    throw new InvalidOperationException("Caption z-order changed at " + width);
                var max = keys[1].Bounds;
                if (HitAt(1, 1) != TopEdge + 1 || HitAt(ClientSize.Width - 2, 1) != TopEdge + 2 ||
                    !browser.Region.IsVisible(browser.Width - 2, browser.Height - 2) ||
                    HitAt(max.Left + max.Width / 2, max.Top + max.Height / 2) != MaxButton ||
                    HitAt(Width / 2, 1) != TopEdge || browser.Region.IsVisible(max.Left + 5, 4) ||
                    keys[2].Right != ClientSize.Width || keys[0].Right != max.Left || max.Right != keys[2].Left)
                    throw new InvalidOperationException("Window hit test failed at " + width);
                // A hidden renderer coalesces resize events. Wait for the actual
                // WebView viewport rather than comparing two different frames.
                var ready = "Math.abs(innerWidth*devicePixelRatio-" + browser.Width + ")<2 && " +
                    "Math.abs(innerHeight*devicePixelRatio-" + browser.Height + ")<2";
                int tries = 0;
                while (await core.ExecuteScriptAsync(ready) != "true")
                {
                    // Request a frame when the hidden renderer has suspended painting.
                    if (++tries == 2)
                    {
                        using (var sink = new MemoryStream())
                            await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Jpeg, sink);
                    }
                    if (tries > 40)
                    {
                        Finish(6, "viewport timeout " + width + " " + ready + " " +
                            await core.ExecuteScriptAsync("[innerWidth,innerHeight,devicePixelRatio,document.querySelector('.app').className]"));
                        return;
                    }
                    await Task.Delay(90);
                }
                await core.ExecuteScriptAsync("document.documentElement.dataset.theme='" +
                    (width == 1440 || width == 756 || width == 392 ? "dark" : "light") + "';" +
                    "window.dispatchEvent(new Event('resize'))");
                await Task.Delay(180);
                var captionColor = keys[0].BackColor;
                if (keys.Any(key => key.BackColor != captionColor))
                    throw new InvalidOperationException("Caption key colors disagree");
                string result = await core.ExecuteScriptAsync(@"(() => {
                  const app = document.querySelector('.app'), title = app.querySelector('.toolbar');
                  const box = el => el.getBoundingClientRect();
                  const bad = [];
                  const controls = [...app.querySelectorAll('.toolbar button,.timer-panel button,.right .counter,.brand,.period-segment button,.period-switch .step')].filter(el => box(el).width);
                  for (const el of controls) {
                    if (el.disabled && el.getAttribute('aria-hidden') === 'true') continue;
                    const r = box(el);
                    if (r.top * devicePixelRatio < KEYHEIGHT - 1 && r.right * devicePixelRatio > KEYLEFT + 1) bad.push((el.className || el.textContent) + ':caption');
                    if (r.left < -1 || r.right > innerWidth + 1) bad.push(el.className + ':width');
                    if (el.closest('.toolbar,.right') && el.matches('button') && getComputedStyle(el).webkitAppRegion !== 'no-drag') bad.push(el.className + ':drag');
                    if (el.matches('button') && !el.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2))) bad.push(el.className + ':covered');
                  }
                  if (getComputedStyle(title).webkitAppRegion !== 'drag') bad.push('drag-missing');
                  const inspector = app.querySelector('.right');
                  if (getComputedStyle(inspector || document.body).backgroundColor !== 'KEYCOLOR')
                    bad.push('caption-color');
                  for (const panel of app.querySelectorAll('.sidebar,.right')) {
                    const r = box(panel), style = getComputedStyle(panel);
                    const head = box(panel.querySelector('.brand,.timer-title'));
                    const side = panel === inspector ? innerWidth - r.right : r.left;
                    if (Math.abs(side) > 1 || r.top !== 0 || Math.abs(innerHeight - r.bottom) > 1 ||
                        style.borderRadius !== '0px' || style.boxShadow !== 'none' ||
                        style.paddingInline !== '16px' || head.top !== (panel === inspector ? 40 : 16) ||
                        head.height !== 28 ||
                        style.backgroundColor !== 'KEYCOLOR') bad.push(panel.className + ':split');
                  }
                  const date = app.querySelector('.date-button');
                  if (!date || box(date).width < 64 || date.scrollWidth > date.clientWidth + 1) bad.push('date');
                  if (app.classList.contains('full') && box(app.querySelector('.stage')).width >= 806) {
                    const picker = box(title.querySelector('.period-segment')), bar = box(title);
                    if (Math.abs(picker.width - 210) > 1 ||
                        Math.abs(picker.left + picker.right - bar.left - bar.right) > 2 ||
                        box(date).right > picker.left || picker.right > box(title.querySelector('.date-controls')).left)
                      bad.push('wide-picker');
                  }
                  const timer = app.querySelector('.right .timer-panel');
                  if (timer) {
                    const rail = box(timer.parentElement), clock = box(timer), style = getComputedStyle(timer);
                    const button = timer.querySelector('.timer-play'), play = box(button);
                    const digits = timer.querySelector('.counter');
                    const centered = r => Math.abs((r.left + r.right - rail.left - rail.right) / 2) < 1;
                    // An older cached page still has the variable-height timer.
                    const pill = timer.querySelector('.timer-title .recording');
                    if (pill) {
                      const link = box(timer.querySelector('.timer-title')), readout = box(digits);
                      const discard = box(timer.querySelector('.timer-discard'));
                      if (Math.abs(readout.top - link.bottom - 14) > .1 ||
                          Math.abs(play.top - readout.bottom - 18) > .1 ||
                          Math.abs(discard.top - play.bottom - 8) > .1 || discard.height !== 22 ||
                          Math.abs(clock.bottom - discard.bottom - parseFloat(style.borderBottomWidth)) > .1)
                        bad.push('clock-spacing');
                    } else if (clock.height < rail.height * .26 - 1 || clock.height > rail.height * .32 + 1)
                      bad.push('clock-height');
                    const tasks = app.querySelector('.sidebar .tasks');
                    if (style.backgroundImage !== 'none' || style.boxShadow !== 'none' ||
                        !centered(clock) || Math.abs(clock.top - rail.top) > 1) bad.push('clock-surface');
                    if (style.borderBottomStyle !== 'solid' || (tasks && style.borderBottom !==
                        getComputedStyle(tasks).borderTop)) bad.push('clock-separator:' + style.borderBottom);
                    if (!centered(box(digits)) || digits.scrollWidth > digits.clientWidth + 1) bad.push('clock-readout');
                    const diameter = pill ? (innerHeight <= 720 && !timer.hasAttribute('data-skin') ? 48 : 52) : 56;
                    if (!centered(play) || play.width !== play.height || play.width !== diameter ||
                        getComputedStyle(button).borderRadius !== '50%') bad.push('clock-action');
                  }
                  return bad;
                })()".Replace("KEYLEFT", keys[0].Left.ToString()).Replace("KEYHEIGHT", max.Height.ToString())
                    .Replace("KEYCOLOR", String.Format("rgb({0}, {1}, {2})", captionColor.R, captionColor.G, captionColor.B)));
#if FRAME_PREVIEW
                // Compare rendered CSS values with the same logical dimensions
                // used for the native drawer, including the touch-sized picker.
                var corners = await core.ExecuteScriptAsync(@"(() => {
                    const segment = document.querySelector('.period-segment');
                    const root = getComputedStyle(document.documentElement);
                    const px = (el, pseudo) => parseFloat(getComputedStyle(el, pseudo).borderTopLeftRadius);
                    const shell = getComputedStyle(segment, '::after').content === 'none' ? null : '::after';
                    const inner = getComputedStyle(segment, '::before');
                    const play = document.querySelector('.timer-play');
                    const diameter = el => {
                      const style = getComputedStyle(el);
                      const box = el.getBoundingClientRect();
                      if (style.borderRadius !== '50%' || box.width !== box.height) return -1;
                      return box.width - 2 * parseFloat(style.borderLeftWidth);
                    };
                    return [play.closest('.right') ? null : diameter(play), diameter(document.querySelector('.tools .create')), px(segment, shell),
                        px(segment, '::before'), parseFloat(inner.left),
                        parseFloat(inner.top) - (shell ? parseFloat(getComputedStyle(segment, shell).top) : 0),
                        parseFloat(root.getPropertyValue('--surface-inset'))];
                })()");
                var radius = TimerDrawer.ControlRadius;
                var inset = TimerDrawer.ControlInset;
                // Inspector diameter is verified with the timer layout above.
                var action = HasInspector ? "null" : TimerDrawer.ActionSize.ToString();
                if (corners != "[" + action + "," + String.Join(",", new[] { TimerDrawer.ActionSize,
                    radius, radius - inset, inset, inset, TimerDrawer.SurfaceInset }) + "]")
                {
                    Console.WriteLine("Unexpected button geometry " + width + " " + corners);
                    throw new InvalidOperationException("Mismatched calendar and drawer corners at " + width + ": " + corners);
                }
                Console.WriteLine("Frame " + width + " " + result + " " + await core.ExecuteScriptAsync(
                    "[innerWidth,innerHeight,document.querySelector('.app').className]"));
                if (width == 1268 || width == 1440 || width == 720 || width == 540 || width == 360 || width == 900)
                {
                    await core.ExecuteScriptAsync("document.getAnimations().forEach(a=>{if(a.effect.getTiming().iterations!==Infinity)a.finish()})");
                    await Preview(core, "frame-" + width);
                }
#endif
                if (result != "[]")
                {
                    Finish(6, "frame " + width + " " + result);
                    return;
                }
                if (width == 1268)
                {
                    SetSizing(true);
                    try { await CheckDragRegions(core, "no-drag"); }
                    finally { SetSizing(false); }
                    await CheckDragRegions(core, "drag");
                }
            }
            Size = size;
            await core.ExecuteScriptAsync("clearInterval(window.__qaPaint)");
            await Task.Delay(250);
            Console.WriteLine("Frame: " + widths.Length + " sizes, title, controls and native hit zones checked");
        }

        private static async Task CheckDragRegions(CoreWebView2 core, string expected)
        {
            const string script = @"(() => {
              const region = (selector, pseudo) => getComputedStyle(document.querySelector(selector), pseudo).webkitAppRegion;
              return [region('.brand'), region('.sidebar', '::before'), region('.toolbar'),
                region('.right > .timer-panel'), region('.toolbar button')].join(',');
            })()";
            var target = "\"" + String.Join(",", new[] { expected, expected, expected, expected, "no-drag" }) + "\"";
            for (int i = 0; i < 25; i++)
            {
                if (await core.ExecuteScriptAsync(script) == target) return;
                await Task.Delay(40);
            }
            throw new InvalidOperationException("Window drag regions did not switch to " + expected);
        }

        private async Task CheckPage(CoreWebView2 core)
        {
            if (!checking || Visible || !Local(core.Source))
                throw new InvalidOperationException();
            Console.WriteLine("WebView2 " + engine.BrowserVersionString +
                              (Program.LocalOnly ? " / embedded" : " / self-hosted") +
                              (offlinePass ? " / reopen" : " / first run") + " / hidden");
            // All state is confined to the disposable diagnostics profile. No real accounts or writes.
            var script = @"(() => {
              window.__dualCheck = 'pending';
              async function run() {
                if (document.querySelectorAll('.period-segment button').length !== 4 ||
                    !document.querySelector('.timer-panel')) return 'controls';
                if (document.title !== 'Parallel' ||
                    (document.querySelector('.brand') && document.querySelector('.brand').textContent.trim() !== 'Parallel'))
                  return 'app-name';
                const db = (await indexedDB.databases()).some(x => x.name === 'dual-log-2');
                if (!db) return 'indexeddb';
                if (EMBEDDED) {
                  if (!window.parallelDesktop?.localOnly || location.origin !== 'https://parallel.invalid')
                    return 'embedded-origin';
                  if (performance.getEntriesByType('resource').some(r =>
                    r.name.startsWith('http') && new URL(r.name).origin !== location.origin)) return 'external';
                  if (OFFLINE) return localStorage.getItem('desktop-test') === 'saved' ? 'pass' : 'lost-data';
                  localStorage.setItem('desktop-test','saved');
                  return 'pass';
                }
                const resp = await fetch('/api/health', {cache:'no-store'}).catch(() => null);
                if (OFFLINE) {
                  if (resp && resp.ok) return 'network-still-up';
                  if (!navigator.serviceWorker.controller || localStorage.getItem('desktop-test') !== 'saved')
                    return 'offline-storage';
                  return 'pass';
                }
                if (!resp || !resp.ok || !(await resp.json()).ok) return 'health';
                if ((await fetch('/api/auth/me',{cache:'no-store'})).status !== 401) return 'auth';
                localStorage.setItem('desktop-test','saved');
                await navigator.serviceWorker.ready;
                if (!await caches.match('/')) return 'cache';
                return 'pass';
              }
              run().then(r => window.__dualCheck = r, () => window.__dualCheck = 'probe-error');
            })()".Replace("EMBEDDED", Program.LocalOnly ? "true" : "false")
                 .Replace("OFFLINE", offlinePass ? "true" : "false");
            await core.ExecuteScriptAsync(script);
            for (int i = 0; !done && i < 125; i++)
            {
                await Task.Delay(200);
                if (done) return;
                string result = await core.ExecuteScriptAsync("window.__dualCheck");
                if (result == "\"pending\"") continue;
                if (result != "\"pass\"") { Finish(4, "probe " + result); return; }
                if (offlinePass) { Finish(0, "OK; offline restart and storage"); return; }
                Console.WriteLine(Program.LocalOnly
                    ? "Embedded calendar, timer, isolated origin and IndexedDB OK"
                    : "Calendar, timer, IndexedDB, API, guest access and service worker OK");
                await CheckFrame(core);
                if (done) return;
                await CheckTray(core);
                if (done) return;
                offlinePass = true;
                int id = (int)core.BrowserProcessId;
                var proc = Process.GetProcessById(id);
                browser.Dispose();
                browser = null;
                using (proc)
                {
                    if (!await Task.Run(() => proc.WaitForExit(9000)))
                    {
                        Finish(5, "runtime shutdown timeout");
                        return;
                    }
                }
                if (!done) StartCalendar();
                return;
            }
            if (!done) Finish(5, "cache did not become ready");
        }
    }
}
