#if targetEnvironment(simulator) && CALENDAR_CHECKS
import UIKit
import WebKit

// Built only on a disposable Simulator when accept.py explicitly enables checks.
// The harness drives the same forms and timers as the app. It has no access to
// the storage bridge or model. The host verifies each persisted snapshot separately.
@MainActor
struct SimulatorChecks {
    let browser: WKWebView
    private var marker: URL {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("check.json")
    }

    func start() {
        guard let phase = CommandLine.arguments.first(where: { ["-first", "-resume", "-restart", "-alternate"].contains($0) }) else { return }
        Task { @MainActor in
            do {
                switch phase {
                case "-first":
                    for step in ["01-portrait", "02-add", "03-edit", "04-tomorrow", "05-running", "06-paused"] {
                        try await perform(step)
                    }
                case "-resume":
                    for step in ["07-finish", "08-review"] { try await perform(step) }
                case "-restart":
                    try await perform("09-restored-review")
                    try await perform("10-restored-plan")
                default:
                    for step in ["13-alt-portrait", "20-cross-plan", "21-reopen-plan",
                                 "22-cross-actual", "23-reopen-actual", "24-saved-actual"] {
                        try await perform(step)
                    }
                }
                try signal("complete")
            } catch {
                let exception = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
                try? signal("failure", exception ?? error.localizedDescription)
            }
        }
    }

    func signal(_ step: String, _ message: String = "") throws {
        let data: [String: Any] = ["step": step, "message": message,
            "width": browser.bounds.width, "height": browser.bounds.height,
            "top": browser.safeAreaInsets.top, "bottom": browser.safeAreaInsets.bottom]
        try JSONSerialization.data(withJSONObject: data).write(to: marker, options: .atomic)
    }

    enum Failure: Error { case hostTimeout }

    func perform(_ step: String) async throws {
        let source = #"""
        const get = selector => document.querySelector(selector)
        const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
        const wait = async (label, read) => {
          for (let i = 0; i < 360; i++) {
            if (get('.warning,.problem')) throw new Error('Storage warning at ' + label)
            const value = read()
            if (value) return value
            await pause(60)
          }
          throw new Error('Missing ' + label)
        }
        const find = selector => wait(selector, () => get(selector))
        const click = async selector => (await find(selector)).click()
        const type = async (selector, value) => {
          const field = await find(selector)
          field.focus()
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value)
          field.dispatchEvent(new Event('input', {bubbles:true}))
          await pause(280)
          field.blur()
        }
        const save = async () => {
          await click('.sheet[open] button[type=submit]:enabled')
          await wait('saved', () => !get('dialog[open]'))
        }
        const tab = async name => {
          if (!get('.tabs')) return
          const control = [...document.querySelectorAll('.tabs button')].find(b => b.innerText.trim() === name)
          if (!control) throw Error('Missing tab ' + name)
          control.click()
          await pause(300)
        }
        const title = '.sheet .title-input'
        const note = '.journal textarea'
        const revised = '.time-block[aria-label^="周末阅读计划，"]'
        const next = '[aria-label="后一天"]'
        const home = '.date-controls .today'
        const resume = '.timer-play[aria-label="继续"]:enabled'
        const play = '.timer-play[aria-label="开始计时"]:enabled'
        const journal = '整理了阅读笔记，明天继续。'
        const record = '.time-block[aria-label^="整理阅读笔记，"]'
        const current = () => get('.my-track')?.dataset.taskDay
        const native = name => '.sheet .times input[aria-label="' + name + '"]'
        const controls = ['开始日期', '开始时间', '结束日期', '结束时间']
        const planName = '跨日阅读'
        const actualName = '跨日笔记'
        const card = name => '.time-block[aria-label^="' + name + '，"]'
        const values = (actual, edited) => {
          const year = new Date().getFullYear() + (actual ? -2 : 2)
          return [year + '-12-30', actual ? '23:20' : '23:10', year + '-12-31',
            actual ? (edited ? '00:50' : '00:45') : (edited ? '00:40' : '00:35')]
        }
        // Exercise the existing HTML inputs and React event handlers; no model
        // or test storage shortcut. XCTest separately taps the system pickers.
        const selectValue = async (name, value) => {
          const input = await find(native(name))
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value)
          input.dispatchEvent(new Event('input', {bubbles: true}))
          input.dispatchEvent(new Event('change', {bubbles: true}))
          await pause(160)
        }
        let evidence = ''
        const verifyFields = async (actual, edited) => {
          const expected = values(actual, edited)
          for (const [i, name] of controls.entries()) {
            const field = await find(native(name))
            const visible = field.closest('.pilot-field').querySelector('.pilot-value')
            if (!field.validity.valid || field.value !== expected[i] ||
                visible.textContent.trim() !== expected[i].replaceAll('-', '/'))
              throw Error('Unexpected native or displayed value for ' + name)
          }
          const scroller = await find('.sheet-editor-scroll')
          for (const field of [...controls.map(name => get(native(name))), get('.sheet [aria-label="备注"]')]) {
            field.scrollIntoView({block:'center', behavior:'instant'})
            await pause(100)
            const rect = field.getBoundingClientRect()
            const box = scroller.getBoundingClientRect()
            if (rect.top < box.top - 1 || rect.bottom > box.bottom + 1)
              throw Error('Editor field out of reach: ' + field.getAttribute('aria-label'))
          }
          scroller.scrollTop = 0
          await pause(220)
          const rows = [...document.querySelectorAll('.sheet .pilot-time-row')]
          if (rows.length !== 2) throw Error('Expected both time rows')
          const deltas = rows.map(row => {
            const elements = ['.pilot-caption', '.pilot-field', '.pilot-value']
              .flatMap(selector => [...row.querySelectorAll(selector)])
            const centers = elements.map(el => {
              const rect = el.getBoundingClientRect()
              return (rect.top + rect.bottom) / 2
            })
            const fields = [...row.querySelectorAll('.pilot-field')]
            const heights = fields.map(el => el.getBoundingClientRect().height)
            const insets = fields.map(el => {
              const box = el.getBoundingClientRect()
              const text = el.querySelector('.pilot-value').getBoundingClientRect()
              const left = text.left - box.left, right = box.right - text.right
              if (Math.min(left, right) < 0 || Math.abs(left - right) > 2)
                throw Error('Date control text overflow or alignment: ' + [left, right])
              return [left, right]
            })
            const drift = Math.max(...centers) - Math.min(...centers)
            if (elements.length !== 5 || heights[0] !== heights[1] || drift > 1 ||
                row.scrollWidth > row.clientWidth + 1)
              throw Error('Date control alignment: ' + drift)
            return {height:heights[0], centerDelta:drift, insets}
          })
          evidence = ' ' + JSON.stringify({values:expected, rows:deltas})
        }
        const createSpan = async actual => {
          await click('.tools [aria-label="新建日程"]')
          await click('.sheet .segments button:' + (actual ? 'last-child' : 'first-child'))
          await type(title, actual ? actualName : planName)
          const expected = values(actual, false)
          for (const [i, name] of controls.entries()) await selectValue(name, expected[i])
          await verifyFields(actual, false)
        }
        const reopenSpan = async actual => {
          await save()
          await click(card(actual ? actualName : planName))
          await verifyFields(actual, false)
          await selectValue('结束时间', values(actual, true)[3])
          await verifyFields(actual, true)
        }
        await find('.app')
        if (location.protocol !== 'file:' || location.hash) throw Error('Expected bundled file')
        switch (step) {
          case '01-portrait': case '13-alt-portrait':
            await find('.my-track')
            await find(play)
            if (innerWidth >= 760) await find('.pad-rail .ios-calendar')
            else await find('.bottom')
            break
          case '02-add': {
            const day = current()
            await click(next)
            await wait('next day', () => current() && current() !== day)
            await click('.tools [aria-label="新建日程"]')
            await type(title,'阅读计划')
            break
          }
          case '03-edit':
            await save()
            await click('.time-block[aria-label^="阅读计划，"]')
            await type(title,'周末阅读计划')
            break
          case '04-tomorrow':
            await save()
            await find(revised)
            break
          case '05-running':
            await click(home)
            await wait('today', () => !get(revised) && current())
            await click('.tools [aria-label="日历显示"]')
            const skin = innerWidth < 600 ? 'capoo' : 'bear'
            await click('.skin-choices input[value="' + skin + '"]')
            await find('.timer-panel[data-skin="' + skin + '"]')
            await click('.sheet[open] [aria-label="关闭"]')
            await wait('settings dismissed', () => !get('dialog[open]'))
            await click(play)
            await find('.timer-panel.running')
            await pause(1200)
            break
          case '06-paused':
            await click('.timer-play[aria-label="暂停"]:enabled')
            await find(resume)
            break
          case '07-finish':
            await click(resume)
            await find('.timer-panel.running')
            await pause(1250)
            await click('.timer-stop:enabled')
            await find('.sheet[open] .time-summary')
            if (!get(title)) await click('.sheet .segments button:last-child')
            await type(title,'整理阅读笔记')
            break
          case '08-review':
            await save()
            await find(record)
            await find(play)
            await tab('复盘')
            await wait('review', () => { const total = get('.record-total strong')?.textContent; return total && total !== '0分' })
            await type(note,journal)
            break
          case '09-restored-review':
            await find(record)
            await find(play)
            await tab('复盘')
            await wait('restored review', () => get(note)?.value === journal)
            break
          case '10-restored-plan': {
            await tab('日程')
            const today = await wait('current day', current)
            await click(next)
            await wait('reopened tomorrow', () => current() && current() !== today)
            const plan = await find(revised)
            await wait('visible revised plan', () => {
              const rect = plan.getBoundingClientRect()
              return rect.left >= 0 && rect.right <= innerWidth + 1 && rect.top > 0 && rect.bottom <= innerHeight
            })
            await pause(1900)
            break
          }
          case '20-cross-plan':
            await createSpan(false)
            break
          case '21-reopen-plan':
            await reopenSpan(false)
            break
          case '22-cross-actual':
            await save()
            await find(card(planName))
            await createSpan(true)
            break
          case '23-reopen-actual':
            await reopenSpan(true)
            break
          case '24-saved-actual':
            await save()
            await find(card(actualName))
            await click(home)
            await find(record)
            break
        }
        await pause(420)
        get('.toast [aria-label="关闭提示"]')?.click()
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        await pause(600)
        if (get('.warning,.problem') || document.documentElement.scrollWidth > innerWidth + 1)
          throw Error('Unexpected overflow or warning at ' + step)
        return document.documentElement.dataset.theme + ' ' + get('.app').className + evidence
        """#
        let result: String = try await withCheckedThrowingContinuation { continuation in
            browser.callAsyncJavaScript(source, arguments: ["step": step], in: nil, in: .page) { result in
                continuation.resume(with: result.map { $0 as? String ?? "" })
            }
        }
        try signal(step, result)
        for _ in 0..<2700 {
            if !FileManager.default.fileExists(atPath: marker.path) { return }
            try await Task.sleep(nanoseconds: 100_000_000)
        }
        throw Failure.hostTimeout
    }
}
#endif
