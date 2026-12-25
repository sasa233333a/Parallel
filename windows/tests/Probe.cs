// Headless test runner. This entry point is never linked into the distributed executable.
using System;
using System.Diagnostics;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

internal static class Probe
{
    private static int result = 1;
    [STAThread]
    private static int Main(string[] args)
    {
        int port = Int32.Parse(args[0]);
        using (var frame = new Form())
        {
            var handle = frame.Handle;
            frame.BeginInvoke(new Action(async delegate
            {
                try { await Run(frame, port); }
                catch (Exception e) { Console.Error.WriteLine(e.GetType().Name + " " + e.Message); }
                finally { Application.ExitThread(); }
            }));
            Application.Run();
        }
        return result;
    }

    private static async Task Run(Form frame, int port)
    {
        string here = AppDomain.CurrentDomain.BaseDirectory;
        CoreWebView2Environment.SetLoaderDllFolderPath(here);
        var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(here, "isolated"));
        var controller = await env.CreateCoreWebView2ControllerAsync(frame.Handle);
        controller.IsVisible = false;
        var w = controller.CoreWebView2;
        var wait = new TaskCompletionSource<string>();
        string origin = "http://127.0.0.1:" + port + "/";
        w.NavigationStarting += (sender, e) => e.Cancel = e.Uri != origin;
        w.WebMessageReceived += (sender, e) =>
        {
            if (e.Source == origin) wait.TrySetResult(e.TryGetWebMessageAsString());
        };
        w.Navigate(origin);
        if (await Task.WhenAny(wait.Task, Task.Delay(35000)) == wait.Task)
        {
            Console.WriteLine(wait.Task.Result);
            if (wait.Task.Result == "pass-" + Environment.GetCommandLineArgs()[2]) result = 0;
        }
        else Console.Error.WriteLine("Sync test timeout");
        using (var process = Process.GetProcessById((int)w.BrowserProcessId))
        {
            controller.Close();
            if (!await Task.Run(() => process.WaitForExit(8000))) result = 2;
        }
    }
}
