using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

namespace DualLog
{
    internal sealed class DesktopUpdates
    {
        private const string Settings = @"HKEY_CURRENT_USER\Software\ParallelOpen\Desktop";
        internal static readonly Version Current = new Version(Assembly.GetExecutingAssembly().GetName().Version.ToString(3));
        private readonly UpdateStore store;
        private System.Threading.Timer clock;
        private volatile bool enabled, closing, manualInstall;
        private volatile string ready;
        private FileStream restartSetup;
        internal event Action Changed;
        internal string Ready { get { return enabled || manualInstall ? ready : null; } }
        private int busy;

        internal static bool Installed
        {
            get
            {
                string path = Registry.GetValue(Settings, "Executable", null) as string;
                return !String.IsNullOrEmpty(path) && String.Equals(Application.ExecutablePath, path,
                    StringComparison.OrdinalIgnoreCase);
            }
        }

        internal DesktopUpdates()
        {
            store = new UpdateStore(Path.Combine(Application.StartupPath, "Updates"), Current, UpdateStore.Download);
            enabled = !Object.Equals(Registry.GetValue(Settings, "Automatic", 0), 0);
        }

        internal bool Enabled { get { return enabled; } }

        internal void Start()
        {
            bool startup = true;
            clock = new System.Threading.Timer(delegate
            {
                if (!enabled || closing) return;
                try
                {
                    long last = (long)Registry.GetValue(Settings, "LastCheck", 0L);
                    long delta = DateTime.UtcNow.Ticks - last;
                    if (startup || delta < 0 || delta >= TimeSpan.FromHours(6).Ticks)
                    {
                        startup = false;
                        Check(false);
                    }
                }
                catch (Exception) { /* An offline or restricted PC must still open its calendar. */ }
            }, null, TimeSpan.FromSeconds(8), TimeSpan.FromHours(1));
        }

        internal void Toggle()
        {
            bool next = !enabled;
            Registry.SetValue(Settings, "Automatic", next ? 1 : 0, RegistryValueKind.DWord);
            manualInstall = false;
            enabled = next;
            Notify();
            if (next) ThreadPool.QueueUserWorkItem(delegate { Check(false); });
        }

        private void Notify()
        {
            var handler = Changed;
            if (!closing && handler != null) handler();
        }

        private string Check(bool manual)
        {
            if (Interlocked.CompareExchange(ref busy, 1, 0) != 0) return "正在检查更新，请稍后再试。";
            try
            {
                if (closing || (!enabled && !manual)) return "";
                Version next = store.Check();
                ready = next == null ? null : next.ToString();
                if (manual && next != null) manualInstall = true;
                Notify();
                if (!closing) Registry.SetValue(Settings, "LastCheck", DateTime.UtcNow.Ticks, RegistryValueKind.QWord);
                if (next == null) return "已是最新版本。";
                return "Parallel " + next + " 已下载。可在账户中选择「重启并更新」。";
            }
            catch (System.Net.WebException) { return "无法连接 GitHub。请检查网络后重试。"; }
            catch (System.Security.Cryptography.CryptographicException) { return "更新签名或文件校验失败，已停止安装。"; }
            catch (Exception) { return "未能完成更新检查。请稍后重试。"; }
            finally { Interlocked.Exchange(ref busy, 0); }
        }

        internal async Task<string> CheckNow()
        {
            return await Task.Run(() => Check(true));
        }

        internal string PrepareRestart(string expected)
        {
            if (closing || String.IsNullOrEmpty(expected) || expected != Ready)
                return "更新版本已变化，请重新检查。";
            if (Interlocked.CompareExchange(ref busy, 1, 0) != 0)
                return "正在检查更新，请稍后再试。";
            try
            {
                if (Installed && expected == Ready) restartSetup = store.OpenVerified(expected);
                if (restartSetup != null)
                {
                    closing = true;
                    return null;
                }
            }
            catch (Exception) { /* Leave the calendar open if the staged file is unusable. */ }
            finally
            {
                if (restartSetup == null) Interlocked.Exchange(ref busy, 0);
            }
            ready = null;
            Notify();
            return "安装包已失效，请重新检查更新。";
        }

        internal void CancelRestart()
        {
            if (restartSetup == null) return;
            restartSetup.Dispose();
            restartSetup = null;
            closing = false;
            Interlocked.Exchange(ref busy, 0);
        }

        internal void OnExit()
        {
            closing = true;
            if (clock != null) clock.Dispose();
            if (restartSetup != null)
            {
                // The single-instance mutex has already been released by Program.
                using (restartSetup)
                {
                    if (Installed) LaunchSetup(restartSetup.Name, true);
                }
                return;
            }
            if ((!enabled && !manualInstall) || Interlocked.CompareExchange(ref busy, 1, 0) != 0) return;
            try
            {
                if (!Installed) return;
                store.Apply(path => LaunchSetup(path, false));
            }
            catch (Exception) { /* No changes in place. Retry on the next normal launch. */ }
        }

        private static void LaunchSetup(string path, bool reopen)
        {
            string args = "/CURRENTUSER /VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOCLOSEAPPLICATIONS " +
                "/NORESTARTAPPLICATIONS /SP- /PARENT=" + Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture);
            if (reopen) args += " /REOPEN=1";
            using (Process.Start(new ProcessStartInfo(path, args) {
                UseShellExecute = false, CreateNoWindow = true, WindowStyle = ProcessWindowStyle.Hidden,
                WorkingDirectory = Path.GetDirectoryName(path)
            })) { }
        }
    }

    internal sealed partial class CalendarWindow
    {
        private const int CheckId = 0x1c00, AutoId = 0x1c10;
        private DesktopUpdates updates;
        private bool normalExit = true;

        [DllImport("user32.dll")]
        private static extern IntPtr GetSystemMenu(IntPtr handle, bool reset);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool InsertMenu(IntPtr menu, int position, uint flags, int command, string text);
        [DllImport("user32.dll")]
        private static extern int CheckMenuItem(IntPtr menu, int command, uint flags);

        // Native menu and account settings share the same update service.
        private void AddUpdateCommands()
        {
            if (updates == null) return;
            var menu = GetSystemMenu(Handle, false);
            const int close = 0xf060;
            InsertMenu(menu, close, 0, CheckId, "检查更新…   " + DesktopUpdates.Current);
            InsertMenu(menu, close, 0, AutoId, "自动更新");
            InsertMenu(menu, close, 0x0800, 0, null);
            CheckMenuItem(menu, AutoId, updates.Enabled ? 8u : 0u);
        }

        private async void UpdateCommand(int command)
        {
            if (updates == null || done) return;
            string status;
            try
            {
                if (command == AutoId)
                {
                    updates.Toggle();
                    CheckMenuItem(GetSystemMenu(Handle, false), AutoId, updates.Enabled ? 8u : 0u);
                    return;
                }
                status = await updates.CheckNow();
            }
            catch (Exception) { status = "无法修改更新设置。"; }
            if (!done && !IsDisposed && status.Length > 0)
                MessageBox.Show(this, status, "Parallel " + DesktopUpdates.Current,
                                MessageBoxButtons.OK, MessageBoxIcon.Information);
        }

        internal void ApplyOnExit()
        {
            if (updates == null) return;
            if (!normalExit) { updates.CancelRestart(); return; }
            try { updates.OnExit(); }
            catch (Exception)
            {
                MessageBox.Show("未能启动安装程序。请重新打开 Parallel 后检查更新。", "Parallel",
                                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }
    }
}
