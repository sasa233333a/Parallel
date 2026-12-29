"""Headless browser regression on exactly the local files embedded in both targets."""
import argparse
import json
import re
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
URL = (ROOT / "ios/Native/Web/index.html").as_uri() + "#preview"
OUT = ROOT / ".local/browser"
SHOTS = []
ERRORS = []
# Insets are synthetic. The simulator separately exercises real WebKit safe areas.
CASES = {
    "phone": (390, 844, 59, 34, 0, "light", 1),
    "narrow": (320, 568, 20, 0, 0, "dark", 1.32),
    "landscape": (844, 390, 0, 21, 47, "light", 1),
    "tablet": (834, 1194, 24, 20, 0, "dark", 1.12),
    "wide": (1194, 834, 24, 20, 0, "light", 1),
    "split": (507, 820, 24, 20, 0, "light", 1.16),
    "desktop": (1440, 920, 0, 0, 0, "dark", 1),
}


def snap(page, case, name):
    page.evaluate("() => document.fonts.ready")
    page.wait_for_timeout(360)
    geometry = page.evaluate("""() => {
      const root = document.documentElement
      const dims = e => {
        const {left,top,width,height,right,bottom} = e.getBoundingClientRect()
        return [left,top,width,height,right,bottom].map(Math.round)
      }
      const report = { viewport:[innerWidth,innerHeight], theme:root.dataset.theme,
                       mode:document.querySelector('.app').className, bounds:{}, errors:[] }
      for (const selector of ['.toolbar','.tabs','.bottom','.timer-panel','.timer-buttons',
           '.timer-title','.sidebar','.right','.stage','.pad-rail','.sheet[open]','.picker-menu[open]',
           '.calendar-settings','.day-scroll','.week-strip','.review-scroll','.page-content','.sheet-body',
           '.sheet-editor-scroll','.sheet-editor-scroll ~ .form-actions']) {
        const el = document.querySelector(selector)
        if (!el || !el.clientWidth) continue
        const rect = dims(el)
        report.bounds[selector]=rect
        const scrollChild=selector==='.calendar-settings' && el.closest('.sheet-body')?.scrollHeight>0
        if (rect[0]<-1 || rect[4]>innerWidth+1 || (!scrollChild && (rect[1]<-1 || rect[5]>innerHeight+1)))
          report.errors.push('outside '+selector+': '+rect)
        // The right-hand artwork sits beside the button group. Its boundary
        // is the entire timer panel. Check both edges and every active action.
        const art=selector==='.timer-buttons' && el.querySelector(':scope > .timer-companion')
        if (art) {
          const box=dims(art), panel=dims(el.closest('.timer-panel'))
          if (box[2]<1 || box[0]<panel[0]-1 || box[4]>panel[4]+1 || box[1]<panel[1]-1 || box[5]>panel[5]+1)
            report.errors.push('art outside panel '+box)
          for (const button of el.querySelectorAll('button:not([aria-hidden="true"])')) {
            const b=dims(button)
            if (b[0]<rect[0]-1 || b[4]>rect[4]+1 || (box[0]<b[4] && b[0]<box[4] && box[1]<b[5] && b[1]<box[5]))
              report.errors.push('timer control collision '+b)
          }
        } else if (el.scrollWidth>el.clientWidth+2) report.errors.push('overflow '+selector+' '+(el.scrollWidth-el.clientWidth))
      }
      for(const el of document.querySelectorAll('.calendar-toolbar button,.timer-buttons button,.tabs button')) {
        if(!el.offsetWidth || el.getAttribute('aria-hidden')==='true') continue
        const r=dims(el)
        if(r[0]<0 || r[4]>innerWidth || r[5]>innerHeight+1) report.errors.push('button '+el.className+' '+r)
      }
      const dock=report.bounds['.bottom']
      const safe=parseFloat(getComputedStyle(root).getPropertyValue('--safe-b'))
      if(dock && dock[5]>innerHeight-safe+1) report.errors.push('unsafe dock')
      const stage=report.bounds['.stage']
      if(stage[1]+1<parseFloat(getComputedStyle(root).getPropertyValue('--safe-t'))) report.errors.push('unsafe top')
      if (document.body.scrollWidth>innerWidth || root.scrollWidth>innerWidth) report.errors.push('page width')
      report.rows = [...document.querySelectorAll('.pilot-time-row')].map(row => {
        const fields = [...row.querySelectorAll('.pilot-field')]
        const parts = [row.querySelector('.pilot-caption'), ...fields, ...row.querySelectorAll('.pilot-value')]
        const centers = parts.map(e => e.getBoundingClientRect()).map(r => r.y + r.height / 2)
        const drift = Math.max(...centers) - Math.min(...centers)
        const heights = fields.map(e => e.getBoundingClientRect().height)
        if (drift > 1 || heights[0] !== heights[1] || heights[0] < (root.dataset.mac ? 40 : 44))
          report.errors.push('date row alignment')
        for (const e of fields) {
          const field = e.querySelector('input'), display = e.querySelector('.pilot-value')
          const r = e.getBoundingClientRect(), v = display.getBoundingClientRect()
          if (display.textContent !== field.value.replaceAll('-', '/') ||
              Math.abs(v.left - r.left - (r.right - v.right)) > 1 || v.width > r.width - 6 ||
              !field.getAttribute('aria-label') || field.offsetWidth < e.offsetWidth - 1)
            report.errors.push('date/time presentation ' + field.type)
        }
        return {heights, drift}
      })
      const action = document.querySelector('.sheet-editor-scroll ~ .form-actions button[type=submit]')
      if (action) {
        const r = action.getBoundingClientRect()
        if (!action.contains(document.elementFromPoint(r.x + r.width/2, r.y + r.height/2)))
          report.errors.push('covered submit')
      }
      if (root.dataset.mac) {
        const logo = document.querySelector('.brand img')
        if (logo && logo.offsetWidth && logo.getBoundingClientRect().left < 89) report.errors.push('Mac controls')
        if (document.querySelector('.toolbar').getBoundingClientRect().top > 1) report.errors.push('detached toolbar')
      }
      if (document.querySelector('.warning,.problem')) report.errors.push('unexpected warning')
      return report
    }""")
    filename = f"{case}-{name}.png"
    page.screenshot(path=OUT / filename, animations="disabled")
    SHOTS.append({"file": filename, **geometry})
    if geometry["errors"]:
        print(filename, geometry["errors"], flush=True)
        ERRORS.extend([filename + " " + message for message in geometry["errors"]])


def open_calendar(context, case):
    _, _, top, bottom, side, _, scale = CASES[case]
    page = context.new_page()
    page.set_default_timeout(6000)
    page.on("pageerror", lambda e: ERRORS.append(str(e)))
    page.on("request", lambda req: ERRORS.append("Unexpected request " + req.url)
            if not req.url.startswith("file:") else None)
    page.on("console", lambda msg: ERRORS.append(msg.text) if msg.type == "error" else None)
    page.goto(URL)
    expect(page.locator(".app")).to_be_visible()
    page.evaluate("""([t,b,s,scale,mac])=>{
      const root=document.documentElement
      for(const [key,n] of Object.entries({'safe-t':t,'safe-b':b,'left':s,'right-inset':s}))
        root.style.setProperty('--'+key,n+'px')
      root.style.setProperty('--ios-scale',String(scale))
      if(mac) root.dataset.mac='true'
    }""", [top, bottom, side, scale, case == "desktop"])
    return page


def press(page, name):
    control = page.get_by_role("button", name=name, exact=True)
    if not page.evaluate("document.documentElement.dataset.mac"):
        control.tap()
    else:
        control.click()


def journey(context, case):
    page = open_calendar(context, case)
    compact = page.locator(".tabs").count() > 0
    snap(page, case, "01-day")
    if case == "desktop":
        page.keyboard.press("ArrowRight")
        page.keyboard.press("n")
    else:
        press(page, "后一天")
        press(page, "新建日程")
    field = page.get_by_label("名称", exact=True)
    field.fill("准备读书会")
    snap(page, case, "02-create")
    if case in ("phone", "narrow", "tablet", "landscape"):
        keyboard = {"narrow": 245, "landscape": 205}.get(case, 320)
        page.evaluate("""n=>{
          document.documentElement.toggleAttribute('data-keyboard',true)
          document.documentElement.style.setProperty('--ios-keyboard',n+'px')
        }""", keyboard)
        page.locator(".title-input").evaluate("e=>e.scrollIntoView({block:'nearest'})")
        snap(page, case, "03-keyboard")
        assert page.locator(".sheet").evaluate("e=>e.getBoundingClientRect().bottom") <= page.viewport_size["height"] - keyboard + 1
        action = page.locator(".sheet .form-actions button[type=submit]").bounding_box()
        assert action["y"] + action["height"] <= page.viewport_size["height"] - keyboard + 1
        for name in ("名称", "开始日期", "开始时间", "结束日期", "结束时间", "备注"):
            control = page.get_by_label(name, exact=True)
            assert control.evaluate("""e=>{
              e.scrollIntoView({block:'center',behavior:'instant'})
              const r=e.getBoundingClientRect()
              return e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
            }"""), name
        snap(page, case, "03-scroll")
        page.evaluate("""()=>{
          document.documentElement.style.removeProperty('--ios-keyboard')
          document.documentElement.removeAttribute('data-keyboard')
        }""")
        snap(page, case, "03-closed")
    if case == "desktop":
        for width, height in [(1230,677), (840,680), (620,550), (1440,920)]:
            page.set_viewport_size({"width":width, "height":height})
            snap(page, case, f"editor-{width}")
    press(page, "添加")
    first = page.locator('.time-block[aria-label^="准备读书会，"]')
    expect(first).to_be_visible()
    first.click()
    title = "读书会 · 周末阅读与讨论 " + "LongTitle" * 9
    page.get_by_label("名称", exact=True).fill(title)
    page.get_by_label("备注", exact=True).fill("先整理讨论提纲，再准备问题。" * 12)
    press(page, "保存")
    revised = page.locator('.time-block[aria-label^="读书会"]')
    expect(revised).to_have_attribute("aria-label", re.compile("^" + re.escape(title)))
    snap(page, case, "04-long-title")
    press(page, "今天")
    expect(revised).to_have_count(0)
    skin = "bear" if case in ("phone", "desktop", "landscape") else "capoo"
    press(page, "日历显示")
    expect(page.locator('.skin-choices input[value="classic"]')).to_be_checked()
    page.locator('.skin-choices input[value="' + skin + '"]').check()
    snap(page, case, "skin")
    press(page, "关闭")
    expect(page.locator(".timer-panel")).to_have_attribute("data-skin", skin)
    press(page, "开始计时")
    expect(page.locator(".timer-panel.running")).to_be_visible()
    page.wait_for_timeout(1100)
    expect(page.locator(".activity")).to_have_attribute("aria-label", re.compile("计时中 .*秒"))
    snap(page, case, "05-running")
    press(page, "暂停")
    expect(page.locator('.timer-play[aria-label="继续"]')).to_be_visible()
    snap(page, case, "06-paused")
    page.close()
    page = open_calendar(context, case)
    expect(page.locator(".timer-panel")).to_have_attribute("data-skin", skin)
    press(page, "继续")
    page.wait_for_timeout(1150)
    press(page, "完成并记录")
    expect(page.locator(".time-summary")).to_be_visible()
    if page.get_by_role("button", name="其他事项", exact=True).count():
        press(page, "其他事项")
    page.get_by_label("实际事项").fill("整理讨论提纲")
    snap(page, case, "07-save")
    press(page, "保存记录")
    expect(page.locator('.timer-play[aria-label="开始计时"]')).to_be_visible()
    expect(page.locator('.timer-companion[data-pose="saved"]')).to_be_attached()
    if compact:
        press(page, "复盘")
    expect(page.get_by_text("今日复盘", exact=True)).to_be_visible()
    expect(page.locator(".record-total strong")).not_to_have_text("0分")
    page.locator(".journal textarea").fill("已完成提纲，明天整理问题。")
    page.locator(".journal textarea").blur()
    snap(page, case, "08-review")
    page.close()
    page = open_calendar(context, case)
    if compact:
        press(page, "复盘")
    expect(page.locator(".journal textarea")).to_have_value("已完成提纲，明天整理问题。")
    if compact:
        press(page, "日程")
    expect(page.locator('.time-block[aria-label^="整理讨论提纲"]').first).to_be_attached()
    press(page, "后一天")
    expect(page.locator('.time-block[aria-label^="读书会"]')).to_be_visible()
    press(page, "今天")
    press(page, "日历显示")
    snap(page, case, "09-settings")
    page.locator(".appearance .picker-button").click()
    snap(page, case, "10-menu")
    page.get_by_role("option", name="深色" if CASES[case][5] == "light" else "浅色", exact=True).click()
    press(page, "关闭")
    for period in ("周", "月", "年", "日"):
        press(page, period + "视图")
        snap(page, case, {"周": "11-week", "月": "12-month", "年": "13-year", "日": "14-restored"}[period])
    if case == "tablet":
        for width, height in [(1194, 834), (700, 834), (507, 834), (834, 1194)]:
            page.set_viewport_size({"width": width, "height": height})
            snap(page, case, f"resize-{width}")
        expect(page.locator(".ios-calendar")).to_be_visible()
    if case in ("phone", "tablet", "desktop"):
        page.locator(".day-scroll").evaluate("e=>e.scrollTop=e.scrollHeight")
        snap(page, case, "15-midnight")
        end = page.locator(".end-day").bounding_box()
        dock = page.locator(".bottom").bounding_box() if page.locator(".bottom").count() else None
        assert end["y"] + end["height"] <= (dock["y"] if dock else page.viewport_size["height"]) + 1
        page.locator(".date-button").click()
        snap(page, case, "16-date")
        press(page, "关闭")
        press(page, "日历显示")
        press(page, "管理标签")
        snap(page, case, "17-labels")
        page.keyboard.press("Escape")
        page.keyboard.press("Escape")
        expect(page.locator(".sheet[open]")).to_have_count(0)
        if compact:
            press(page, "待办")
        press(page, "添加待办")
        page.get_by_label("名称", exact=True).fill("明天整理读书笔记")
        press(page, "添加")
        expect(page.get_by_text("明天整理读书笔记", exact=True)).to_be_visible()
        snap(page, case, "18-tasks")
        press(page, "关联事项并开始计时")
        snap(page, case, "19-timer-link")
        press(page, "关闭")
        if compact:
            press(page, "日程")
        page.locator(".my-head .avatar-button").click()
        expect(page.locator("dialog").get_by_text("未启用", exact=True)).to_be_visible()
        snap(page, case, "20-local")
        press(page, "关闭")
    saved = page.evaluate("JSON.parse(localStorage.getItem('parallel-ios-preview-1')).rows.map(r=>r.value)")
    assert len([v for v in saved if v["kind"] == "plan" and v["title"] == title]) == 1
    assert any(v["kind"] == "log" and len(v["ranges"]) == 2 for v in saved)
    assert not any(v["kind"] == "timer" for v in saved)
    print(case, "passed", flush=True)


def cold_launch(pw, channel):
    # Fresh browser processes share only a simulated reply port. The file URL
    # has no preview switch, so this covers the native path in the JS adapter.
    snapshot = None
    def message(body):
        nonlocal snapshot
        if body["op"] == "read":
            return snapshot
        assert body["op"] == "write"
        snapshot = body["value"]
        return True
    for launch in (1, 2):
        browser = pw.chromium.launch(channel=channel, headless=True, args=["--disable-background-networking"])
        try:
            page = browser.new_page(offline=True, viewport={"width": 390, "height": 844})
            page.expose_function("store", message)
            page.add_init_script("window.webkit={messageHandlers:{storage:{postMessage:window.store}}}")
            page.goto(URL.split("#")[0])
            expect(page.locator(".app")).to_be_visible()
            expect(page.locator(".warning")).to_have_count(0)
            if launch == 1:
                page.locator(".timer-play").click()
                expect(page.locator(".running")).to_be_visible()
                page.locator(".timer-play").click()
            expect(page.locator('.timer-play[aria-label="继续"]')).to_be_visible()
            assert any(r["value"]["kind"] == "timer" and r["value"]["since"] is None
                       for r in json.loads(snapshot)["rows"])
            assert not page.evaluate("localStorage.getItem('parallel-ios-preview-1')")
        finally:
            browser.close()
    print("Process restart with simulated storage port passed", flush=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--cases", nargs="+", default=list(CASES))
    parser.add_argument("--channel", default="chrome", help="Installed Playwright Chromium channel")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        cold_launch(pw, args.channel)
        browser = pw.chromium.launch(channel=args.channel, headless=True, args=["--disable-background-networking"])
        try:
            for case in args.cases:
                width, height, _, _, _, color, _ = CASES[case]
                context = browser.new_context(viewport={"width": width, "height": height}, locale="zh-CN",
                    offline=True, is_mobile=case != "desktop", has_touch=case != "desktop",
                    reduced_motion="reduce" if case in ("tablet", "narrow") else "no-preference",
                    color_scheme=color, device_scale_factor=2)
                try:
                    journey(context, case)
                except Exception as exc:
                    ERRORS.append(f"{case} {str(exc)[:450]}")
                    print(ERRORS[-1], flush=True)
                    if context.pages:
                        context.pages[-1].screenshot(path=OUT / (case + "-error.png"))
                finally:
                    context.close()
        finally:
            browser.close()
        print(len(SHOTS), "screenshots", len(ERRORS), "failures", flush=True)
        (OUT / "measurements.json").write_text(json.dumps({"shots": SHOTS, "errors": ERRORS},
                                                         ensure_ascii=False, indent=2), encoding="utf-8")
        if ERRORS:
            raise SystemExit(1)


if __name__ == "__main__":
    main()
