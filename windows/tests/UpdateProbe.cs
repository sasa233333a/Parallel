// Compiled only for isolated packaging tests. Never included in Parallel.exe.
using System;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Windows.Forms;

[assembly: AssemblyVersion("0.9.0.0")]
[assembly: AssemblyFileVersion("0.9.0.0")]
[assembly: AssemblyProduct("Parallel Installer Test")]

namespace DualLog
{
    internal sealed partial class CalendarWindow : Form
    {
        private bool done = true;
        internal CalendarWindow() { updates = null; }
    }

    internal static class Program
    {
        internal static byte[] Read(string name)
        {
            using (var input = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
            using (var output = new MemoryStream())
            {
                input.CopyTo(output);
                return output.ToArray();
            }
        }

        private static void Assert(bool ok, string what)
        {
            if (!ok) throw new InvalidOperationException(what);
        }

        private static void Reject(Action action, string what)
        {
            try { action(); }
            catch (CryptographicException) { return; }
            catch (InvalidDataException) { return; }
            catch (WebException) { return; }
            throw new InvalidOperationException("Accepted " + what);
        }

        private static int Main(string[] args)
        {
            try
            {
                if (args.Length < 2) return 64;
                string dir = Path.GetFullPath(args[1]);
                byte[] signed = File.ReadAllBytes(Path.Combine(dir, "Parallel.update"));
                byte[] installer = File.ReadAllBytes(Path.Combine(dir, UpdateRelease.FileName));
                var offer = new UpdateRelease(signed);
                using (var data = new MemoryStream(installer)) offer.Verify(data);

                if (args[0] == "apply" || args[0] == "apply-github")
                {
                    // The only launch case: our older test app in the disposable install.
                    Assert(DesktopUpdates.Installed && File.Exists(Path.Combine(Application.StartupPath, ".test-install")),
                           "refusing a real installation");
                    Func<string, int, byte[]> fetch = (url, limit) => url.EndsWith(".update") ? signed : installer;
                    if (args[0] == "apply-github") fetch = UpdateStore.Download;
                    var store = new UpdateStore(Path.Combine(Application.StartupPath, "Updates"), DesktopUpdates.Current, fetch);
                    Assert(store.Check() == offer.Version, "new version was not staged");
                    Assert(store.Apply(p => Assert(installer.SequenceEqual(File.ReadAllBytes(p)), "unexpected download")),
                           "missing staged installer");
                    var updater = new DesktopUpdates();
                    Assert(!updater.Enabled, "automatic checks should be opt-in");
                    updater.Toggle();
                    Assert(updater.Enabled, "opt-in failed");
                    updater.OnExit();
                    return 0;
                }

                Assert(!DesktopUpdates.Installed, "test session must be portable");
                string temp = Path.Combine(Path.GetTempPath(), "Parallel-check-" + Guid.NewGuid().ToString("N"));
                Directory.CreateDirectory(temp);
                try
                {
                    if (args[0] == "github")
                    {
                        var remote = new UpdateStore(temp, DesktopUpdates.Current, UpdateStore.Download);
                        Assert(remote.Check() == offer.Version, "GitHub version mismatch");
                        bool same = false;
                        Assert(remote.Apply(p => same = installer.SequenceEqual(File.ReadAllBytes(p))) && same, "asset mismatch");
                        var current = new UpdateStore(temp, offer.Version, UpdateStore.Download);
                        Assert(current.Check() == null, "latest should do nothing");
                        Console.WriteLine("GitHub anonymous: signed feed, installer and no-op at " + offer.Version + " OK");
                        return 0;
                    }
                    Assert(args[0] == "local", "unknown mode");
                    Assert(UpdateStore.IsReleaseUrl(new Uri(UpdateStore.Releases + "latest/download/Parallel.update")), "host");
                    foreach (var u in new [] { "http://github.com/", "https://github.com/unrelated/releases/",
                             "https://github.com:4000/", "https://github.com.example.org/",
                             "https://bad@release-assets.githubusercontent.com/x" })
                        Assert(!UpdateStore.IsReleaseUrl(new Uri(u)), "bad redirect");
                    var invalid = (byte[])signed.Clone();
                    invalid[invalid.Length - 4] = invalid[invalid.Length - 4] == 65 ? (byte)66 : (byte)65;
                    Reject(() => new UpdateRelease(invalid), "invalid signature");
                    Reject(() => new UpdateRelease(new byte[2400]), "oversize manifest");
                    Reject(() => new UpdateRelease(signed.Take(45).ToArray()), "incomplete manifest");
                    var corrupt = (byte[])installer.Clone();
                    corrupt[99] ^= 1;
                    Reject(() => offer.Verify(new MemoryStream(corrupt)), "bad hash");
                    Reject(() => offer.Verify(new MemoryStream(new byte[4])), "wrong size");

                    int fetched = 0;
                    Func<string, int, byte[]> serve = delegate(string url, int limit)
                    {
                        if (url.EndsWith("/latest/download/Parallel.update")) return signed;
                        Assert(url.EndsWith("/download/v" + offer.Version + "/Parallel-Setup-x64.exe"), "version pin");
                        Assert(limit == installer.Length, "length cap");
                        fetched++;
                        return installer;
                    };
                    var store = new UpdateStore(temp, DesktopUpdates.Current, serve);
                    foreach (var v in new [] { offer.Version, new Version("99.0.0") })
                        Assert(new UpdateStore(temp, v, serve).Check() == null, "upgrade/downgrade comparison");
                    Assert(fetched == 0, "downloaded an older package");
                    var lost = new UpdateStore(temp, DesktopUpdates.Current, (url, cap) => { throw new WebException(); });
                    Reject(() => lost.Check(), "network error");
                    var partial = new UpdateStore(temp, DesktopUpdates.Current, (url, cap) =>
                        url.EndsWith(".update") ? signed : installer.Take(600).ToArray());
                    Reject(() => partial.Check(), "partial");
                    Assert(!partial.Apply(p => {}), "incomplete download applied");
                    Assert(store.Check() == offer.Version && fetched == 1, "stage");
                    Reject(() => lost.Check(), "offline");
                    bool launched = false;
                    Assert(lost.Apply(p => launched = true) && launched, "offline ready");
                    File.WriteAllBytes(Path.Combine(temp, UpdateRelease.FileName), corrupt);
                    Reject(() => store.Apply(p => { throw new Exception("tampered file ran"); }), "changed on disk");
                    Assert(store.Check() == offer.Version, "repair");
                    Assert(new UpdateStore(temp, offer.Version, serve).Check() == null && !store.Apply(p => {}), "cleanup");
                    Console.WriteLine("Update policy, redirects, signature, hash, partial, offline, repair and downgrade OK");
                    return 0;
                }
                finally
                {
                    if (Path.GetDirectoryName(temp).TrimEnd('\\') == Path.GetTempPath().TrimEnd('\\') &&
                        Path.GetFileName(temp).StartsWith("Parallel-check-")) Directory.Delete(temp, true);
                }
            }
            catch (Exception ex)
            {
                Console.Error.WriteLine(ex.GetType().Name + ": " + ex.Message);
                return 1;
            }
        }
    }
}
