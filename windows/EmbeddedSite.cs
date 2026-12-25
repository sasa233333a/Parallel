using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using Microsoft.Web.WebView2.Core;

namespace DualLog
{
    // No listener, DNS, backend or first-run download. The virtual origin
    // remains stable across upgrades so that IndexedDB stays in this profile.
    internal static class EmbeddedSite
    {
        private const string Headers =
            "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\n" +
            "Content-Security-Policy: default-src 'self'; object-src 'none'; " +
            "base-uri 'none'; frame-ancestors 'none'; form-action 'none'; " +
            "connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'\r\n";

        private static string Mime(string path)
        {
            switch (Path.GetExtension(path))
            {
                case ".js": return "text/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".html": return "text/html; charset=utf-8";
                case ".png": return "image/png";
                case ".svg": return "image/svg+xml";
                case ".webmanifest": return "application/manifest+json";
                default: return "application/octet-stream";
            }
        }

        internal static void Attach(CoreWebView2 core, CoreWebView2Environment env)
        {
            var names = new HashSet<string>(Assembly.GetExecutingAssembly().GetManifestResourceNames(),
                                            StringComparer.Ordinal);
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All);
            core.WebResourceRequested += (s, e) =>
            {
                var url = e.Request.Uri;
                if (url.StartsWith("blob:", StringComparison.Ordinal) ||
                    url.StartsWith("data:", StringComparison.Ordinal)) return;
                if (CalendarWindow.Local(url) && e.Request.Method == "GET")
                {
                    var path = new Uri(url).AbsolutePath;
                    string file = path == "/" ? "web/index.html" : "web" + path;
                    if (names.Contains(file))
                    {
                        e.Response = env.CreateWebResourceResponse(new MemoryStream(Program.Read(file)),
                            200, "OK", Headers + "Content-Type: " + Mime(file) + "\r\n");
                        return;
                    }
                }
                e.Response = env.CreateWebResourceResponse(null, 404, "Not Found", Headers);
            };
        }
    }
}
