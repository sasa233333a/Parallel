using System;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Parallel")]
[assembly: AssemblyDescription("Parallel")]
[assembly: AssemblyProduct("Parallel")]
[assembly: AssemblyVersion("1.2.0.0")]
[assembly: AssemblyFileVersion("1.2.0.0")]
[assembly: AssemblyInformationalVersion("1.2.0")]

namespace DualLog
{
    internal static class Program
    {
        internal const string BuiltIn = "https://parallel.invalid/";
        internal static string Home { get; private set; }
        internal static bool ServerEnv
        {
            get { return !String.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("PARALLEL_SERVER_URL")); }
        }
        internal static void SetHome(string value) { Home = value == BuiltIn ? BuiltIn : Server(value); }
        internal static bool LocalOnly { get { return Home == BuiltIn; } }

        // The network origin is an explicit local choice. Calendar data and
        // invitation URLs never select a server or change the desktop bridge.
        internal static string Server(string input)
        {
            if (String.IsNullOrWhiteSpace(input)) return BuiltIn;
            Uri url;
            if (!Uri.TryCreate(input.Trim(), UriKind.Absolute, out url) ||
                !(url.Scheme == "https" || (url.Scheme == "http" && url.IsLoopback)) ||
                url.UserInfo.Length != 0 || url.AbsolutePath != "/" ||
                url.Query.Length != 0 || url.Fragment.Length != 0 ||
                url.HostNameType == UriHostNameType.Unknown || url.Port == 0 ||
                url.IdnHost == "parallel.invalid")
                throw new ArgumentException("PARALLEL_SERVER_URL");
            return new UriBuilder(url.Scheme, url.IdnHost, url.Port).Uri.GetLeftPart(UriPartial.Authority) + "/";
        }

        internal const string RuntimeHelp = "https://developer.microsoft.com/microsoft-edge/webview2/";
        internal const string LoaderVersion = "1.0.4402.50";
        internal const string Title = "Parallel";

        [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
        private static extern int SetCurrentProcessExplicitAppUserModelID(string id);

        internal static byte[] Read(string name)
        {
            using (var file = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using (var bytes = new MemoryStream())
            {
                if (file == null) throw new FileNotFoundException(name);
                file.CopyTo(bytes);
                return bytes.ToArray();
            }
        }

        private static void Install(string folder, string name)
        {
            var bytes = Read(name);
            var path = Path.Combine(folder, name);
            if (File.Exists(path) && File.ReadAllBytes(path).SequenceEqual(bytes)) return;
            string tmp = path + "." + Guid.NewGuid().ToString("N");
            try
            {
                File.WriteAllBytes(tmp, bytes);
                if (File.Exists(path)) File.Replace(tmp, path, null);
                else File.Move(tmp, path);
            }
            finally { if (File.Exists(tmp)) File.Delete(tmp); }
        }

        [STAThread]
        private static int Main(string[] args)
        {
            bool check = args.Length == 1 && args[0] == "--check";
            if (!check && args.Length != 0) return 64;
            try
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                try { Home = Server(Environment.GetEnvironmentVariable("PARALLEL_SERVER_URL")); }
                catch (ArgumentException)
                {
                    const string hint = "PARALLEL_SERVER_URL 须为自建站点的 HTTPS 根地址，或本机 HTTP 地址。";
                    if (check) Console.Error.WriteLine(hint);
                    else MessageBox.Show(hint, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return 64;
                }
                string root;
                if (check)
                {
                    // Never read or replace a person's calendar, profile or running window in diagnostics.
                    root = Path.Combine(Path.GetTempPath(), "ParallelOpen-check-" + Guid.NewGuid().ToString("N"));
                    try { return Launch(root, null); }
                    finally { RemoveCheckFolder(root); }
                }
                root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "ParallelOpen");
                Home = CalendarSite.Read(root);
                SetCurrentProcessExplicitAppUserModelID("ParallelOpen.Calendar.Desktop");
                bool first;
                using (var activate = new EventWaitHandle(false, EventResetMode.AutoReset,
                                                         @"Local\ParallelOpen.Calendar.Show", out first))
                {
                    if (!first) { activate.Set(); return 0; }
                    return Launch(root, activate);
                }
            }
            catch (Exception ex)
            {
                if (check) Console.Error.WriteLine("Startup failed: " + ex.GetType().Name + " " + ex.HResult);
                else MessageBox.Show("无法启动 Parallel。请检查本机存储空间和当前用户的写入权限。\n\n" +
                    ex.GetType().Name, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }

        private static void RemoveCheckFolder(string root)
        {
            var temp = new DirectoryInfo(Path.GetTempPath());
            var dir = new DirectoryInfo(root);
            if (dir.Parent == null || dir.Parent.FullName.TrimEnd(Path.DirectorySeparatorChar) !=
                temp.FullName.TrimEnd(Path.DirectorySeparatorChar) || !dir.Name.StartsWith("ParallelOpen-check-")) return;
            for (int i = 0; i < 25 && Directory.Exists(root); i++)
            {
                try { Directory.Delete(root, true); return; }
                catch (IOException) { }
                catch (UnauthorizedAccessException) { }
                Thread.Sleep(160);
            }
        }

        private static int Launch(string root, EventWaitHandle activate)
        {
            // The loader remains mapped until process exit. Keep it separate from the temporary profile.
            var libs = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                                    "ParallelOpen", "Runtime", LoaderVersion);
            Directory.CreateDirectory(libs);
            foreach (var file in new [] { "WebView2Loader.dll", "WebView2-LICENSE.txt", "WebView2-NOTICE.txt" })
                Install(libs, file);
            AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs request)
            {
                string name = new AssemblyName(request.Name).Name;
                if (name == "Microsoft.Web.WebView2.Core" || name == "Microsoft.Web.WebView2.WinForms")
                    return Assembly.Load(Read(name + ".dll"));
                return null;
            };
            return Run(root, libs, activate);
        }

        [MethodImpl(MethodImplOptions.NoInlining)]
        private static int Run(string root, string libs, EventWaitHandle activate)
        {
            Microsoft.Web.WebView2.Core.CoreWebView2Environment.SetLoaderDllFolderPath(libs);
            using (var window = new CalendarWindow(root, activate == null))
            {
                if (activate == null)
                {
                    window.CheckWithoutShowing();
                    Application.Run();
                    return window.CheckResult;
                }
                var wait = ThreadPool.RegisterWaitForSingleObject(activate, delegate
                {
                    try
                    {
                        if (window.IsHandleCreated && !window.IsDisposed)
                            window.BeginInvoke(new Action(window.BringBack));
                    }
                    catch (InvalidOperationException) { }
                }, null, Timeout.Infinite, false);
                try
                {
                    using (var running = new Mutex(false, @"Local\ParallelOpen.Windows.Running"))
                        Application.Run(window);
                }
                finally { wait.Unregister(null); }
                window.ApplyOnExit();
            }
            return 0;
        }
    }
}
