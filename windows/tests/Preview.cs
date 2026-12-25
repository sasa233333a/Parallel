using System;
using System.IO;
using System.Drawing;
using System.Drawing.Imaging;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;

namespace DualLog
{
    internal sealed partial class CalendarWindow
    {
        // Development builds only. Capture the hidden guest renderer and draw
        // our own caption controls in their real bounds. No desktop capture.
        private async Task Preview(CoreWebView2 core, string sample)
        {
            var path = Environment.GetEnvironmentVariable("DUALLOG_PREVIEW");
            if (!checking || Visible || String.IsNullOrEmpty(path)) return;
            using (var image = new MemoryStream())
            {
                await core.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png, image);
                image.Position = 0;
                using (var page = Image.FromStream(image))
                using (var bitmap = new Bitmap(ClientSize.Width, Math.Min(ClientSize.Height, (int)(218 * DpiScale))))
                {
                    using (var g = Graphics.FromImage(bitmap))
                    {
                        g.Clear(BackColor);
                        OnPaint(new System.Windows.Forms.PaintEventArgs(g, ClientRectangle));
                        g.DrawImageUnscaled(page, browser.Left, browser.Top);
                    }
                    foreach (var key in keys)
                        key.DrawToBitmap(bitmap, key.Bounds);
                    using (var file = new FileStream(Path.Combine(path, sample + ".png"), FileMode.CreateNew))
                        bitmap.Save(file, ImageFormat.Png);
                }
            }
        }
    }
}
