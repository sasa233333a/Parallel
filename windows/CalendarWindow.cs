using System;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Microsoft.Win32;

namespace DualLog
{
    internal sealed partial class CalendarWindow : Form
    {
        private readonly string root;
        private readonly bool checking;
        private readonly Panel cover = new Panel { Dock = DockStyle.Fill };
        private readonly Label message = new Label { TextAlign = ContentAlignment.MiddleCenter, AutoSize = false };
        private readonly Button action = new Button { FlatStyle = FlatStyle.Flat, Text = "重新连接" };
        private bool runtimeMissing, dark, done;
        private int revision;
        private WebView2 browser;
        private CoreWebView2Environment engine;
        private const string ThemeScript = @"(() => {
          if (window !== top || location.origin !== /*ORIGIN*/) return;
          Object.defineProperty(window, 'parallelDesktop', { value: Object.freeze({
            version: '/*VERSION*/', localOnly: /*LOCAL*/, serverSettings: true, serverEnv: /*ENV*/, installed: /*INSTALLED*/, restartUpdate: /*INSTALLED*/
          }) });
          const apply = () => chrome.webview.postMessage(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');
          const setup = () => {
            chrome.webview.addEventListener('message', ({data}) => {
              if (data === 'frame:sizing' || data === 'frame:ready')
                document.documentElement.toggleAttribute('data-win-sizing', data === 'frame:sizing');
            });
            new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
            const style = document.createElement('style');
            style.textContent = `/*FRAME*/`;
            (document.head || document.documentElement).appendChild(style);
            apply();
          };
          if (document.documentElement) setup();
          else addEventListener('DOMContentLoaded', setup, { once: true });
        })()";

        private bool systemCorners;

        internal CalendarWindow(string appRoot, bool check)
        {
            root = appRoot;
            checking = check;
            Text = Program.Title;
            Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            Font = new Font("Microsoft YaHei UI", 10);
            ShowInTaskbar = !check;
            StartPosition = check ? FormStartPosition.Manual : FormStartPosition.CenterScreen;
            if (check) Location = new Point(-20000, -20000);
            AutoScaleMode = AutoScaleMode.None;
            var room = Screen.PrimaryScreen.WorkingArea;
            float scale;
            using (var g = Graphics.FromHwnd(IntPtr.Zero)) scale = g.DpiX / 96f;
            MinimumSize = new Size((int)(360 * scale), (int)(360 * scale));
            Size = new Size(Math.Min((int)(1280 * scale), (int)(room.Width * .9)),
                            Math.Min((int)(850 * scale), (int)(room.Height * .9)));
            if (!checking) RestorePosition();
            Controls.Add(cover);
            cover.Controls.Add(message);
            cover.Controls.Add(action);
            cover.Controls.Add(localAction);
            localAction.FlatAppearance.BorderSize = 0;
            localAction.Click += delegate { SwitchHome(Program.BuiltIn, "", null); };
            cover.Layout += delegate
            {
                int w = cover.Width, h = cover.Height;
                int line = Math.Max(20, Font.Height);
                message.SetBounds(10, h / 2 - 3 * line, Math.Max(1, w - 20), 3 * line);
                action.SetBounds(w / 2 - 4 * line, h / 2 + line / 2, 8 * line, 2 * line);
                localAction.SetBounds(w / 2 - 4 * line, h / 2 + 3 * line, 8 * line, 2 * line);
            };
            action.FlatAppearance.BorderSize = 0;
            action.BackColor = Color.FromArgb(0, 105, 222);
            action.ForeColor = Color.White;
            action.Click += delegate
            {
                if (runtimeMissing) OpenReference(Program.RuntimeHelp);
                else StartCalendar();
            };
            dark = Object.Equals(Registry.GetValue(@"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                                          "AppsUseLightTheme", 1), 0);
            if (!checking && DesktopUpdates.Installed)
            {
                updates = new DesktopUpdates();
                updates.Changed += delegate
                {
                    try
                    {
                        if (!done && IsHandleCreated) BeginInvoke(new Action(SendUpdateState));
                    }
                    catch (InvalidOperationException) { }
                };
            }
            CreateCaption();
            ApplyTheme(dark);
            Status("正在加载日历…", false);
            Shown += delegate
            {
                if (!checking) { CreateTray(); StartCalendar(); }
                if (updates != null) updates.Start();
            };
            Activated += delegate { if (browser != null && !cover.Visible) browser.Focus(); };
        }

        protected override void SetVisibleCore(bool value)
        {
            // Diagnostic sessions have no top-level window, including on failures.
            base.SetVisibleCore(value && !checking);
        }

        internal void BringBack()
        {
            if (checking) return;
            clicks.Cancel();
            if (drawer != null) drawer.Hide();
            if (!Visible) Show();
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            Activate();
        }

        private void RestorePosition()
        {
            try
            {
                var file = Path.Combine(root, "Window.txt");
                if (!File.Exists(file)) return;
                var n = File.ReadAllText(file).Split(',').Select(Int32.Parse).ToArray();
                if (n.Length != 5 || n[2] < MinimumSize.Width || n[3] < MinimumSize.Height) return;
                var bounds = new Rectangle(n[0], n[1], n[2], n[3]);
                var area = Screen.FromRectangle(bounds).WorkingArea;
                if (!area.IntersectsWith(bounds)) return;
                bounds.Width = Math.Min(area.Width, bounds.Width);
                bounds.Height = Math.Min(area.Height, bounds.Height);
                bounds.X = Math.Max(area.Left, Math.Min(area.Right - bounds.Width, bounds.X));
                bounds.Y = Math.Max(area.Top, Math.Min(area.Bottom - bounds.Height, bounds.Y));
                StartPosition = FormStartPosition.Manual;
                Bounds = bounds;
                if (n[4] == 1) WindowState = FormWindowState.Maximized;
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            catch (FormatException) { }
            catch (OverflowException) { }
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            if (e.Cancel) return;
            if (!checking && ShouldHide(e.CloseReason, quitting, tray != null && tray.Visible, keepRunning))
            {
                e.Cancel = true;
                Hide();
                return;
            }
            done = true;
            normalExit = e.CloseReason == CloseReason.UserClosing;
            if (checking) return;
            var b = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            try
            {
                File.WriteAllText(Path.Combine(root, "Window.txt"), String.Join(",", new [] {
                    b.Left, b.Top, b.Width, b.Height, WindowState == FormWindowState.Maximized ? 1 : 0 }));
            }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            ApplyTheme(dark);
            AddUpdateCommands();
        }

        private void ApplyTheme(bool night)
        {
            dark = night;
            if (drawer != null) drawer.SetTheme(night);
            BackColor = cover.BackColor = night ? Color.FromArgb(24, 24, 26) : Color.White;
            if (browser != null && !browser.IsDisposed) browser.DefaultBackgroundColor = BackColor;
            localAction.ForeColor = night ? Color.FromArgb(104, 176, 255) : Color.FromArgb(6, 103, 213);
            message.ForeColor = night ? Color.WhiteSmoke : Color.FromArgb(35, 35, 38);
            PositionCaption();
            if (!IsHandleCreated) return;
            systemCorners = WindowFrame.Apply(Handle, night);
        }

        private void Status(string text, bool retry)
        {
            SetSizing(false);
            message.Text = text;
            action.Visible = retry;
            localAction.Visible = retry && !Program.LocalOnly && !runtimeMissing;
            action.Text = runtimeMissing ? "获取 WebView2" : "重新连接";
            calendarReady = false;
            cover.Visible = true;
            cover.BringToFront();
            cover.PerformLayout();
            PositionCaption();
            if (retry && !checking) action.Focus();
        }

        internal static bool Local(string url)
        {
            Uri uri;
            return Uri.TryCreate(url, UriKind.Absolute, out uri) && uri.UserInfo.Length == 0 &&
                   (uri.Scheme == "https" || uri.Scheme == "http") &&
                   String.Equals(uri.GetLeftPart(UriPartial.Authority) + "/", Program.Home,
                                 StringComparison.OrdinalIgnoreCase);
        }

        private void OpenReference(string url)
        {
            if (checking) return;
            if (url != Program.RuntimeHelp && url != "https://www.geonames.org/" &&
                url != "https://creativecommons.org/licenses/by/4.0/") return;
            try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
            catch (System.ComponentModel.Win32Exception) { }
        }

        // A slow first navigation may never deliver NavigationCompleted. Allow an explicit
        // retry while still accepting a late success on the original request.
        private async void OfferRetry(int page)
        {
            await Task.Delay(22000);
            if (!done && !IsDisposed && page == revision && cover.Visible && !action.Visible)
                Status("连接时间较长，请检查网络或重试。", true);
        }

        private async void StartCalendar()
        {
            if (done) return;
            try
            {
                int launch = ++revision;
                Status("正在加载日历…", false);
                if (browser != null)
                {
                    try { if (browser.CoreWebView2 != null) browser.CoreWebView2.Stop(); }
                    catch (InvalidOperationException) { }
                    catch (COMException) { }
                    browser.Dispose();
                    browser = null;
                }
                var options = new CoreWebView2EnvironmentOptions();
                // Embedded checks are disconnected from first launch. Hosted checks disconnect on restart.
                if (checking) options.AdditionalBrowserArguments =
                    "--disable-renderer-backgrounding --disable-background-timer-throttling" +
                    (SimulateOffline
                        ? " --proxy-server=http://127.0.0.1:1 --proxy-bypass-list=<-loopback>" : "");
                var environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(root, "Profile"), options);
                if (done || launch != revision) return;
                engine = environment;
                browser = new WebView2 {
                    Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor, AllowExternalDrop = false };
                Controls.Add(browser);
                cover.BringToFront();
                PositionCaption();
                var handle = browser.Handle;
                await browser.EnsureCoreWebView2Async(engine);
                if (done || launch != revision) return;
                var core = browser.CoreWebView2;
                if (Program.LocalOnly) EmbeddedSite.Attach(core, engine);
                var settings = core.Settings;
                try { settings.IsNonClientRegionSupportEnabled = true; }
                catch (NotImplementedException) { UseSystemCaption(); }
                browser.ZoomFactorChanged += (s, e) =>
                {
                    if (browser == null || !Object.ReferenceEquals(s, browser)) return;
                    zoom = browser.ZoomFactor;
                    PositionCaption();
                };
                zoom = browser.ZoomFactor;
                PositionCaption();
                settings.AreHostObjectsAllowed = false;
                settings.AreDevToolsEnabled = false;
                settings.IsStatusBarEnabled = false;
                settings.IsBuiltInErrorPageEnabled = false;
                settings.IsPasswordAutosaveEnabled = false;
                settings.IsGeneralAutofillEnabled = false;
                core.NavigationStarting += (s, e) =>
                {
                    if (!Local(e.Uri)) { e.Cancel = true; return; }
                    revision++;
                    if (!checking && cover.Visible) OfferRetry(revision);
                };
                core.FrameNavigationStarting += (s, e) => { if (!Local(e.Uri)) e.Cancel = true; };
                core.LaunchingExternalUriScheme += (s, e) => e.Cancel = true;
                core.NewWindowRequested += (s, e) =>
                {
                    e.Handled = true;
                    if (e.IsUserInitiated && Local(core.Source)) OpenReference(e.Uri);
                };
                core.PermissionRequested += (s, e) =>
                {
                    if (checking || !Local(e.Uri) || (e.PermissionKind != CoreWebView2PermissionKind.Geolocation &&
                        e.PermissionKind != CoreWebView2PermissionKind.ClipboardRead))
                        e.State = CoreWebView2PermissionState.Deny;
                };
                core.WebMessageReceived += (s, e) =>
                {
                    if (!Local(e.Source) || !Local(core.Source) || browser == null || browser.CoreWebView2 != core) return;
                    if (e.WebMessageAsJson == "\"dark\"") ApplyTheme(true);
                    else if (e.WebMessageAsJson == "\"light\"") ApplyTheme(false);
                    else if (e.WebMessageAsJson == "\"updates:check\"" && updates != null && !checking)
                        CheckFromAccount(core, revision);
                    else if (e.WebMessageAsJson == "\"updates:read\"") SendUpdateState();
                    else if (e.WebMessageAsJson == "\"updates:toggle\"" && updates != null && !checking)
                        UpdateCommand(AutoId);
                    else if (e.WebMessageAsJson.StartsWith("\"updates:restart:", StringComparison.Ordinal) &&
                             updates != null && !checking && !done)
                    {
                        // Never dispose the WebView from its message callback.
                        int page = revision;
                        string expected = e.TryGetWebMessageAsString().Substring("updates:restart:".Length);
                        BeginInvoke(new Action(delegate { RestartForUpdate(core, page, expected); }));
                    }
                    else if (e.WebMessageAsJson.StartsWith("\"server:", StringComparison.Ordinal))
                        ServerCommand(core, e.TryGetWebMessageAsString());
                    else if (e.WebMessageAsJson.StartsWith("\"timer", StringComparison.Ordinal))
                        TimerMessage(e.TryGetWebMessageAsString());
                };
                core.DownloadStarting += SaveExport;
                core.NavigationCompleted += Loaded;
                core.ProcessFailed += (s, e) =>
                {
                    if (browser == null || browser.CoreWebView2 != core) return;
                    if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited ||
                        e.ProcessFailedKind == CoreWebView2ProcessFailedKind.RenderProcessExited)
                        Fail("日历已停止响应，请重新连接。", "process");
                };
                string style = integrated ? System.Text.Encoding.UTF8.GetString(Program.Read("Frame.css")) : "";
                await core.AddScriptToExecuteOnDocumentCreatedAsync(ThemeScript
                    .Replace("/*ORIGIN*/", new System.Web.Script.Serialization.JavaScriptSerializer()
                        .Serialize(Program.Home.TrimEnd('/')))
                    .Replace("/*ENV*/", Program.ServerEnv ? "true" : "false")
                    .Replace("/*LOCAL*/", Program.LocalOnly ? "true" : "false")
                    .Replace("/*VERSION*/", DesktopUpdates.Current.ToString())
                    .Replace("/*INSTALLED*/", updates == null ? "false" : "true")
                    .Replace("/*FRAME*/", style));
                if (!done && launch == revision)
                    core.Navigate(Program.Home + (String.IsNullOrEmpty(pendingCode) ? "" : "#invite=" + pendingCode));
            }
            catch (WebView2RuntimeNotFoundException)
            {
                runtimeMissing = true;
                Fail("此电脑缺少 Microsoft Edge WebView2 运行时。\n安装后请重新打开 Parallel。", "missing-runtime");
            }
            catch (Exception ex) { Fail("日历启动失败，请重试。", "startup " + Detail(ex)); }
        }

        private static string Detail(Exception e)
        {
            return e.GetType().Name + " " + e.HResult.ToString("X8", CultureInfo.InvariantCulture) +
                   (e.InnerException == null ? "" : " / " + Detail(e.InnerException));
        }

        private string announced;
        private void SendUpdateState()
        {
            if (done || checking || updates == null || browser == null) return;
            try
            {
                string version = updates.Ready;
                if (tray != null && !Visible && version != null && version != announced)
                    tray.ShowBalloonTip(8000, "Parallel " + version + " 已下载",
                        "点击查看更新日志或重启并更新。", ToolTipIcon.Info);
                if (version != null) announced = version;
                var core = browser.CoreWebView2;
                if (core != null && Local(core.Source))
                    core.PostWebMessageAsString("updates:state:" + (updates.Enabled ? "on" : "off") + "|" + version);
            }
            catch (InvalidOperationException) { }
            catch (COMException) { }
        }

        private void RestartForUpdate(CoreWebView2 core, int page, string expected)
        {
            if (done || checking || quitting || page != revision || browser == null ||
                browser.CoreWebView2 != core || !Local(core.Source)) return;
            string problem = !Visible || !calendarReady ? "请先打开日历再更新。" : updates.PrepareRestart(expected);
            if (problem == null)
            {
                quitting = true;
                Close();
                if (done) return;
                quitting = false;
                updates.CancelRestart();
                problem = "日历未能退出，请重试。";
            }
            try
            {
                SendUpdateState();
                core.PostWebMessageAsString("updates:restart-error:" + problem);
            }
            catch (InvalidOperationException) { }
            catch (COMException) { }
        }

        private async void CheckFromAccount(CoreWebView2 core, int page)
        {
            // The page can only request the same fixed, signed feed as the native menu.
            // It cannot supply a URL, file name or installer arguments.
            try
            {
                var result = await updates.CheckNow();
                if (!done && !IsDisposed && revision == page && browser != null &&
                    core == browser.CoreWebView2 && Local(core.Source))
                    core.PostWebMessageAsString("updates:result:" + result);
            }
            catch (InvalidOperationException) { }
            catch (COMException) { }
        }

        private void SaveExport(object sender, CoreWebView2DownloadStartingEventArgs e)
        {
            if (checking || !e.DownloadOperation.Uri.StartsWith("blob:" + Program.Home, StringComparison.Ordinal) ||
                !e.ResultFilePath.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
            {
                e.Cancel = true;
                return;
            }
            var pending = e.GetDeferral();
            e.Handled = true;
            BeginInvoke(new Action(delegate
            {
                try
                {
                    using (var dialog = new SaveFileDialog {
                        Title = "导出日历", FileName = Path.GetFileName(e.ResultFilePath),
                        Filter = "JSON 文件 (*.json)|*.json", DefaultExt = "json", OverwritePrompt = true })
                    {
                        if (dialog.ShowDialog(this) == DialogResult.OK &&
                            dialog.FileName.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                            e.ResultFilePath = dialog.FileName;
                        else e.Cancel = true;
                    }
                }
                catch (Exception) { e.Cancel = true; }
                finally { pending.Complete(); }
            }));
        }

        private async void Loaded(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            int page = revision;
            try
            {
                if (done || browser == null || !Object.ReferenceEquals(sender, browser.CoreWebView2)) return;
                if (!e.IsSuccess && e.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                var core = browser.CoreWebView2;
                if (!e.IsSuccess || e.HttpStatusCode >= 400 || !Local(core.Source))
                {
                    Fail("无法连接日历。请检查网络后重试。", "navigation " + e.WebErrorStatus + " " + e.HttpStatusCode);
                    return;
                }
                // Only uncover a real app shell. A proxy error or a failed first JS download can return HTTP 200.
                for (int i = 0; i < 80 && !done && page == revision; i++)
                {
                    var state = await core.ExecuteScriptAsync("!!document.querySelector('#root .app header.toolbar')");
                    if (done || page != revision) return;
                    if (state == "true")
                    {
                        cover.Visible = false;
                        calendarReady = true;
                        pendingCode = null;
                        if (showAccount)
                        {
                            // Also works against a 1.0.0 self-hosted page.
                            showAccount = false;
                            await core.ExecuteScriptAsync("if(!document.querySelector('dialog[open]')) document.querySelector('.account-link,button[aria-label=\"账户与配对\"]')?.click()");
                            if (!SamePage(core, page)) return;
                        }
                        PositionCaption();
                        if (checking) await CheckPage(core);
                        else if (Form.ActiveForm == this) browser.Focus();
                        return;
                    }
                    await Task.Delay(200);
                }
                if (page == revision) Fail("日历未能完整加载，请检查网络后重试。", "missing-app");
            }
            catch (Exception ex)
            {
                if (page == revision) Fail("日历未能完整加载，请重试。", "load " + Detail(ex));
            }
        }

        private void Fail(string text, string reason)
        {
            if (done || IsDisposed) return;
            revision++;
            if (checking) Finish(2, reason);
            else Status(text, true);
        }
    }
}
