"""Optional headless integration test. Build dist first and install Playwright for Python."""
import sys
import tempfile
import threading
from datetime import datetime, timedelta
from pathlib import Path

from playwright.sync_api import sync_playwright, expect

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "server"))
import calendar_store as store
import duallog_sync_server as api

OUT = ROOT / ".local" / "reactions-qa"
PASSWORD = "isolated-demo-only"


def seed(data):
    with store.transaction(data / "calendar.sqlite3") as db:
        def account(email, name):
            auth = store.authenticate(db, dict(email=email + "@example.test",
                                               displayName=name, password=PASSWORD), True)
            return store.session(db, auth["sessionToken"])

        a, b = account("sky", "小晴"), account("ocean", "阿澈")
        store.join(db, b, store.make_invite(db, a, {})["code"])
        day = datetime.now().replace(hour=0, minute=0, second=0, microsecond=0)

        def at(m):
            return int((day + timedelta(minutes=m)).timestamp() * 1000)

        def plan(owner, key, title, start, length, cat="study", **extra):
            store.save(db, key, owner["id"], dict(kind="plan", start=at(start),
                       end=at(start + length), title=title, cat=cat, **extra))

        plan(a, "reading", "读书会 · 整理笔记", 540, 75)
        plan(a, "break", "泡一杯茶", 615, 10, "life")
        plan(a, "walking", "午间散步", 720, 45, "health")
        plan(b, "draft", "整理照片", 520, 55, "work")
        plan(b, "call", "视频通话", 680, 30, "social")
        plan(b, "shared", "一起看展", 840, 60, "life", guest=a["id"], answer="accepted")
        plan(b, "night", "夜读", 1400, 70, "rest")
        for i in range(5):
            plan(b, "busy-" + str(i), "备选活动 " + str(i), 765 + i, 45, "study")
        for key, hidden in (("piano", False), ("private", True)):
            store.save(db, key, b["id"], dict(kind="log", title="练琴 · 和弦练习",
                       cat="rest", ranges=[[at(590), at(660)]], hidden=hidden, note="private"))


def login(browser, url, email, theme, width=1440, size="standard", touch=False):
    context = browser.new_context(viewport={"width": width, "height": 844 if touch else 900},
                                  has_touch=touch, is_mobile=touch, locale="zh-CN")
    page = context.new_page()
    page.set_default_timeout(6500)
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.goto(url)
    prefs(page, theme, size)
    page.locator(".my-head button.avatar-button").click()
    page.locator('[aria-label="邮箱"]').fill(email + "@example.test")
    page.locator('[aria-label="密码"]').fill(PASSWORD)
    page.locator("form button.primary").click()
    expect(page.locator("dialog.sheet")).to_have_count(0)
    expect(page.locator(".their-track .reaction-trigger").first).to_be_attached()
    return page


def prefs(page, theme, size, period="day"):
    page.evaluate("(prefs) => localStorage.setItem('duallog-view-2', JSON.stringify(prefs))",
                  dict(theme=theme, textSize=size, height=108, period=period))
    page.reload()


def center(card):
    card.evaluate("e => e.scrollIntoView({block:'center',behavior:'instant'})")
    card.page.wait_for_timeout(180)


def shot(page, name):
    page.wait_for_timeout(230)
    issues = page.evaluate("""() => {
      const out = []
      for (const node of document.querySelectorAll('.reaction-palette,.reaction-quick,.reaction-more')) {
        const rect = node.getBoundingClientRect()
        if (rect.x < -1 || rect.right > innerWidth + 1 || rect.y < -1 || rect.bottom > innerHeight + 1
            || node.scrollWidth > node.clientWidth+1) out.push(node.className)
      }
      for (const slot of document.querySelectorAll('.reaction-trigger,.reaction-received')) {
        const r = slot.getBoundingClientRect()
        const b = slot.parentElement.getBoundingClientRect()
        if (r.right > b.right+1 || r.bottom > b.bottom+1 || r.left < b.left-1) out.push('bounds')
        for (const text of slot.previousElementSibling.querySelectorAll('strong, b, .card-heading small, .agenda-time')) {
          const t = text.getBoundingClientRect()
          if (t.right > r.left+1 && t.top < r.bottom && t.bottom > r.top)
            out.push([text.textContent, t.right-r.left, r.bottom-t.top, getComputedStyle(text).display])
        }
      }
      return out
    }""")
    page.screenshot(path=OUT / (name + ".png"))
    assert not issues, (name, issues)


def host(page, key, lane=".their-track"):
    return page.locator(lane + ' [data-block="' + key + '"]').first.locator("..")


def option(page, emoji):
    return page.locator('.reaction-palette [data-emoji="' + emoji + '"]').locator("..")


def state(card, emoji, own=False):
    badge = card.locator(".reaction-received" if own else ".reaction-trigger")
    expect(badge.locator("[data-emoji]")).to_have_attribute("data-emoji", emoji)


def exercise(browser, url):
    a = login(browser, url, "sky", "dark")
    b = login(browser, url, "ocean", "light")
    card = host(a, "piano")
    own = host(b, "piano", ".my-track")
    trigger = card.locator(".reaction-trigger")
    menu = a.locator(".reaction-palette")
    center(card)
    center(own)
    expect(a.locator('[data-block="private"]')).to_have_count(0)
    card.hover()
    initial_box = card.bounding_box()
    shot(a, "01-hover")
    trigger.click()
    option(a, "🩷").hover()
    shot(a, "02-open-dark")
    option(a, "👍").click()
    expect(menu).to_have_count(0)
    state(card, "👍")
    state(own, "👍", True)
    assert card.bounding_box() == initial_box
    a.mouse.move(10, 20)
    shot(a, "03-badge-dark")
    shot(b, "04-received-light")
    expect(own.locator(".reaction-trigger")).to_have_count(0)
    own.locator(".time-block").click()
    expect(b.locator(".reaction-detail")).to_contain_text("小晴")
    expect(b.locator("button.reaction-detail")).to_have_count(0)
    shot(b, "05-received-detail")
    b.keyboard.press("Escape")
    trigger.focus()
    a.keyboard.press("Enter")
    expect(option(a, "👍")).to_be_focused()
    a.keyboard.press("ArrowRight")
    expect(option(a, "👎")).to_be_focused()
    shot(a, "20-keyboard")
    a.keyboard.press("Escape")
    expect(trigger).to_be_focused()
    trigger.click()
    a.locator('[aria-label="更多表情"]').click()
    shot(a, "06-more")
    option(a, "🎉").click()
    state(own, "🎉", True)
    a.reload()
    b.reload()
    state(card, "🎉")
    state(own, "🎉", True)
    center(card)
    trigger.click()
    option(a, "🎉").click()
    expect(own.locator(".reaction-received")).to_have_count(0)
    trigger.click()
    a.mouse.click(800, 270)
    expect(menu).to_have_count(0)
    card.hover()
    trigger.click()
    a.mouse.wheel(0, 150)
    expect(menu).to_have_count(0)
    a.context.set_offline(True)
    center(card)
    card.hover()
    trigger.click()
    option(a, "✔️").click()
    expect(trigger).to_have_attribute("data-pending", "true")
    shot(a, "07-queued")
    a.context.set_offline(False)
    state(own, "✔️", True)
    expect(trigger).to_have_attribute("data-pending", "false")
    group = a.locator(".their-track .bundle")
    center(group)
    group.click()
    group_item = a.locator(".reaction-group").first
    group_item.hover()
    group_item.locator(".reaction-trigger").click()
    shot(a, "16-overlap")
    a.locator('[aria-label="更多表情"]').click()
    option(a, "💡").click()
    state(group_item, "💡")
    a.keyboard.press("Escape")
    shared = host(a, "shared", ".my-track")
    center(shared)
    shared.hover()
    shared.locator(".reaction-trigger").click()
    a.locator('[aria-label="更多表情"]').click()
    option(a, "🤝").click()
    state(host(a, "shared"), "🤝")
    state(host(b, "shared", ".my-track"), "🤝", True)
    shot(a, "17-shared")
    night = host(a, "night")
    center(night)
    night.hover()
    night.locator(".reaction-trigger").click()
    a.locator('[aria-label="更多表情"]').click()
    option(a, "🌹").click()
    state(host(b, "night", ".my-track"), "🌹", True)
    night.locator(".reaction-trigger").click()
    shot(a, "18-bottom")
    a.get_by_role("button", name="后一天").click()
    expect(menu).to_have_count(0)
    expect(night.locator(".time-block")).to_have_attribute("aria-label", "夜读，计划，00:00 – 00:30")
    center(night)
    state(night, "🌹")
    night.locator(".reaction-trigger").click()
    shot(a, "19-overnight")
    prefs(a, "light", "extra-large", "week")
    week = host(a, "piano", ".peer-lane")
    center(week)
    week.hover()
    week.locator(".reaction-trigger").click()
    shot(a, "08-week-large")
    option(a, "‼️").click()
    state(own, "‼️", True)
    a.context.close()

    phone = login(browser, url, "sky", "light", 390, "standard", True)
    phone_card = host(phone, "piano")
    center(phone_card)
    phone_card.locator(".reaction-trigger").tap()
    shot(phone, "09-phone-open")
    option(phone, "👍").tap()
    state(own, "👍", True)
    shot(phone, "10-phone-badge")
    cdp = phone.context.new_cdp_session(phone)
    bounds = phone_card.bounding_box()
    x = bounds["x"] + 33
    y = bounds["y"] + 24
    def touch(kind, dy=0):
        cdp.send("Input.dispatchTouchEvent", dict(type=kind, touchPoints=(
            [] if kind == "touchEnd" else [dict(x=x, y=y+dy)])))
    touch("touchStart")
    phone.wait_for_timeout(500)
    touch("touchEnd")
    expect(phone.locator(".reaction-palette")).to_be_visible()
    expect(phone.locator("dialog.sheet")).to_have_count(0)
    shot(phone, "11-phone-hold")
    phone.keyboard.press("Escape")
    touch("touchStart")
    touch("touchMove", -65)
    phone.wait_for_timeout(420)
    touch("touchEnd")
    expect(phone.locator(".reaction-palette,dialog.sheet")).to_have_count(0)
    center(phone_card)
    phone_card.locator(".time-block").tap()
    phone.locator("button.reaction-detail").tap()
    shot(phone, "12-phone-detail")
    phone.keyboard.press("Escape")
    expect(phone.locator("dialog.sheet")).to_be_visible()
    phone.keyboard.press("Escape")
    phone.set_viewport_size({"width": 320, "height": 680})
    prefs(phone, "dark", "extra-large")
    center(phone_card)
    phone_card.locator(".reaction-trigger").tap()
    phone.locator('[aria-label="更多表情"]').tap()
    shot(phone, "13-phone-narrow")
    option(phone, "🔥").tap()
    state(own, "🔥", True)
    prefs(phone, "light", "large", "week")
    compact = phone.locator('.agenda-line[data-item="piano"]').first.locator("..")
    center(compact)
    compact.locator(".reaction-trigger").tap()
    shot(phone, "14-phone-week")
    phone.keyboard.press("Escape")
    prefs(b, "light", "small")
    short = host(b, "break")
    center(short)
    short.hover()
    short.locator(".reaction-trigger").click()
    option(b, "🩷").click()
    state(short, "🩷")
    shot(b, "15-short-small")
    expect(phone.locator('[data-item="break"] + .reaction-received')).to_be_visible()
    phone.context.close()
    b.context.close()
    assert not errors, errors


def cold_start(browser, url):
    a = login(browser, url, "sky", "light")
    b = login(browser, url, "ocean", "dark")
    card = host(a, "piano")
    state(card, "🔥")
    state(host(a, "break", ".my-track"), "🩷", True)
    state(host(b, "piano", ".my-track"), "🔥", True)
    center(card)
    a.context.set_offline(True)
    card.locator(".reaction-trigger").click()
    option(a, "😂").click()
    expect(card.locator(".reaction-trigger")).to_have_attribute("data-pending", "true")
    b.locator(".my-head button.avatar-button").click()
    b.get_by_role("button", name="管理配对").click()
    b.get_by_role("button", name="确认解除配对").click()
    expect(b.locator(".their-track, .reaction-trigger, .reaction-received")).to_have_count(0)
    a.context.set_offline(False)
    expect(a.locator(".their-track, .reaction-trigger, .reaction-received")).to_have_count(0)
    a.reload()
    expect(a.locator(".my-head .invite")).to_be_visible()
    expect(a.locator(".reaction-host")).to_have_count(0)
    assert not errors, errors


if __name__ == "__main__":
    errors = []
    OUT.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp, sync_playwright() as pw:
        channel = None if Path(pw.chromium.executable_path).exists() else "chrome"
        for restart in (False, True):
            with api.make_server("127.0.0.1", 0, Path(tmp), ROOT / "dist") as httpd:
                threading.Thread(target=httpd.serve_forever, daemon=True).start()
                url = f"http://127.0.0.1:{httpd.server_port}"
                try:
                    with pw.chromium.launch(headless=True, channel=channel) as browser:
                        if not restart:
                            seed(Path(tmp))
                            exercise(browser, url)
                        else:
                            cold_start(browser, url)
                finally:
                    httpd.shutdown()
        print("Headless two-client checks and cold restart passed.", OUT)
