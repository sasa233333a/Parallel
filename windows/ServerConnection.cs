using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace DualLog
{
    internal static class CalendarSite
    {
        internal static string Read(string root)
        {
            if (Program.ServerEnv) return Program.Server(Environment.GetEnvironmentVariable("PARALLEL_SERVER_URL"));
            var file = Path.Combine(root, "Server.txt");
            try { if (File.Exists(file)) return Program.Server(File.ReadAllText(file)); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            catch (ArgumentException) { }
            return Program.BuiltIn;
        }

        // Only a canonical origin is saved. Never store an invitation, password or session here.
        internal static void Save(string root, string home)
        {
            if (Program.ServerEnv) return;
            var path = Path.Combine(root, "Server.txt");
            if (home == Program.BuiltIn) { File.Delete(path); return; }
            if (Program.Server(home) != home) throw new ArgumentException("origin");
            var tmp = path + "." + Guid.NewGuid().ToString("N");
            try
            {
                File.WriteAllText(tmp, home);
                if (File.Exists(path)) File.Replace(tmp, path, null);
                else File.Move(tmp, path);
            }
            finally { if (File.Exists(tmp)) File.Delete(tmp); }
        }

        // A same-origin health response and the web shell are both required.
        // No redirect, browser cookie, bearer token or Windows credentials.
        private static string ReadPublic(string address, string type, int limit)
        {
            // Older .NET Framework hosts can default to pre-TLS 1.2 protocols.
            if (ServicePointManager.SecurityProtocol != 0 &&
                (ServicePointManager.SecurityProtocol & SecurityProtocolType.Tls12) == 0)
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            var request = (HttpWebRequest)WebRequest.Create(address);
            request.AllowAutoRedirect = false;
            request.UseDefaultCredentials = false;
            request.Timeout = 5500;
            request.ReadWriteTimeout = 5500;
            request.UserAgent = "Parallel/Windows";
            request.Accept = type;
            request.Headers[HttpRequestHeader.CacheControl] = "no-cache";
            if (request.RequestUri.IsLoopback) request.Proxy = null;
            using (var response = (HttpWebResponse)request.GetResponse())
            {
                if (response.StatusCode != HttpStatusCode.OK || response.ContentLength > limit ||
                    !response.ContentType.Split(';')[0].Trim().Equals(type, StringComparison.OrdinalIgnoreCase))
                    throw new InvalidDataException();
                using (var stream = response.GetResponseStream())
                {
                    var bytes = new byte[limit + 1];
                    int n = 0, read;
                    while ((read = stream.Read(bytes, n, bytes.Length - n)) > 0)
                    {
                        n += read;
                        if (n > limit) throw new InvalidDataException();
                    }
                    return Encoding.UTF8.GetString(bytes, 0, n);
                }
            }
        }

        internal static string Check(string home)
        {
            try
            {
                var json = new JavaScriptSerializer { MaxJsonLength = 4096, RecursionLimit = 5 };
                var health = json.DeserializeObject(ReadPublic(home + "api/health", "application/json", 4096))
                    as Dictionary<string, object>;
                object ok, version;
                Version parsed;
                if (health == null || !health.TryGetValue("ok", out ok) || !Object.Equals(ok, true) ||
                    !health.TryGetValue("version", out version) || !Version.TryParse(version as string, out parsed))
                    return "incompatible";
                var html = ReadPublic(home, "text/html", 65536);
                if (!html.Contains("name=\"parallel-version\"") || !html.Contains("<title>Parallel</title>"))
                    return "incompatible";
                return null;
            }
            catch (WebException ex)
            {
                if (ex.Response != null) ex.Response.Dispose();
                return ex.Status == WebExceptionStatus.Timeout ? "timeout" :
                       ex.Status == WebExceptionStatus.ProtocolError ? "incompatible" : "unreachable";
            }
            catch (InvalidDataException) { return "incompatible"; }
            catch (ArgumentException) { return "incompatible"; }
            catch (InvalidOperationException) { return "incompatible"; }
            catch (IOException) { return "unreachable"; }
            catch (NotSupportedException) { return "unreachable"; }
            catch (System.Security.SecurityException) { return "unreachable"; }
        }
    }

    internal sealed partial class CalendarWindow
    {
        private string probeId, verifiedHome, pendingCode;
        private bool showAccount;
        private readonly Button localAction = new Button { FlatStyle = FlatStyle.Flat, Text = "返回本机日历" };
        private ToolStripItem localMenu;

        private bool SamePage(CoreWebView2 core, int page)
        {
            return !done && !IsDisposed && page == revision && calendarReady &&
                   browser != null && browser.CoreWebView2 == core && Local(core.Source);
        }

        private async void ServerCommand(CoreWebView2 core, string value)
        {
            if (value.Length > 1200 || !calendarReady || done || quitting) return;
            int page = revision;
            var fields = value.Split('|');
            Guid requestId;
            if (fields.Length < 2 || !Guid.TryParseExact(fields[1], "D", out requestId)) return;
            var id = fields[1];
            try
            {
                // Hosted content may only return to this machine. Only the embedded
                // connection screen can ask Windows to contact a different origin.
                if (fields[0] == "server:local" && fields.Length == 2 && !Program.LocalOnly)
                {
                    BeginInvoke(new Action(delegate {
                        if (SamePage(core, page)) SwitchHome(Program.BuiltIn, "", id);
                    }));
                    return;
                }
                if (!Program.LocalOnly || fields.Length != 3) return;
                if (fields[0] == "server:check")
                {
                    probeId = id;
                    verifiedHome = null;
                    string origin = fields[2];
                    string home = null;
                    try { home = Program.Server(origin); }
                    catch (ArgumentException) { }
                    if (home == null || home == Program.BuiltIn || home != origin + "/")
                    {
                        core.PostWebMessageAsString("server:error|" + id + "|invalid");
                        return;
                    }
                    string error = await Task.Run(() => CalendarSite.Check(home));
                    if (!SamePage(core, page) || probeId != id) return;
                    if (error == null) verifiedHome = home;
                    core.PostWebMessageAsString(error == null ? "server:ready|" + id : "server:error|" + id + "|" + error);
                }
                else if (fields[0] == "server:open" && probeId == id && verifiedHome != null)
                {
                    var code = fields[2];
                    if (code.Length != 0 && !Regex.IsMatch(code, @"\A[A-Za-z0-9_-]{22}\z")) return;
                    var home = verifiedHome;
                    verifiedHome = null;
                    BeginInvoke(new Action(delegate {
                        if (SamePage(core, page) && probeId == id) SwitchHome(home, code, id);
                    }));
                }
            }
            catch (InvalidOperationException) { }
            catch (COMException) { }
        }

        private void SwitchHome(string home, string code, string request)
        {
            if (done || quitting || home == Program.Home) return;
            try { CalendarSite.Save(root, home); }
            catch (Exception ex)
            {
                if (!(ex is IOException || ex is UnauthorizedAccessException)) throw;
                if (request != null && browser != null && calendarReady)
                    browser.CoreWebView2.PostWebMessageAsString("server:error|" + request + "|save");
                else if (cover.Visible) message.Text = "无法更改服务器设置，请检查本机写入权限。";
                else if (!checking) MessageBox.Show(this, "无法更改服务器设置，请检查本机写入权限。", Program.Title);
                return;
            }
            clicks.Cancel();
            if (drawer != null) { drawer.Dispose(); drawer = null; }
            timerState = null;
            drawerData = null;
            probeId = verifiedHome = null;
            pendingCode = code;
            showAccount = home != Program.BuiltIn && code.Length == 0;
            Program.SetHome(home);
            if (localMenu != null) localMenu.Visible = !Program.LocalOnly;
            StartCalendar();
        }

        private void ReturnFromTray()
        {
            if (Program.LocalOnly || done || checking) return;
            BringBack();
            if (MessageBox.Show(this, "当前站点的账户和日程会保留。请先保存正在编辑的内容。",
                "切回本机日历？", MessageBoxButtons.OKCancel, MessageBoxIcon.Question,
                MessageBoxDefaultButton.Button2) == DialogResult.OK)
                SwitchHome(Program.BuiltIn, "", null);
        }
    }
}
