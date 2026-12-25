using System;
using System.Globalization;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace DualLog
{
    // The signed file binds a single Windows architecture, version, length and
    // digest. No command lines, directory names or URLs come from the network.
    internal sealed class UpdateRelease
    {
        internal const string FileName = "Parallel-Setup-x64.exe";
        internal const int MaxSetup = 64 * 1024 * 1024;
        internal const int MaxManifest = 2048;
        internal readonly Version Version;
        internal readonly int Length;
        private readonly string digest;
        private static readonly Encoding Text = new UTF8Encoding(false, true);

        internal UpdateRelease(byte[] manifest)
        {
            if (manifest == null || manifest.Length > MaxManifest) throw new InvalidDataException();
            string[] lines = Text.GetString(manifest).Split('\n');
            if (lines.Length != 6 || lines[5].Length != 0 || lines[0] != FileName ||
                !Regex.IsMatch(lines[1], @"\A[0-9]{1,5}\.[0-9]{1,5}\.[0-9]{1,5}\z") ||
                !Regex.IsMatch(lines[2], @"\A[1-9][0-9]{0,7}\z") ||
                !Regex.IsMatch(lines[3], @"\A[a-f0-9]{64}\z") ||
                !Regex.IsMatch(lines[4], @"\A[A-Za-z0-9+/]{512}\z"))
                throw new InvalidDataException();

            byte[] signed = Text.GetBytes(String.Join("\n", lines, 0, 4) + "\n");
            var key = new RSAParameters {
                Exponent = new byte[] { 1, 0, 1 },
                Modulus = Convert.FromBase64String(Text.GetString(Program.Read("update-public.txt")).Trim())
            };
            using (var rsa = new RSACryptoServiceProvider())
            {
                rsa.PersistKeyInCsp = false;
                rsa.ImportParameters(key);
                if (!rsa.VerifyData(signed, "SHA256", Convert.FromBase64String(lines[4])))
                    throw new CryptographicException("Invalid update signature.");
            }
            Version = new Version(lines[1]);
            Length = Int32.Parse(lines[2], CultureInfo.InvariantCulture);
            digest = lines[3];
            if (Version.ToString(3) != lines[1] || Length > MaxSetup) throw new InvalidDataException();
        }

        internal void Verify(Stream input)
        {
            if (input.Length != Length) throw new InvalidDataException();
            using (var sha = SHA256.Create())
            {
                string actual = BitConverter.ToString(sha.ComputeHash(input)).Replace("-", "").ToLowerInvariant();
                if (actual != digest) throw new CryptographicException("Invalid update digest.");
            }
        }
    }

    internal sealed class UpdateStore
    {
        internal const string Releases = "https://github.com/sasa233333a/Parallel/releases/";
        private const string Latest = Releases + "latest/download/Parallel.update";
        private readonly string directory, setup, manifest;
        private readonly Version current;
        private readonly Func<string, int, byte[]> download;

        internal UpdateStore(string path, Version installed, Func<string, int, byte[]> fetch)
        {
            directory = path;
            setup = Path.Combine(directory, UpdateRelease.FileName);
            manifest = Path.Combine(directory, "Parallel.update");
            current = installed;
            download = fetch;
        }

        internal static bool IsReleaseUrl(Uri uri)
        {
            if (!uri.IsAbsoluteUri || uri.Scheme != Uri.UriSchemeHttps || !uri.IsDefaultPort ||
                uri.UserInfo.Length != 0) return false;
            if (uri.Host == "github.com")
                return uri.AbsolutePath.StartsWith("/sasa233333a/Parallel/releases/",
                                                    StringComparison.OrdinalIgnoreCase);
            return uri.Host == "release-assets.githubusercontent.com" ||
                uri.Host == "objects.githubusercontent.com" || uri.Host == "github-releases.githubusercontent.com";
        }

        internal static byte[] Download(string url, int limit)
        {
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            Uri uri = new Uri(url);
            for (int redirects = 0; redirects <= 5; redirects++)
            {
                if (!IsReleaseUrl(uri)) throw new InvalidDataException();
                var request = (HttpWebRequest)WebRequest.Create(uri);
                request.AllowAutoRedirect = false;
                request.UserAgent = "Parallel-Windows-Updater";
                request.Timeout = request.ReadWriteTimeout = 20000;
                request.Headers[HttpRequestHeader.CacheControl] = "no-cache";
                using (var response = (HttpWebResponse)request.GetResponse())
                {
                    int status = (int)response.StatusCode;
                    if (status == 301 || status == 302 || status == 303 || status == 307 || status == 308)
                    {
                        string to = response.Headers["Location"];
                        if (String.IsNullOrEmpty(to)) throw new InvalidDataException();
                        uri = new Uri(uri, to);
                        continue;
                    }
                    if (status != 200 || response.ContentLength > limit) throw new InvalidDataException();
                    using (var output = new MemoryStream())
                    using (var stream = response.GetResponseStream())
                    {
                        byte[] buffer = new byte[65536];
                        int n;
                        while ((n = stream.Read(buffer, 0, buffer.Length)) > 0)
                        {
                            if (output.Length + n > limit) throw new InvalidDataException();
                            output.Write(buffer, 0, n);
                        }
                        return output.ToArray();
                    }
                }
            }
            throw new InvalidDataException();
        }

        private static void Write(string path, byte[] bytes)
        {
            string tmp = path + ".partial";
            try
            {
                using (var file = new FileStream(tmp, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    file.Write(bytes, 0, bytes.Length);
                    file.Flush(true);
                }
                if (File.Exists(path)) File.Replace(tmp, path, null);
                else File.Move(tmp, path);
            }
            finally { if (File.Exists(tmp)) File.Delete(tmp); }
        }

        private UpdateRelease Pending()
        {
            var info = new FileInfo(manifest);
            if (!info.Exists || info.Length > UpdateRelease.MaxManifest || !File.Exists(setup)) return null;
            var local = new UpdateRelease(File.ReadAllBytes(manifest));
            return local.Version > current ? local : null;
        }

        internal Version Check()
        {
            byte[] body = download(Latest, UpdateRelease.MaxManifest);
            var next = new UpdateRelease(body);
            if (next.Version <= current)
            {
                if (File.Exists(manifest)) File.Delete(manifest);
                if (File.Exists(setup)) File.Delete(setup);
                return null;
            }
            string url = Releases + "download/v" + next.Version + "/" + UpdateRelease.FileName;
            byte[] package = download(url, next.Length);
            using (var input = new MemoryStream(package, false)) next.Verify(input);
            Directory.CreateDirectory(directory);
            Write(setup, package);
            Write(manifest, body);
            return next.Version;
        }

        // The caller keeps this read lock through process creation. For an explicit
        // restart, verify the exact version shown to the user before closing the UI.
        internal FileStream OpenVerified(string expected)
        {
            var offer = Pending();
            if (offer == null || (expected != null && offer.Version.ToString() != expected)) return null;
            var input = File.Open(setup, FileMode.Open, FileAccess.Read, FileShare.Read);
            try
            {
                offer.Verify(input);
                return input;
            }
            catch
            {
                input.Dispose();
                throw;
            }
        }

        internal bool Apply(Action<string> launch)
        {
            using (var input = OpenVerified(null))
            {
                if (input == null) return false;
                launch(input.Name);
                return true;
            }
        }
    }
}
