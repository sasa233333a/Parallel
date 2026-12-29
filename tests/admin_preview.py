"""Optional local visual acceptance. Run after npm run build with Playwright + Chrome."""
import os
import secrets
import tempfile
import threading
from pathlib import Path
from playwright.sync_api import sync_playwright
from preview import ROOT, api, seed, store

out = ROOT / ".local/admin-qa"
out.mkdir(parents=True, exist_ok=True)
os.environ["PARALLEL_ADMIN_TOKEN"] = secrets.token_urlsafe()
os.environ["PARALLEL_REGISTRATION"] = "open"


def fixtures(server):
    seed(server.data)
    with store.transaction(server.data / "calendar.sqlite3") as db:
        stamp = store.now()
        users = list(db.execute("SELECT id FROM users ORDER BY rowid"))
        for i, (uid,) in enumerate(users):
            db.execute("UPDATE users SET synced=?,created=? WHERE id=?",
                       (stamp-i*53000, stamp-(i+1)*store.DAY, uid))
        for i in range(13):
            event = ["pull", "push", "pull", "exception"][i % 4]
            status = 500 if event == "exception" else 400 if i == 10 else 200
            db.execute("INSERT INTO service_log VALUES(?,?,?,?,?,?)",
                       (stamp-(12-i)*45000, {200:"info",400:"warn",500:"error"}[status],
                        users[i%3][0], event, status, 8+i*2))
        for note in ["体验名额", "家庭成员", "协作小组"]:
            server.admin.change(db, "create", dict(note=note, days=14, count=5))
        db.execute("UPDATE signup_codes SET revoked=1 WHERE note='体验名额'")
        db.execute("INSERT INTO signup_uses SELECT code,?,? FROM signup_codes WHERE note='家庭成员'",
                   (users[0][0],stamp))
        server.admin.change(db, "policy", dict(policy="invite"))


def capture(browser, origin, width, theme):
    page = browser.new_page(viewport=dict(width=width,height=844 if width==390 else 960),
                            color_scheme=theme,locale="zh-CN")
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(origin+"/admin")

    def shot(name):
        page.wait_for_timeout(220)
        assert not errors, errors
        issues = page.evaluate("""Array.from(document.querySelectorAll('#admin,#admin *'))
         .filter(el=>el.clientWidth && el.scrollWidth>el.clientWidth+2 && el.tagName!='INPUT')
         .map(el=>[el.tagName,el.className,el.scrollWidth,el.clientWidth])""")
        assert not issues,(name,width,issues)
        page.screenshot(path=out/f"{width}-{theme}-{name}.png")

    def click(name):
        page.get_by_role("button", name=name, exact=True).first.click()

    page.locator("[name=token]").wait_for()
    shot("01-login")
    page.fill("[name=token]", os.environ["PARALLEL_ADMIN_TOKEN"])
    click("登录")
    page.locator(".adm-metrics").wait_for()
    shot("02-overview")
    click("账号与配对")
    page.locator("summary").nth(1).click()
    shot("03-accounts")
    click("解除配对")
    shot("04-confirm")
    click("取消")
    click("注册与邀请")
    page.locator("summary").first.click()
    shot("05-invitations")
    click("创建邀请码")
    shot("06-create")
    page.fill("[name=note]", "QA")
    click("确认创建邀请码")
    page.get_by_text("QA", exact=True).wait_for()
    click("活动与日志")
    shot("07-logs")
    page.select_option("select","error")
    assert page.locator(".adm-box>div").count()==3
    click("切换外观")
    click("退出")
    page.locator("[name=token]").wait_for()
    page.close()
    print(width,theme,flush=True)


with tempfile.TemporaryDirectory(dir=out) as tmp, api.make_server(
    "127.0.0.1",0,Path(tmp),ROOT/"dist"
) as server, sync_playwright() as pw:
    fixtures(server)
    threading.Thread(target=server.serve_forever,daemon=True).start()
    try:
        with pw.chromium.launch(channel="chrome",headless=True) as browser:
            for width in (1440,820,390):
                for theme in ("light","dark"):
                    capture(browser,f"http://127.0.0.1:{server.server_port}",width,theme)
                    with store.transaction(server.data / "calendar.sqlite3") as db:
                        db.execute("DELETE FROM signup_codes WHERE note='QA'")
    finally:
        server.shutdown()
(out/"index.html").write_text('<meta charset="utf-8"><title>Parallel QA</title>'+
    ''.join(f'<p><a href="{p.name}">{p.stem}<br><img width="360" src="{p.name}"></a></p>'
            for p in sorted(out.glob("*.png"))), encoding="utf8")
