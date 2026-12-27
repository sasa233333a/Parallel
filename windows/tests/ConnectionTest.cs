// Compiled only by build.ps1 -ConnectionTest, never part of a release.
// Both windows use --check profiles and the throwaway loopback service.
using System;
using System.IO;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

namespace DualLog
{
    internal sealed partial class CalendarWindow
    {
        internal int CheckResult { get; private set; }
        private bool SimulateOffline { get { return false; } }
        private int stage;
        private string origin;
        private bool guest;
        private const string Helpers = @"
          const el = sel => document.querySelector(sel);
          const button = text => [...document.querySelectorAll('dialog button:enabled')].find(x => x.textContent.trim() === text);
          const click = x => { if (!x || x.disabled) throw Error('missing control'); x.click() };
          const fill = (selector, value) => {
            const input = el(selector);
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input,value);
            input.dispatchEvent(new Event('input',{bubbles:true}));
          };
        ";

        internal void CheckWithoutShowing()
        {
            CheckResult = 3;
            if (!checking || !Program.LocalOnly || Program.ServerEnv) throw new InvalidOperationException();
            ushort port = UInt16.Parse(Environment.GetEnvironmentVariable("TEST_PORT"));
            origin = "http://127.0.0.1:" + port;
            guest = Environment.GetEnvironmentVariable("TEST_ROLE") == "guest";
            var handle = Handle;
            BeginInvoke(new Action(async delegate {
                StartCalendar();
                await Task.Delay(80000);
                if (!done) Finish(3, "timeout");
            }));
        }

        private void Finish(int code, string reason)
        {
            if (done) return;
            CheckResult = code;
            done = true;
            Console.WriteLine("stage " + stage + ": " + reason);
            BeginInvoke(new Action(delegate {
                if (browser != null) browser.Dispose();
                Application.ExitThread();
            }));
        }

        private static async Task Eval(CoreWebView2 core, string script)
        {
            var ok = await core.ExecuteScriptAsync("(() => {" + Helpers + script + ";return true})()");
            if (ok != "true") throw new Exception("control: " + script.Split('(')[0]);
        }

        private static async Task Wait(CoreWebView2 core, string query)
        {
            for (int i = 0; i < 190; i++)
            {
                if (await core.ExecuteScriptAsync("(() => {" + Helpers + "return !!(" + query + ")})()") == "true") return;
                await Task.Delay(120);
            }
            throw new Exception("timeout: " + query + " " + await core.ExecuteScriptAsync(
                "document.querySelector('dialog .problem')?.textContent || document.querySelector('dialog h2')?.textContent"));
        }

        private async Task CheckPage(CoreWebView2 core)
        {
            try
            {
                if (!checking || Visible) throw new InvalidOperationException();
                stage++;
                if (stage == 1)
                {
                    await Eval(core, "localStorage.setItem('localMarker','keep');click(el('.account-link'))");
                    await Wait(core, "el('dialog .connection-row')");
                    await Eval(core, "click(el('dialog .connection-row'))");
                    await Wait(core, "el('.server-settings input')");
                    if (!guest)
                    {
                        await Eval(core, "fill('.server-settings input','http://example.org')");
                        await Eval(core, "click(button('下一步'))");
                        await Wait(core, "el('dialog [role=alert]')");
                        var bad = UInt16.Parse(Environment.GetEnvironmentVariable("BAD_PORT"));
                        await Eval(core, "fill('.server-settings input','http://127.0.0.1:" + bad + "')");
                        await Eval(core, "click(button('下一步'))");
                        await Wait(core, "button('确认连接')");
                        await Eval(core, "click(button('确认连接'))");
                        await Wait(core, "el('dialog [role=alert]')");
                        if (File.Exists(Path.Combine(root, "Server.txt"))) throw new Exception("Saved a failed site");
                        await Eval(core, "click(button('修改地址'))");
                        await Wait(core, "el('.server-settings input')");
                    }
                    var value = guest ? File.ReadAllText("invitation.txt") : origin;
                    if (guest && !System.Text.RegularExpressions.Regex.IsMatch(value,
                        @"\A" + System.Text.RegularExpressions.Regex.Escape(origin) + @"/#invite=[\w-]{22}\z"))
                        throw new Exception("Malformed test link");
                    await Eval(core, "fill('.server-settings input','" + value + "')");
                    await Eval(core, "click(button('下一步'))");
                    await Wait(core, "el('.server-origin strong')?.textContent === '" + origin + "'");
                    await Eval(core, "click(button('确认连接'))");
                    return;
                }
                if (stage == 2)
                {
                    if (Program.Home != origin + "/" || CalendarSite.Read(root) != Program.Home ||
                        File.ReadAllText(Path.Combine(root, "Server.txt")) != Program.Home)
                        throw new Exception("Origin not saved in isolation");
                    await Wait(core, "el('dialog input[type=email]') && !localStorage.getItem('localMarker')");
                    if (guest) await Wait(core, "el('.invite-preview')?.textContent.includes('Alex')");
                    await Eval(core, "click(button('创建账户'))");
                    await Wait(core, "el('input[aria-label=昵称]')");
                    var name = guest ? "Robin" : "Alex";
                    await Eval(core, "fill('input[aria-label=昵称]','" + name + "');" +
                        "fill('input[type=email]','" + name + "@example.test');fill('input[type=password]','test-fixture-only')");
                    await Eval(core, "click(el('dialog form button.primary'))");
                    if (guest)
                    {
                        await Wait(core, "button('确认加入')");
                        await Eval(core, "click(button('确认加入'))");
                        await Wait(core, "!el('dialog') && el('.account-link')?.textContent.includes('Robin')");
                        await Eval(core, "click(el('.account-link'))");
                    }
                    else
                    {
                        await Wait(core, "button('生成邀请链接')");
                        await Eval(core, "click(button('生成邀请链接'))");
                        await Wait(core, "button('显示邀请码')");
                        await Eval(core, "click(button('显示邀请码'))");
                        await Wait(core, "el('input[aria-label=邀请链接]')");
                        var link = await core.ExecuteScriptAsync("document.querySelector('input[aria-label=邀请链接]').value");
                        File.WriteAllText("invite.tmp", link.Trim('"'));
                        File.Move("invite.tmp", "invitation.txt");
                    }
                    await Wait(core, "el('dialog')?.textContent.includes('已配对')");
                    if (Environment.GetEnvironmentVariable("TEST_OLD_SITE") == "1")
                    {
                        // The previous hosted page does not yet have the settings row.
                        BeginInvoke(new Action(delegate { SwitchHome(Program.BuiltIn, "", null); }));
                        return;
                    }
                    await Eval(core, "click(el('dialog .connection-row'))");
                    await Wait(core, "button('切回本机')");
                    await Eval(core, "click(button('切回本机'))");
                    return;
                }
                if (stage != 3 || !Program.LocalOnly || CalendarSite.Read(root) != Program.BuiltIn)
                    throw new Exception("Local selection lost");
                await Wait(core, "localStorage.getItem('localMarker')==='keep' && window.parallelDesktop.localOnly");
                Finish(0, "OK: " + (guest ? "invitation" : "manual") + ", account, pairing, local return");
            }
            catch (Exception e) { Finish(4, e.Message); }
        }
    }
}
