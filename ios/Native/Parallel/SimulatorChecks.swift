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
                    try await perform("13-alt-portrait")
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
        }
        await pause(420)
        get('.toast [aria-label="关闭提示"]')?.click()
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        await pause(600)
        if (get('.warning,.problem') || document.documentElement.scrollWidth > innerWidth + 1)
          throw Error('Unexpected overflow or warning at ' + step)
        return document.documentElement.dataset.theme + ' ' + get('.app').className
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
