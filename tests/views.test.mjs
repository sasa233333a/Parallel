import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import { createElement as h, act } from 'react'
import { agendaTarget, calendarData, monday, shortWeek, movePeriod } from '../src/calendar.ts'
import {
  layoutFor,
  yearContext,
  nextPage,
  pageStep,
  revealItem,
  holdDelay,
} from '../src/navigation.ts'
import { timeAt, offset, iso, slotDraft, daily, startTimer } from '../src/model.ts'
import { quickTimer, assignTimer } from '../src/quickTimer.ts'
import { makeLabels } from '../src/labels.ts'

// Run real React handlers against an in-memory DOM. Layout is verified separately in the browser.
const dom = new JSDOM('<main></main>', { url: 'http://localhost/' })
const { window } = dom
const document = window.document
Object.assign(globalThis, {
  window,
  document,
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    observe() {}
    disconnect() {}
  },
})
window.matchMedia = () => ({ matches: false })
window.HTMLElement.prototype.scrollTo = function ({ top }) {
  this.scrollTop = top
}
const { createRoot } = await import('react-dom/client')
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] },
  logLevel: 'error',
})
const { Context } = await vite.ssrLoadModule('/src/workspace.ts')
const { Timeline } = await vite.ssrLoadModule('/src/Timeline.tsx')
const { CalendarViews, PeriodReport } = await vite.ssrLoadModule('/src/CalendarViews.tsx')
const { CalendarSettings } = await vite.ssrLoadModule('/src/CalendarSettings.tsx')
const { Finish, Editor, HiddenRecords } = await vite.ssrLoadModule('/src/Editors.tsx')
window.HTMLDialogElement.prototype.showModal ||= function () {
  this.open = true
}
window.HTMLDialogElement.prototype.close ||= function () {
  this.open = false
}
const { WeekStrip, TimerControls, Tasks, Review } = await vite.ssrLoadModule('/src/Panels.tsx')
const { TimerLink } = await vite.ssrLoadModule('/src/TimerLink.tsx')
const { Conflicts } = await vite.ssrLoadModule('/src/Account.tsx')
const { UpdateRow } = await vite.ssrLoadModule('/src/UpdateRow.tsx')
const { ReleaseNotes } = await vite.ssrLoadModule('/src/ReleaseNotes.tsx')
const day = '2026-12-24'
const now = timeAt(day, 11 * 60)
const appointment = {
  id: 'mine',
  owner: 'me',
  rev: 1,
  value: {
    kind: 'plan',
    cat: 'study',
    title: '阅读',
    start: timeAt(day, 540),
    end: timeAt(day, 600),
  },
}
const theirs = {
  ...appointment,
  id: 'other',
  owner: 'partner',
  value: { ...appointment.value, title: '练琴', start: timeAt(day, 840), end: timeAt(day, 900) },
}
let root
afterEach(async () => {
  if (root) await act(async () => root.unmount())
  root = null
})
after(async () => {
  await vite.close()
  window.close()
})
const find = (selector) => {
  const el = document.querySelector(selector)
  assert.ok(el, 'missing ' + selector)
  return el
}
const all = (selector) => [...document.querySelectorAll(selector)]
async function mount(period, options = {}) {
  const { phone = true, entries = [appointment, theirs], date = day, extra = {} } = options
  const events = { turns: [], selected: [], zooms: [], panels: [], commits: [], notices: [] }
  const props = {
    phone,
    compact: phone,
    locate: { serial: 0 },
    turn: (...args) => events.turns.push(args),
  }
  const prefs = { theme: 'auto', textSize: 'standard', height: 60, plans: true, single: false, wake: 7, sleep: 23, period }
  const data = calendarData(
    entries,
    'me',
    period === 'week'
      ? monday(date)
      : period === 'year'
        ? date.slice(0, 4) + '-01-01'
        : date.slice(0, 7) + '-01',
    period,
    now,
    prefs,
  )
  const values = {
    planner: { now: () => now },
    goto: (...args) => events.selected.push(args),
    close: () => {},
    entries,
    day: date,
    today: day,
    me: 'me',
    other: 'partner',
    prefs,
    now,
    view: {
      status: 'online',
      session: { account: { displayName: '我' }, partner: { displayName: '搭档' } },
    },
    labels: makeLabels(entries, 'me'),
    filters: { rows: entries, choices: [] },
    open: (p) => events.panels.push(p),
    commit: async (...args) => events.commits.push(args),
    notify: (s) => events.notices.push(s),
    pickDay: (...args) => events.selected.push(args),
    zoom: (...args) => events.zooms.push(args),
    ...extra,
  }
  root = createRoot(find('main'))
  const view = options.link
    ? h(TimerLink, options.link)
    : options.update
      ? h(UpdateRow)
      : options.editor
        ? h(Editor, { panel: options.editor })
        : options.finish
          ? h(Finish, { original: options.finish, confirmDiscard: options.confirmDiscard })
          : options.strip
            ? h(WeekStrip)
            : options.timer
              ? h(TimerControls, { compact: options.compactTimer })
              : period === 'day'
                ? h(Timeline, props)
                : h(CalendarViews, { ...props, data })
  const report = period === 'day' ? h(Review) : h(PeriodReport, { data, locate: phone ? undefined : props.locate })
  const content = options.settings ? h(CalendarSettings)
    : options.hidden ? h(HiddenRecords)
      : options.conflicts ? h(Conflicts)
        : options.report ? report : view
  await act(async () =>
    root.render(h(Context.Provider, { value: values }, options.tasks && h(Tasks), content)),
  )
  return events
}
function dispatch(node, type, props = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true })
  for (const [k, v] of Object.entries(props)) Object.defineProperty(event, k, { value: v })
  return node.dispatchEvent(event)
}
const click = async (el) => act(async () => el.click())
const point = (clientX, clientY, identifier = 1) => ({ clientX, clientY, identifier })
const touch = (node, type, xy, more = []) =>
  dispatch(node, 'touch' + type, {
    touches: type === 'end' || type === 'cancel' ? [] : [xy, ...more],
    changedTouches: [xy],
  })
const down = (node, p) => {
  dispatch(node, 'pointerdown', { pointerType: 'touch', button: 0, isPrimary: true, ...p })
  touch(node, 'start', p)
}
const drag = async (node, start, end, hold = false) => {
  await act(async () => {
    down(node, start)
    if (hold) await new Promise((resolve) => setTimeout(resolve, holdDelay + 35))
  })
  await act(async () => {
    touch(node, 'move', end)
    touch(node, 'end', end)
  })
}
function setBounds(el, left, top, width, height) {
  el.getBoundingClientRect = () => ({
    left,
    right: left + width,
    top,
    bottom: top + height,
    width,
    height,
  })
}
function dayGrid() {
  setBounds(find('.day-scroll'), 0, 100, 390, 650)
  setBounds(find('.my-track'), 0, -250, 173, 1440)
  return find('.my-track')
}
function weekGrid() {
  setBounds(find('.week-canvas'), 0, 0, 764, 360)
  setBounds(find('.week-columns'), 0, -380, 700, 1440)
  return find('.week-columns')
}
test('phone landscape keeps compact navigation, narrow split panels use their own layout', () => {
  for (const [w, h, expected] of [
    [320, 568, 'phone'],
    [390, 844, 'phone'],
    [539, 390, 'phone'],
    [540, 320, 'pad'],
    [667, 375, 'pad'],
    [915, 412, 'pad'],
    [1024, 768, 'medium'],
    [1140, 700, 'full'],
  ])
    assert.equal(layoutFor(w, h), expected)
})
test('day swipe retains the viewed wall time through month and year turns', () => {
  const n = nextPage('2026-12-31', 'day', 1, 31, 1086)
  assert.deepEqual(n, { date: '2027-01-01', at: timeAt('2027-01-01', '18:06') })
  assert.equal(nextPage('2026-12-31', 'week', -1, 31, 420).at, timeAt(day, 420))
  assert.equal(yearContext(day, 'day', day), '')
  assert.equal(yearContext('2025-08-01', 'day', day), '2025年')
  assert.equal(yearContext('2027-01-01', 'week', day), '2026–2027年')
  assert.equal(shortWeek('2026-12-24'), '12/21–27')
  assert.equal(shortWeek('2026-11-30'), '11/30–12/6')
  assert.equal(shortWeek('2027-01-01'), '12/28–1/3')
  assert.equal(
    nextPage('2024-02-29', 'month', 1, 31, 440).date,
    movePeriod('2024-02-29', 'month', 1, 31),
  )
})
test('keep the selected date clear of the pinned weekday labels on a short screen', () => {
  assert.equal(revealItem(0, 220, 245, 44, 25), 69)
  assert.equal(revealItem(69, 220, 25, 44, 25), 0)
  assert.equal(revealItem(69, 220, 150, 44, 25), 69)
  assert.equal(pageStep(33, 1), 0)
  assert.equal(pageStep(50, 43), 0)
  assert.equal(pageStep(-65, 8), 1)
})
test('day horizontal swipe turns once, vertical scroll, pinch, edge back and cancel never open an editor', async () => {
  const seen = await mount('day')
  const grid = dayGrid()
  await drag(grid, point(145, 336), point(44, 346))
  await drag(grid, point(130, 320), point(58, 498))
  await drag(grid, point(5, 430), point(143, 431))
  await act(async () => {
    down(grid, point(142, 400))
    touch(grid, 'move', point(136, 410), [point(40, 470, 2)])
    touch(grid, 'end', point(30, 405))
    down(grid, point(144, 341))
    touch(grid, 'cancel', point(144, 341))
    touch(grid, 'end', point(32, 341))
  })
  assert.equal(seen.turns.length, 1)
  assert.equal(seen.turns[0][0], 1)
  assert.equal(seen.panels.length + seen.commits.length, 0)
})
test('a long press draws a 15-minute-snapped block, a normal vertical swipe is just a scroll', async () => {
  const seen = await mount('day')
  const grid = dayGrid()
  await drag(grid, point(105, 410), point(102, 473))
  assert.equal(seen.panels.length, 0)
  await drag(grid, point(105, 410), point(102, 473), true)
  assert.equal(seen.panels.length, 1)
  const { type, draft } = seen.panels[0]
  assert.equal(type, 'editor')
  assert.equal(draft.start, timeAt(day, 660))
  assert.equal(draft.end, timeAt(day, 720))
  assert.equal(seen.turns.length, 0)
})
test('long press a personal block, move and release without turning or opening an editor', async () => {
  const seen = await mount('day')
  dayGrid()
  const card = find('.my-track .time-block')
  await drag(card, point(147, 303), point(49, 333), true)
  assert.equal(seen.commits.length, 1)
  assert.equal(seen.commits[0][1].start, timeAt(day, 570))
  assert.equal(seen.commits[0][1].end, timeAt(day, 630))
  await act(async () => {
    dispatch(card, 'click', { detail: 1 })
  })
  assert.deepEqual(seen.panels, [])
  assert.deepEqual(seen.turns, [])
})
test('a single tap opens one detail while a swipe on a partner card cannot change it', async () => {
  const seen = await mount('day')
  dayGrid()
  const card = find('.their-track .time-block')
  await click(card)
  assert.equal(seen.panels[0]?.entry?.id, 'other')
  await drag(card, point(325, 400), point(210, 409))
  await act(async () => {
    dispatch(card, 'click', { detail: 1 })
  })
  assert.equal(seen.panels.length, 1)
  assert.equal(seen.commits.length, 0)
  assert.equal(seen.turns[0][0], 1)
})
test('the date strip moves a week, but a diagonal swipe on it stays on the same date', async () => {
  const seen = await mount('day', { strip: true })
  const el = find('.week-strip')
  await drag(el, point(238, 124), point(98, 131))
  await drag(el, point(220, 124), point(156, 216))
  assert.deepEqual(seen.selected, [[offset(day, 7), undefined, 1]])
})
test('portrait week shows seven dates, real titles, paired schedules and the final Sunday drill-down', async () => {
  const sun = offset(day, 3)
  const seen = await mount('week', { date: sun })
  assert.equal(all('.week-list .agenda').length, 7)
  assert.deepEqual(
    all('.agenda-line b').map((el) => el.textContent),
    ['阅读', '练琴'],
  )
  assert.match(find('.pocket-owners').textContent, /搭档/)
  assert.match(
    find('.pocket-pair > :nth-child(2) .agenda-line.peer').getAttribute('aria-label'),
    /搭档/,
  )
  await click(find('.week-strip [aria-pressed=true]'))
  assert.deepEqual(seen.zooms, [['day', sun]])
})
test('week long press shifts a plan to another day and does not turn the page or open details', async () => {
  const seen = await mount('week', { phone: false })
  weekGrid()
  const el = find('.week-event:not(.peer)')
  await drag(el, point(350, 182), point(450, 197), true)
  assert.equal(seen.commits.length, 1)
  assert.equal(seen.commits[0][1].start, timeAt(offset(day, 1), 555))
  assert.equal(seen.commits[0][1].end, timeAt(offset(day, 1), 615))
  assert.deepEqual(seen.turns, [])
  assert.equal(seen.panels.length, 0)
  await act(async () => {
    dispatch(el, 'click', { detail: 1 })
  })
  assert.equal(seen.panels.length, 0)
})
test('week swipe on the grid changes just one week and never commits a drag', async () => {
  const seen = await mount('week', { phone: false })
  const grid = weekGrid()
  await drag(grid, point(230, 201), point(340, 202))
  assert.deepEqual(
    seen.turns.map((a) => a[0]),
    [-1],
  )
  assert.deepEqual(seen.commits, [])
  assert.deepEqual(seen.panels, [])
})
test('mobile month selects another date, and drills into the selected day on the second tap', async () => {
  const seen = await mount('month')
  const date = find('.month-cell[aria-pressed=true]')
  await click(date)
  assert.deepEqual(seen.zooms, [['day', day]])
  await click(find('.month-cell.outside'))
  assert.deepEqual(seen.selected, [['2026-11-30']])
  const line = find('.agenda-line')
  await drag(line, point(210, 540), point(110, 560))
  await act(async () => {
    dispatch(line, 'click', { detail: 1 })
  })
  assert.deepEqual(seen.turns, [[1]])
  assert.equal(seen.panels.length, 0)
})
test('mobile year has twelve large targets, with a tapped day preselected in its month, including leap day', async () => {
  const seen = await mount('year', { date: '2024-01-20' })
  assert.equal(all('.year-link').length, 12)
  assert.equal(all('.mini-date').length, 366)
  await click(find('.mini-date[data-date="2024-02-29"]'))
  await click(find('.year-month.active-month .year-title'))
  assert.deepEqual(seen.zooms, [
    ['month', '2024-02-29'],
    ['month', '2024-01-20'],
  ])
  await drag(find('.year-link'), point(48, 180), point(240, 188))
  assert.deepEqual(seen.turns, [[-1]])
})
test('desktop year has distinct month and day targets and only one selected date', async () => {
  const seen = await mount('year', { phone: false })
  assert.equal(all('.mini-date').length, 365)
  assert.equal(all('.mini-date.selected').length, 1)
  await click(find('.year-title'))
  await click(find('.mini-date.current'))
  assert.deepEqual(seen.zooms, [
    ['month', '2026-01-01'],
    ['day', iso(now)],
  ])
})
test('a partner timer leaves the presence status and avatar action available', async () => {
  const timer = {
    id: 'peer-timer',
    owner: 'partner',
    value: {
      kind: 'timer',
      title: '学习',
      cat: 'study',
      ranges: [],
      since: now - 180000,
    },
  }
  const view = {
    lastSync: now,
    status: 'online',
    session: {
      account: { displayName: '我' },
      partner: { displayName: '搭档', online: true },
    },
  }
  await mount('day', { entries: [timer], extra: { view } })
  assert.equal(find('.partner-head .presence').textContent, '在线')
  assert.equal(find('.partner-head .activity').textContent, '计时中 · 3分00秒')
  assert.ok(find('.partner-head .avatar i.online'))
  assert.equal(find('.partner-head .avatar-button').getAttribute('aria-label'), '拍一拍搭档')
})
test('a running partner timer survives last-device disconnect without a false online dot', async () => {
  const view = {
    status: 'online', lastSync: now,
    session: { account: { displayName: '我' }, partner: { displayName: '搭档', online: false } },
  }
  const timer = { id: 'away', owner: 'partner', value: startTimer(undefined, now - 240000) }
  await mount('day', { entries: [timer], extra: { view } })
  assert.equal(find('.partner-head .activity').textContent, '计时中 · 4分00秒')
  assert.doesNotMatch(find('.partner-head').textContent, /离线|在线/)
  assert.match(find('.partner-head .avatar-button').title, /设备未连接/)
  assert.equal(all('.partner-head .avatar i').length, 0)
})
test('avatar clocks tick independently on calibrated seconds and freeze completed ranges', async (t) => {
  let time = now
  const scheduled = []
  t.mock.method(window, 'setTimeout', (fn, delay) => scheduled.push({ fn, delay }))
  const mine = {
    id: 'mine-paused', owner: 'me',
    value: { ...startTimer(), since: null, ranges: [[now - 80000, now - 37500]] },
  }
  const partner = {
    id: 'partner-active', owner: 'partner',
    value: { ...startTimer(undefined, now - 49750), ranges: [[now - 100000, now - 90000]] },
  }
  const view = {
    status: 'online', lastSync: now,
    session: { account: { displayName: '我' }, partner: { displayName: '搭档', online: true } },
  }
  const seen = await mount('day', {
    entries: [mine, partner], extra: { view, planner: { now: () => time } },
  })
  const own = find('.my-head .activity')
  const peer = find('.partner-head .activity')
  assert.equal(all('.track-head [role=timer]').length, 2)
  assert.equal(own.textContent, '已暂停 · 42秒')
  assert.equal(peer.textContent, '计时中 · 59秒')
  assert.equal(scheduled.length, 1)
  const { fn, delay } = scheduled[0]
  assert.ok(delay >= 250 && delay < 300)
  time += delay
  await act(async () => fn())
  assert.equal(peer.textContent, '计时中 · 1分00秒')
  time += 162000
  await act(async () => dispatch(document, 'visibilitychange', {}))
  assert.equal(peer.getAttribute('aria-label'), '计时中 3分42秒')
  assert.equal(peer.title, '计时中 · 3分42秒')
  assert.equal(own.textContent, '已暂停 · 42秒')
  assert.deepEqual(seen.commits, [])
})
test('loss of our connection never presents the partner as offline', async () => {
  const view = {
    lastSync: now,
    status: 'offline',
    session: {
      account: { displayName: '我' },
      partner: { displayName: '搭档', online: true },
    },
  }
  await mount('day', { extra: { view } })
  assert.equal(find('.partner-head .presence').textContent, '状态未知')
  assert.equal(all('.partner-head .avatar i').length, 0)
})
test('the local stopwatch ticks on elapsed seconds, catching up without writes after sleep', async (t) => {
  let time = now
  let next
  t.mock.method(window, 'setTimeout', (fn, delay) => {
    next = { fn, delay }
    return 1
  })
  const timer = {
    id: 't1',
    owner: 'me',
    value: {
      kind: 'timer',
      since: now - 54750,
      title: '复习功课',
      cat: 'study',
      ranges: [[now - 90000, now - 85000]],
    },
  }
  const seen = await mount('day', { timer: true, extra: { timer, planner: { now: () => time } } })
  assert.equal(find('.counter').textContent, '00:00:59')
  assert.match(find('.timer-title').title, /^10:58 开始/)
  assert.equal(all('.timer-status').length, 0)
  assert.equal(all('.timer-title .recording').length, 1)
  assert.equal(find('.timer-panel').dataset.cat, 'study')
  assert.equal(find('.timer-name').textContent, '正在计时 · 复习功课')
  assert.ok(next.delay >= 250 && next.delay < 300)
  time += next.delay
  await act(async () => next.fn())
  assert.equal(find('.counter').textContent, '00:01:00')
  time += 73000
  await act(async () => dispatch(document, 'visibilitychange', {}))
  assert.equal(find('.counter').textContent, '00:02:13')
  assert.deepEqual(seen.commits, [])
})
test('an unassigned running clock can open the link picker without interrupting the timer', async () => {
  const timer = { id: 't1', owner: 'me', value: startTimer(undefined, now - 5000) }
  const seen = await mount('day', { timer: true, extra: { timer } })
  assert.equal(find('.timer-name').textContent, '正在计时 · 关联事项')
  await click(find('.timer-title'))
  assert.deepEqual(seen.panels, [{ type: 'timerLink', timerId: timer.id }])
  assert.deepEqual(seen.commits, [])
})
test('the clock asks before discarding and does not pause the timer', async () => {
  const timer = { id: 't1', owner: 'me', value: startTimer(appointment, now - 5000) }
  const seen = await mount('month', { timer: true, extra: { timer } })
  assert.equal(find('.timer-discard').textContent, '放弃本次计时')
  assert.equal(find('.timer-name').textContent, '正在计时 · 阅读')
  await click(find('.timer-discard'))
  assert.deepEqual(seen.panels, [{ type: 'finish', timer, confirmDiscard: true }])
  assert.deepEqual(seen.commits, [])
})
test('discarding from the clock only writes on confirmation', async () => {
  const timer = { id: 't1', owner: 'me', value: startTimer(undefined, now - 5000) }
  const seen = await mount('day', { finish: timer, confirmDiscard: true, entries: [timer] })
  assert.deepEqual(seen.commits, [])
  await click(find('.danger-fill'))
  assert.deepEqual(seen.commits, [[timer.id, null, timer, '已放弃计时']])
})
test('remote timer changes invalidate an open discard confirmation', async () => {
  const timer = { id: 't1', owner: 'me', value: startTimer(undefined, now - 5000) }
  const changed = { ...timer, value: { ...timer.value, title: '新关联的事项' } }
  const seen = await mount('day', { finish: timer, confirmDiscard: true, entries: [changed] })
  assert.match(find('[role=status]').textContent, /计时状态已更改/)
  assert.equal(all('.danger-fill').length, 0)
  assert.deepEqual(seen.commits, [])
})
test('paused timer keeps resume and finish available', async () => {
  const timer = {
    id: 't1',
    owner: 'me',
    value: {
      kind: 'timer',
      since: null,
      title: '复习功课',
      cat: 'study',
      ranges: [[now - 5000, now]],
    },
  }
  const seen = await mount('year', { timer: true, extra: { timer } })
  assert.equal(find('.counter').textContent, '00:00:05')
  assert.equal(find('.timer-name').textContent, '已暂停 · 复习功课')
  assert.equal(find('.timer-title').getAttribute('aria-label'), '已暂停 · 复习功课')
  assert.equal(find('.timer-play').getAttribute('aria-label'), '继续')
  await click(find('.timer-stop'))
  assert.equal(seen.panels[0]?.type, 'finish')
  assert.equal(seen.panels[0]?.timer.id, 't1')
})
test('compact clock keeps the readout actionable and preserves the paused timer', async () => {
  const timer = {
    id: 't1',
    owner: 'me',
    value: { ...startTimer(appointment, now - 5000), since: null, ranges: [[now - 5000, now]] },
  }
  const seen = await mount('day', { timer: true, compactTimer: true, extra: { timer } })
  assert.equal(find('.timer-title .counter').textContent, '00:00:05')
  assert.match(find('.timer-title').getAttribute('aria-label'), /已暂停 00:00:05，关联事项/)
  assert.equal(find('.timer-play').getAttribute('aria-label'), '继续')
  assert.equal(find('.timer-stop').getAttribute('aria-label'), '完成并记录')
  await click(find('.counter'))
  assert.deepEqual(seen.panels, [{ type: 'timerLink', timerId: timer.id }])
  assert.deepEqual(seen.commits, [])
})
test('the account opens the release notes for the downloaded installer', async () => {
  const opened = []
  await mount('day', { update: true, extra: {
    updates: { automatic: true, ready: '2.10.0' },
    showNotes: (v) => opened.push(v),
  } })
  await click(find('.release-row'))
  assert.deepEqual(opened, ['2.10.0'])
  assert.match(find('.update-row').textContent, /检查更新/)
  assert.match(find('[role=status]').textContent, /退出 Parallel/)
})
test('a compatible installed host can restart directly from the account after download', async () => {
  let requests = 0
  await mount('day', {
    update: true,
    extra: { updates: { automatic: true, ready: '2.10.0', restart: () => requests++ } },
  })
  assert.match(find('.update-row').textContent, /重启并更新/)
  assert.doesNotMatch(find('[role=status]').textContent, /退出 Parallel/)
  await click(find('.update-row'))
  assert.equal(requests, 1)
})
test('release notes are available offline, preserving text and version boundaries', async () => {
  const original = globalThis.fetch
  let requests = 0
  document.head.innerHTML = '<meta name="parallel-change" data-version="2.4.4" content="拖动待办 &lt;b&gt;"><meta name="parallel-change" data-version="2.4.3" content="旧日志">'
  globalThis.fetch = async () => { requests++; throw new Error('offline') }
  try {
    root = createRoot(find('main'))
    await act(async () => root.render(h(ReleaseNotes, { version: '2.4.4', pending: false, close() {} })))
    assert.equal(find('.release-notes li').textContent, '拖动待办 <b>')
    assert.equal(all('.release-notes li').length, 1)
    assert.equal(requests, 0)
    assert.equal(all('.release-notes b').length, 0)
    assert.doesNotMatch(find('.release-notes').textContent, /即可安装/)
  } finally {
    document.head.innerHTML = ''
    globalThis.fetch = original
  }
})
test('an old tab retries a missing changelog without displaying an unrelated version', async () => {
  const original = globalThis.fetch
  let remote = '<meta name="parallel-change" data-version="2.4.4" content="旧日志">'
  globalThis.fetch = async () => new Response(remote)
  try {
    root = createRoot(find('main'))
    await act(async () => root.render(h(ReleaseNotes, { version: '2.4.5', pending: true, close() {} })))
    assert.equal(all('.release-notes li').length, 0)
    remote += '<meta name="parallel-change" data-version="2.4.5" content="新日志">'
    await click(find('.release-notes button'))
    assert.equal(find('.release-notes li').textContent, '新日志')
    assert.match(find('.release-notes').textContent, /即可安装/)
  } finally {
    globalThis.fetch = original
  }
})
test('account updates show the native version and keep update traffic separate from timer commands', async () => {
  const original = globalThis.fetch
  document.head.innerHTML = '<meta name="parallel-version" content="2.9.8"><script type="module" src="/assets/before.js"></script>'
  let page = document.head.innerHTML
  globalThis.fetch = async () => new Response(page)
  const host = new window.EventTarget()
  const requests = []
  host.postMessage = (message) => requests.push(message)
  window.chrome = { webview: host }
  window.parallelDesktop = { installed: true, version: '2.9.8' }
  try {
    await mount('day', { update: true, extra: { updates: { automatic: true, ready: '' } } })
    assert.equal(find('.update-row small').textContent, '当前版本 2.9.8')
    await click(find('[role=switch]'))
    await click(find('.update-row'))
    assert.equal(find('.update-row').disabled, true)
    await act(async () => dispatch(host, 'message', { data: 'timer:read' }))
    assert.equal(find('.update-row').disabled, true)
    await act(async () => dispatch(host, 'message', { data: 'updates:result:已是最新版本。' }))
    assert.equal(find('[role=status]').textContent, '已是最新版本。')
    assert.equal(find('.update-row').disabled, false)
    assert.deepEqual(requests, ['updates:toggle', 'updates:check'])
    page = page.replace('before.js', 'after.js')
    await click(find('.update-row'))
    await act(async () => dispatch(host, 'message', { data: 'updates:result:已是最新版本。' }))
    assert.match(find('.update-row').textContent, /刷新以更新/)
    assert.match(find('[role=status]').textContent, /日历界面有更新/)
  } finally {
    document.head.innerHTML = ''
    globalThis.fetch = original
    delete window.parallelDesktop
    delete window.chrome
  }
})
const session = {
  id: 'session',
  owner: 'me',
  rev: 1,
  value: {
    cat: 'study',
    kind: 'log',
    title: '阅读',
    planId: 'mine',
    ranges: [
      [timeAt(day, 547), timeAt(day, 570)],
      [timeAt(day, 580), timeAt(day, 597)],
    ],
  },
}
const revisionPlan = { ...appointment, value: {
  ...appointment.value, title: '修回', start: timeAt(day, 560), end: timeAt(day, 725),
} }
const revisionLog = { ...session, value: {
  ...session.value, title: '修回', ranges: [[timeAt(day, 558), timeAt(day, 603)], [timeAt(day, 605), timeAt(day, 721)]],
} }
const revision = [revisionPlan, revisionLog]
test('day shows a saved linked comparison inside one resizable record, separate from a partner', async () => {
  const shared = { ...revisionPlan, value: { ...revisionPlan.value, guest: 'partner', answer: 'accepted' } }
  const seen = await mount('day', { entries: [shared, revisionLog], extra: { now: timeAt(day, 723) } })
  const card = find('.my-track .time-block.log')
  assert.equal(all('.my-track .time-block').length, 1)
  assert.equal(all('.my-track .handle').length, 2)
  assert.equal(all('.their-track .plan, .bridge').length, 2)
  assert.equal(card.style.height, '160px')
  assert.match(card.textContent, /2时41分.*09:18 – 12:01 · 2 段.*原计划 09:20 – 12:05/)
  assert.equal(all('.plan-tail').length, 0)
  await click(card)
  assert.equal(seen.panels[0].entry.id, revisionLog.id)
})
test('a saved comparison opens its original and unlinking keeps the two raw fragments', async () => {
  const seen = await mount('day', { entries: revision, editor: { type: 'editor', entry: revisionLog },
    extra: { now: timeAt(day, 730), planner: { now: () => timeAt(day, 730) } } })
  assert.match(find('.original-plan').textContent, /09:20 – 12:05/)
  await click(find('.original-plan'))
  assert.equal(seen.panels[0].entry.id, revisionPlan.id)
  await click(find('.picker-button'))
  await click(all('[role=option]')[0])
  assert.equal(all('.original-plan').length, 0)
  await act(async () => dispatch(find('form'), 'submit'))
  assert.equal(seen.commits.length, 1)
  assert.equal(seen.commits[0][1].planId, undefined)
  assert.deepEqual(seen.commits[0][1].ranges, revisionLog.value.ranges)
})
test('plan details label a paused recording with its full range, part count and net time', async () => {
  const seen = await mount('day', { entries: revision, editor: { type: 'editor', entry: revisionPlan } })
  const link = find('form .group button.line')
  assert.match(link.textContent, /09:18 – 12:01.*2 段 · 2 小时 41 分钟/)
  await click(link)
  assert.equal(seen.panels[0].entry.id, revisionLog.id)
})
for (const [period, phone, report, selector] of [
  ['week', false, false, '.week-event'],
  ['week', true, false, '.agenda-line'],
  ['month', false, false, '.month-event'],
  ['month', true, false, '.agenda-line'],
  ['year', false, true, '.agenda-line'],
]) {
  test(period + (phone ? ' narrow' : ' wide') + ' counts the saved comparison once', async () => {
    await mount(period, { entries: revision, phone, report })
    assert.equal(all(selector).length, 1)
    assert.equal(all('.week-group').length, 0)
    assert.match(find(selector).getAttribute('aria-label'), /原计划 09:20 – 12:05/)
    if (report) assert.equal(find('.record-total strong').textContent, '2时41分')
  })
}

test('agenda combines only fragments of the same entry, keeping the original plan accessible', async () => {
  const seen = await mount('week', { entries: [appointment, session] })
  assert.equal(all('.week-list .agenda-line').length, 2)
  const actual = find('.agenda-line.log')
  assert.match(actual.textContent, /40 分钟/)
  assert.match(actual.textContent, /2 段/)
  assert.match(actual.getAttribute('aria-label'), /09:07 – 09:30，09:40 – 09:57/)
  await click(actual)
  assert.deepEqual(seen.panels[0]?.entry.value.ranges, session.value.ranges)
})
test('month agenda splits overnight recordings at midnight and does not count the pause', async () => {
  const cross = {
    ...session,
    value: {
      ...session.value,
      ranges: [
        [timeAt(offset(day, -1), 1435), timeAt(day, 22)],
        [timeAt(day, 24), timeAt(day, 30)],
        [timeAt(offset(day, 1), 5), timeAt(offset(day, 1), 65)],
      ],
    },
  }
  await mount('month', { entries: [cross] })
  assert.equal(all('.agenda-line').length, 1)
  assert.match(find('.agenda-line').textContent, /28 分钟/)
  assert.match(find('.agenda-line').textContent, /2 段/)
})
const paused = { ...session, value: { ...session.value, kind: 'timer', since: null, cat: 'work' } }
async function finishFiltered({ active, fail = false }) {
  const filters = [],
    visits = []
  const seen = await mount('week', {
    entries: [appointment, paused],
    finish: paused,
    extra: {
      filters: { active },
      filterBy: (v) => filters.push(v),
      goto: (...args) => visits.push(args),
      close: () => {},
      ...(fail
        ? {
            commit: async () => {
              throw Error('stale')
            },
          }
        : {}),
    },
  })
  assert.equal(all('.time-summary details small').length, 2)
  await act(async () => {
    dispatch(find('form'), 'submit')
  })
  return { filters, visits, seen }
}
test('saving a timer to an off-filter plan reveals the result and preserves both fragments', async () => {
  const { filters, visits, seen } = await finishFiltered({ active: { owner: 'me', cat: 'work' } })
  assert.deepEqual(filters, [''])
  assert.deepEqual(visits, [[day, timeAt(day, 547)]])
  assert.equal(seen.commits[0]?.[1]?.cat, 'study')
  assert.match(seen.commits[0]?.[3], /已清除筛选/)
  assert.deepEqual(seen.commits[0]?.[1]?.ranges, session.value.ranges)
})
test('a matching label stays selected when recording succeeds', async () => {
  const { filters, visits } = await finishFiltered({ active: { owner: 'me', cat: 'study' } })
  assert.deepEqual(filters, [])
  assert.equal(visits.length, 1)
})
test('a write failure keeps the original filter and calendar position', async () => {
  const { filters, visits } = await finishFiltered({
    active: { owner: 'me', cat: 'work' },
    fail: true,
  })
  assert.deepEqual(filters, [])
  assert.deepEqual(visits, [])
  assert.ok(find('form [role=alert]').textContent)
})
test('Today seeks the current or next item and Save prioritizes the matching start in a dense agenda', () => {
  const blocks = calendarData([appointment, theirs, session], 'me', day, 'day', now, {
    plans: true,
    single: false,
    height: 80,
  }).byDay.get(day)
  assert.equal(agendaTarget(blocks, timeAt(day, 549)), 'mine')
  assert.equal(agendaTarget(blocks, timeAt(day, 580)), 'session')
  assert.equal(agendaTarget(blocks, timeAt(day, 800)), 'other')
  assert.equal(agendaTarget(blocks, timeAt(day, 1410)), 'other')
  assert.equal(agendaTarget([], now), undefined)
})

const privateLog = {
  id: 'hidden', owner: 'me', rev: 3,
  value: { kind: 'log', title: '夜间阅读', cat: 'study', hidden: true,
    ranges: [[timeAt(offset(day, -1), 1430), timeAt(day, 15)], [timeAt(day, 45), timeAt(day, 50)]] },
}
const hiddenExamples = [
  privateLog, { ...privateLog, id: 'partner-hidden', owner: 'partner' },
  { ...privateLog, id: 'visible', value: { ...privateLog.value, hidden: false, title: '普通记录' } },
]
test('only day-specific hidden entries get an action in review', async () => {
  const seen = await mount('day', { entries: hiddenExamples, report: true })
  assert.equal(all('.review button').length, 1)
  await click(find('.review button[aria-label="未显示在日历的记录"]'))
  assert.deepEqual(seen.panels, [{ type: 'hiddenRecords' }])
})
test('hidden entry manager groups segments, clips at midnight and edits the original', async () => {
  const seen = await mount('day', { entries: hiddenExamples, hidden: true })
  const list = all('dialog .group button')
  assert.equal(list.length, 1)
  assert.match(list[0].textContent, /夜间阅读.*00:00.*00:15.*00:45.*00:50.*20/)
  await click(list[0])
  assert.deepEqual(seen.panels, [{ type: 'editor', entry: privateLog }])
})
test('showing a hidden record remains reversible until the draft is saved', async () => {
  const seen = await mount('day', {
    entries: [privateLog],
    editor: { type: 'editor', entry: privateLog },
  })
  const sw = () => find('form [role=switch]')
  assert.equal(sw().checked, false)
  await click(sw())
  assert.equal(sw().checked, true)
  await click(sw())
  assert.equal(sw().checked, false)
  assert.equal(seen.commits.length, 0)
  await click(sw())
  await act(async () => { dispatch(find('form'), 'submit') })
  assert.equal(seen.commits[0][1].hidden, false)
})
async function menuKey(key) {
  await act(async () => dispatch(find('[role=listbox]'), 'keydown', { key }))
}

test('appearance and filter pickers confirm one value and cancel without leaving the sheet', async () => {
  const settings = [], selected = []
  await mount('day', { settings: true, extra: {
    settings: (change) => settings.push(change),
    filterBy: (value) => selected.push(value),
    filters: { choices: [{ owner: 'me', id: 'study-id', cat: 'study', title: '学习' }] },
  } })
  const button = find('.appearance .picker-button')
  await click(button)
  assert.equal(button.getAttribute('aria-expanded'), 'true')
  assert.equal(find('[role=option][aria-selected=true]').textContent, '跟随系统')
  assert.equal(all('.picker-check').length, 1)
  await menuKey('ArrowDown')
  await menuKey('Escape')
  assert.deepEqual(settings, [])
  assert.equal(button.getAttribute('aria-expanded'), 'false')
  assert.ok(document.activeElement === button, document.activeElement.tagName)
  await click(button)
  await menuKey('深')
  await menuKey('Enter')
  assert.deepEqual(settings, [{ theme: 'dark', sunPlace: undefined }])
  await click(find('.picker-button[aria-label^="显示标签"]'))
  await click(find('.picker-option .tag-dot'))
  assert.deepEqual(selected, ['study-id'])
  assert.equal(all('.sheet[open]').length, 1)
})

test('task estimate includes the saved nonstandard duration and waits for Save', async () => {
  const seen = await mount('day', { editor: { type: 'editor',
    draft: { kind: 'task', title: '修改报告', duration: 40, cat: 'work' },
  } })
  await click(find('.picker-button'))
  assert.deepEqual(all('[role=option]').slice(0, 4).map((el) => el.textContent),
    ['15 分钟', '30 分钟', '40 分钟', '45 分钟'])
  await menuKey('ArrowDown')
  await menuKey(' ')
  assert.match(find('.picker-button').textContent, /45 分钟/)
  assert.equal(seen.commits.length, 0)
  await act(async () => { dispatch(find('form'), 'submit') })
  assert.equal(seen.commits[0][1].duration, 45)
})

test('link picker distinguishes same-name plans, excludes peer, persists plan ID, supports unlink', async () => {
  const later = { ...appointment, id: 'later', value: { ...appointment.value,
    start: timeAt(day, 875), end: timeAt(day, 890) } }
  const entry = { id: 'log', owner: 'me', rev: 1, value: { kind: 'log', cat: 'study',
    title: '笔记', planId: 'later', ranges: [[timeAt(day, 540), timeAt(day, 570)]] } }
  const seen = await mount('day', { editor: { type: 'editor', entry },
    entries: [later, theirs, appointment, entry] })
  await click(find('.picker-button'))
  const items = all('[role=option]')
  assert.equal(items.length, 3)
  assert.equal(items[0].textContent, '计划外')
  assert.match(items[1].textContent, /阅读09:00 – 10:00 · 学习/)
  assert.match(items[2].textContent, /14:35 – 14:50/)
  await click(items[0])
  assert.match(find('.picker-button').textContent, /计划外/)
  await click(find('.picker-button'))
  await click(all('[role=option]')[1])
  assert.equal(seen.commits.length, 0)
  await act(async () => { dispatch(find('form'), 'submit') })
  assert.equal(seen.commits[0][1].planId, appointment.id)
})

for (const paired of [false, true]) {
  test('calendar display groups and switch, paired=' + paired, async () => {
    const saved = []
    await mount('day', { settings: true, extra: {
      other: paired ? 'partner' : null, settings: (change) => saved.push(change),
    } })
    assert.equal(all('.calendar-settings .setting-group').length, 3)
    assert.equal(all('.setting-row .segments').length, paired ? 2 : 1)
    const sw = find('.setting-row .switch[role=switch]')
    assert.ok(sw.checked)
    await click(sw)
    await click(find('[aria-label="时间刻度"] button:last-child'))
    const [start, end] = all('.hour-range .picker-button')
    assert.equal(all('select').length, 0)
    await click(start)
    assert.equal(all('[role=option]')[0].textContent, '00:00')
    assert.equal(all('[role=option]').at(-1).textContent, '22:00')
    assert.equal(find('[role=option][aria-selected=true]').textContent, '07:00')
    await menuKey('Escape')
    assert.ok(document.activeElement === start, document.activeElement.tagName)
    await click(end)
    assert.equal(all('[role=option]')[0].textContent, '08:00')
    assert.equal(all('[role=option]').at(-1).textContent, '24:00')
    await menuKey('End')
    await menuKey('Enter')
    assert.equal(document.activeElement.getAttribute('aria-label'), '常用时段结束时间，23:00')
    assert.equal(all('.picker-menu').length, 0)
    assert.deepEqual(saved, [{ plans: false }, { height: 108 }, { sleep: 24 }])
  })
}

for (const period of ['day', 'week', 'month', 'year']) {
  test(period + ' review only includes recorded durations and omits empty slots', async () => {
    const log = {
      id: 'logged', owner: 'me', rev: 1,
      value: { kind: 'log', title: '早餐', cat: 'life', ranges: [[timeAt(day, 420), timeAt(day, 465)]] },
    }
    const tomorrow = offset(day, 1)
    const plan = { ...appointment, id: 'future', value: { ...appointment.value,
      start: timeAt(tomorrow, 600), end: timeAt(tomorrow, 620) } }
    const seen = await mount(period, { entries: [appointment, log, plan], report: true })
    assert.doesNotMatch(find('.review').textContent, /计划|未记录|学习/)
    assert.equal(find('.record-total strong').textContent, '45分')
    assert.equal(all('.cat-row').length, 1)
    assert.equal(find('.cat-row').textContent, '生活45分')
    if (period === 'day') {
      assert.doesNotMatch(find('.review').textContent, /补记|查看实际记录/)
      assert.equal(all('.review button').length, 0)
      assert.equal(seen.panels.length, 0)
      assert.ok(find('.journal textarea'))
    } else {
      assert.equal(all('.period-row').length, 1)
      assert.equal(find('.period-row small').textContent, '45分')
    }
  })
}

test('direct drop uses own track, keeps the estimate past midnight and cancels without editing', async (t) => {
  const task = {
    id: 'todo', owner: 'me', rev: 3,
    value: { kind: 'task', title: '实验', note: '样品', cat: 'work', duration: 45 },
  }
  const data = { cache: { todo: task }, pending: {} }
  const seen = await mount('day', {
    tasks: true, entries: [task],
    extra: {
      planner: { now: () => now, view: { owner: 'me', data } },
      revealTaskTargets: () => () => {},
    },
  })
  const mine = dayGrid()
  document.elementFromPoint = (x) => x < 175 ? mine : find('.their-track')
  window.requestAnimationFrame = () => 0
  t.after(() => {
    delete document.elementFromPoint
    delete window.requestAnimationFrame
  })
  const drop = (x, minute, cancel) => act(async () => {
    const mouse = { button: 0, isPrimary: true, pointerType: 'mouse', pointerId: 2 }
    dispatch(find('.task-content'), 'pointerdown', { ...mouse, ...point(-100, 0) })
    const target = { ...mouse, ...point(x, minute - 250) }
    dispatch(window, 'pointermove', target)
    if (cancel) dispatch(window, 'keydown', { key: 'Escape' })
    dispatch(window, 'pointerup', target)
  })
  await drop(220, 800)
  await drop(90, 800, true)
  assert.equal(seen.commits.length, 0)
  await drop(90, 1424)
  const [id, plan, base] = seen.commits[0]
  assert.equal(id, task.id)
  assert.deepEqual(base, task)
  assert.deepEqual(plan, { kind: 'plan', title: '实验', note: '样品', cat: 'work',
    start: timeAt(day, 1425), end: timeAt(day, 1470) })
  await drop(90, 390)
  const [logId, log, source] = seen.commits[1]
  assert.notEqual(logId, task.id)
  assert.equal(source, undefined)
  assert.equal(log.kind, 'log')
  assert.deepEqual(log.ranges, [[timeAt(day, 390), timeAt(day, 435)]])
  assert.equal(seen.panels.length, 0)
  assert.equal(all('.task-slot,.task-preview').length, 0)
})

test('new future calendar event uses the original task id and keeps notes, tag and estimate', async () => {
  const task = {
    id: 'task1',
    owner: 'me',
    rev: 5,
    value: { kind: 'task', title: '读论文', cat: 'work', note: '第二节', duration: 45 },
  }
  const seen = await mount('day', {
    entries: [task],
    editor: { type: 'editor', draft: slotDraft(offset(day, 1), 540, now) },
  })
  await click(find('.task-choices button'))
  assert.equal(find('.title-input').value, '读论文')
  assert.equal(find('textarea').value, '第二节')
  assert.equal(find('[aria-label="结束时间"]').value, '09:45')
  assert.equal(seen.commits.length, 0)
  await click(find('.task-selected'))
  assert.equal(find('.title-input').value, '')
  await click(find('.task-choices button'))
  await act(async () => {
    dispatch(find('form'), 'submit')
  })
  const [id, value, base] = seen.commits[0]
  assert.equal(id, task.id)
  assert.deepEqual(base, task)
  assert.equal(value.kind, 'plan')
  assert.equal(value.cat, 'work')
  assert.equal(value.note, '第二节')
})
test('a dragged range has priority over the task estimate', async () => {
  const task = {
    ...appointment,
    value: { kind: 'task', title: '跑步', duration: 30, cat: 'study' },
  }
  await mount('day', {
    entries: [task],
    editor: { type: 'editor', fixedSpan: true, draft: slotDraft(offset(day, 1), 540, now) },
  })
  await click(find('.task-choices button'))
  assert.equal(find('[aria-label="结束时间"]').value, '10:00')
})
const burst = {
  ...paused,
  value: {
    ...paused.value,
    ranges: Array.from({ length: 4 }, (_, i) => [now - 60000 + i * 10000, now - 55000 + i * 10000]),
  },
}
const activePlan = {
  ...appointment,
  value: { ...appointment.value, start: timeAt(day, 648), end: timeAt(day, 720) },
}
const running = { id: 'run', owner: 'me', rev: 1, value: startTimer(activePlan, timeAt(day, 652)) }
for (const period of ['day', 'week']) {
  test(period + ' covers the current rule only inside visible card bounds, including short events', async () => {
    const short = { ...theirs, value: { ...theirs.value, start: timeAt(day, 650), end: timeAt(day, 655) } }
    const earlier = { ...appointment, id: 'earlier' }
    await mount(period, { phone: false, entries: [earlier, activePlan, short] })
    assert.deepEqual(all('[data-at-now]').map((el) => el.dataset.block).sort(), ['mine', 'other'])
  })

  test(period + ' pulls either edge of a short card without moving it or opening an editor', async () => {
    const short = { ...appointment, value: { ...appointment.value, end: timeAt(day, 555) } }
    const seen = await mount(period, { phone: false, entries: [short, theirs] })
    const daily = period === 'day'
    if (daily) dayGrid()
    else weekGrid()
    const track = daily ? '.my-track' : '.own-lane'
    const card = find(track + (daily ? ' .time-block' : ' .week-event'))
    const y = daily ? 290 : 160
    const x = daily ? 80 : 320
    setBounds(card, x - 20, y, 40, 22)
    assert.equal(all('.their-track .handle, .peer-lane .handle').length, 0)
    await drag(find(track + ' [data-resize="start"]'), point(x, y + 2), point(x, y - 13))
    // The last pixel of the bottom border can target the button itself.
    await drag(card, point(x, y + 21), point(x, y + 11))
    const bottom = find(track + ' [data-resize="end"]')
    await act(async () => {
      down(bottom, point(x, y + 19))
      // A short touch pull may produce no touchmove before touchend.
      dispatch(bottom, 'pointermove', { isPrimary: true, pointerType: 'touch', ...point(x, y + 24) })
      touch(bottom, 'end', point(x, y + 24))
      dispatch(card, 'click', { detail: 1 })
    })
    assert.deepEqual(
      seen.commits.map(([id, v]) => [id, v.start, v.end]),
      [
        ['mine', timeAt(day, 525), timeAt(day, 555)],
        ['mine', timeAt(day, 540), timeAt(day, 545)],
        ['mine', timeAt(day, 540), timeAt(day, 560)],
      ],
    )
    assert.equal(seen.panels.length + seen.turns.length + seen.notices.length, 0)
  })
  test(period + ' only resizes the planned end below a running timer', async () => {
    const seen = await mount(period, { phone: false, entries: [activePlan, running], extra: { timer: running } })
    const daily = period === 'day'
    if (daily) dayGrid()
    else weekGrid()
    const track = daily ? '.my-track' : '.own-lane'
    assert.equal(all('.live-timer .handle, .plan-tail [data-resize="start"]').length, 0)
    const handle = find(track + ' .plan-tail [data-resize="end"]')
    const x = daily ? 75 : 320
    await drag(handle, point(x, 280), point(x, 260))
    await act(async () => dispatch(handle, 'click', { detail: 1 }))
    assert.deepEqual(seen.commits[0].slice(0, 3), [
      activePlan.id, { ...activePlan.value, end: timeAt(day, 700) }, activePlan,
    ])
    assert.equal(seen.commits.length, 1)
    assert.equal(seen.panels.length + seen.turns.length, 0)
  })
  test(period + ' connects the timer to the editable plan without duplicating the title', async () => {
    const seen = await mount(period, { phone: false, entries: [activePlan, running], extra: { timer: running } })
    const track = period === 'day' ? '.my-track' : '.own-lane'
    const head = find(track + ' .live-timer')
    const tail = find(track + ' .plan-tail')
    assert.equal(all(track + ' .plan, ' + track + ' .week-group').length, 0)
    assert.equal(Number.parseFloat(head.style.top) + Number.parseFloat(head.style.height), 659)
    assert.equal(tail.style.top, '661px')
    assert.equal(tail.style.height, '57px')
    assert.match(tail.getAttribute('aria-label'), /10:48 – 12:00/)
    assert.match(tail.textContent, /12:00/)
    assert.doesNotMatch(tail.textContent, /阅读/)
    await click(tail)
    assert.deepEqual(seen.panels[0], { type: 'editor', entry: activePlan })
    await click(head)
    assert.deepEqual(seen.panels[1], { type: 'finish', timer: running })
    assert.equal(seen.commits.length, 0)
  })
}
for (const period of ['week', 'month', 'year']) {
  test(period + ' sidebar immediately shows actual time and labels above the selected date', async () => {
    const log = { id: 'writing', owner: 'me', rev: 1,
      value: { kind: 'log', cat: 'work', title: '写作', ranges: [[timeAt(day, 420), timeAt(day, 460)]] } }
    const seen = await mount(period, { phone: false, report: true, entries: [log, appointment, theirs] })
    assert.equal(find('.record-total strong').textContent, '40分')
    assert.equal(find('.cat-row > span:last-child').textContent, '40分')
    assert.equal(all('.agenda-line').length, 3)
    assert.equal(all('.period-row').length, 1)
    assert.equal(all('.period-summary, dialog').length, 0)
    await click(find('.period-row'))
    assert.deepEqual(seen.zooms, [period === 'year' ? ['month', '2026-12-01'] : ['day', day]])
  })
}

test('shared plan stays intact on the other track until that person starts a timer', async () => {
  const shared = { ...activePlan, value: { ...activePlan.value, guest: 'partner', answer: 'accepted' } }
  await mount('day', { entries: [shared, running], extra: { timer: running } })
  assert.equal(all('.my-track .plan-tail').length, 1)
  assert.equal(all('.their-track .plan').length, 1)
  assert.equal(all('.their-track .plan-tail').length, 0)
  assert.equal(all('.bridge').length, 1)
})
test('pocket week shows one title per person, with separate times and a shared planned end', async () => {
  const shared = { ...activePlan, value: { ...activePlan.value, guest: 'partner', answer: 'accepted' } }
  const partner = { ...running, owner: 'partner', id: 'run2', value: startTimer(shared, timeAt(day, 649)) }
  await mount('week', { entries: [shared, running, partner], extra: { timer: running } })
  const rows = all('.week-list .agenda-line')
  assert.equal(rows.length, 2)
  assert.match(rows[0].textContent, /8 分钟.*计划至 12:00/)
  assert.match(rows[1].textContent, /11 分钟.*计划至 12:00/)
})

test('running cards use the normal title, duration and range and stop at the red line', async () => {
  const timer = { ...appointment, value: startTimer(appointment, now - 83 * 60000) }
  await mount('day', { entries: [timer], extra: { timer } })
  const card = find('.time-block.live-timer')
  assert.equal(find('.live-timer .card-heading strong').textContent, '阅读')
  assert.equal(find('.live-timer .card-heading small').textContent, '1时23分')
  assert.equal(find('.live-timer .card-detail').textContent, '09:37 – 11:00')
  assert.equal(card.firstElementChild.className, 'card-heading')
  assert.equal(
    parseFloat(card.style.top) + parseFloat(card.style.height),
    parseFloat(find('.now-line').style.top) - 1,
  )
})
test('nearby pauses produce one day card and preserve the four real spans', async () => {
  const seen = await mount('day', { entries: [burst], extra: { timer: burst } })
  assert.equal(all('.time-block').length, 1)
  assert.match(find('.card-heading small').textContent, /<1分$/)
  assert.doesNotMatch(find('.track-head').textContent, /\d+:\d+:\d+/)
  await click(find('.time-block'))
  assert.equal(seen.panels[0].timer.value.ranges.length, 4)
})
test('a completed hand-drawn slot is a log, even at the current minute, and never inflates planned time', async () => {
  const seen = await mount('day', { entries: [] })
  await drag(dayGrid(), point(105, 350), point(105, 410), true)
  const { draft } = seen.panels[0]
  assert.equal(draft.kind, 'log')
  assert.deepEqual(draft.ranges, [[now - 3600000, now]])
  const report = daily([{ ...appointment, value: draft }], 'me', day, now)
  assert.equal(report.actual, 3600000)
  assert.equal(report.planned, 0)
  assert.equal(slotDraft(day, 630, now, 60).kind, 'plan')
  assert.equal(slotDraft(offset(day, -1), 1410, now, 30).kind, 'log')
  assert.equal(slotDraft(offset(day, 1), 20, now).kind, 'plan')
  assert.equal(daily([appointment], 'me', day, now).actual, 0)
})
for (const period of ['day', 'week']) {
  test(period + ' uses the synced clock at mouse release and double-click even if the UI tick is late', async () => {
    const seen = await mount(period, { phone: false, entries: [], extra: { now: now - 60000 } })
    const week = period === 'week'
    if (week) weekGrid()
    const lane = week ? find('.week-col.selected .own-lane') : dayGrid()
    const x = week ? 320 : 105
    const y = week ? 220 : 350
    const mouse = { button: 0, isPrimary: true, pointerType: 'mouse' }
    await act(async () => {
      dispatch(lane, 'dblclick', { ...mouse, ...point(x, y) })
      dispatch(lane, 'pointerdown', { ...mouse, ...point(x, y + 60) })
      dispatch(window, 'pointermove', { ...mouse, ...point(x, y) })
      dispatch(window, 'pointerup', { ...mouse, ...point(x, y) })
    })
    assert.equal(seen.panels.length, 2)
    for (const { draft } of seen.panels) {
      assert.equal(draft.kind, 'log')
      assert.deepEqual(draft.ranges, [[timeAt(day, 600), now]])
    }
  })
}

const editTime = (label, value) => act(async () => {
  const el = find('[aria-label="' + label + '"]')
  Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set.call(el, value)
  dispatch(el, 'input')
})
const spanning = { ...slotDraft(day, 630, now), title: '健身', cat: 'health', note: '室内' }
const shortTask = {
  id: 'short-task', owner: 'me', rev: 5,
  value: { kind: 'task', title: '健身', duration: 30, cat: 'health', note: '室内' },
}
for (const start of [570, 630]) {
  test('task selection keeps a manually edited end for a slot starting at ' + start, async () => {
    const draft = slotDraft(day, start, now)
    const seen = await mount('day', {
      entries: [shortTask], editor: { type: 'editor', draft },
    })
    const end = start === 570 ? '11:30' : '11:45'
    await editTime('结束时间', end)
    await click(find('.task-choices button'))
    assert.equal(find('[aria-label="结束时间"]').value, end)
    await act(async () => dispatch(find('form'), 'submit'))
    const [id, value, base] = seen.commits[0]
    assert.equal(id, shortTask.id)
    assert.deepEqual(base, shortTask)
    assert.equal(value.kind, 'plan')
    assert.equal(value.start, timeAt(day, start))
    assert.equal(value.end, timeAt(day, end))
  })
}
for (const fromList of [true, false]) {
  test((fromList ? 'list' : 'editor') + ' schedules tasks from the current synced minute', async () => {
    const seen = await mount('day', {
      entries: [shortTask], tasks: fromList,
      editor: fromList ? undefined : { type: 'editor', entry: shortTask },
      extra: { now: timeAt(day, 600), planner: { now: () => now } },
    })
    await click(find(fromList ? '.task-row [title="安排时间"]' : '.form-actions .secondary'))
    const { entry, assign, draft } = seen.panels[0]
    assert.equal(assign, true)
    assert.deepEqual(entry, shortTask)
    assert.deepEqual(draft, { ...spanning, start: now })
  })
}
test('clock rollback restores an automatic log to a plan when submitting a task', async () => {
  let clock = now
  const draft = slotDraft(day, 630, now, 30, shortTask.value)
  const seen = await mount('day', {
    editor: { type: 'editor', entry: shortTask, assign: true, draft },
    extra: { planner: { now: () => clock } },
  })
  assert.equal(find('.sheet-head h2').textContent, '补记时间')
  clock -= 3000
  await act(async () => dispatch(find('form'), 'submit'))
  assert.equal(seen.commits.length, 1)
  const [id, value, base] = seen.commits[0]
  assert.equal(id, shortTask.id)
  assert.deepEqual(base, shortTask)
  assert.deepEqual(value, { ...spanning, end: now })
})
test('clock rollback updates an automatic log in the open editor and preserves the interval', async () => {
  const draft = slotDraft(day, 630, now, 30, shortTask.value)
  await mount('day', {
    editor: { type: 'editor', draft },
    extra: { now: now - 3000, planner: { now: () => now - 3000 } },
  })
  assert.equal(find('.segments [aria-pressed=true]').textContent, '计划')
  assert.equal(find('[aria-label="结束时间"]').value, '11:00')
})
for (const linked of [false, true]) {
  test('clock rollback preserves ' + (linked ? 'linked' : 'explicit') + ' actual records', async () => {
    let clock = now
    const draft = slotDraft(day, 630, now, 30, shortTask.value)
    if (linked) draft.planId = appointment.id
    const seen = await mount('day', {
      editor: { type: 'editor', draft }, extra: { planner: { now: () => clock } },
    })
    if (!linked) await click(find('.segments button:last-child'))
    clock -= 3000
    await act(async () => dispatch(find('form'), 'submit'))
    assert.equal(seen.commits.length, 0)
    assert.equal(find('.problem').textContent, '实际记录不能晚于现在')
    clock = now
    await act(async () => dispatch(find('form'), 'submit'))
    assert.deepEqual(seen.commits[0][1], draft)
  })
}
test('a shared invitation remains a plan even after its end', async () => {
  const draft = { ...appointment.value, guest: 'partner', answer: 'pending' }
  const seen = await mount('day', { editor: { type: 'editor', draft } })
  await act(async () => dispatch(find('form'), 'submit'))
  assert.deepEqual(seen.commits[0][1], draft)
})
test('adjusting an unsaved range across now follows the final end, including off-grid minutes', async () => {
  const seen = await mount('day', { editor: { type: 'editor', fixedSpan: true, draft: spanning } })
  const selected = () => find('.segments [aria-pressed=true]').textContent
  assert.equal(selected(), '计划')
  await editTime('结束时间', '11:00')
  assert.equal(selected(), '实际记录')
  await editTime('结束时间', '11:01')
  assert.equal(selected(), '计划')
  await editTime('结束时间', '10:52')
  await act(async () => dispatch(find('form'), 'submit'))
  assert.deepEqual(seen.commits[0][1], {
    kind: 'log', title: '健身', cat: 'health', note: '室内',
    ranges: [[timeAt(day, 630), timeAt(day, 652)]],
  })
})
test('a deliberate plan stays a plan when its time changes into the past', async () => {
  const seen = await mount('day', { editor: { type: 'editor', draft: spanning } })
  await editTime('结束时间', '10:45')
  await click(find('.segments button:first-child'))
  await editTime('结束时间', '10:55')
  await act(async () => dispatch(find('form'), 'submit'))
  assert.deepEqual(seen.commits[0][1], { ...spanning, end: timeAt(day, 655) })
})
test('a task ending before submit becomes a new log without consuming its source', async () => {
  const task = { ...appointment, value: { kind: 'task', title: '健身', cat: 'health', duration: 60 } }
  let clock = now
  const seen = await mount('day', {
    editor: { type: 'editor', entry: task, draft: spanning, assign: true },
    extra: { planner: { now: () => clock } },
  })
  clock = spanning.end
  await act(async () => dispatch(find('form'), 'submit'))
  const [id, value, base] = seen.commits[0]
  assert.notEqual(id, task.id)
  assert.equal(base, undefined)
  assert.equal(value.kind, 'log')
  assert.deepEqual(value.ranges, [[spanning.start, spanning.end]])
})
test('editing an existing plan in the past keeps its kind and id', async () => {
  const seen = await mount('day', { editor: { type: 'editor', entry: appointment } })
  await editTime('结束时间', '10:20')
  await act(async () => dispatch(find('form'), 'submit'))
  assert.equal(seen.commits[0][0], appointment.id)
  assert.equal(seen.commits[0][1].kind, 'plan')
})
test('a past task can supply the title and category without overwriting the task or range', async () => {
  const task = { ...appointment, value: { kind: 'task', title: '统计', cat: 'work', duration: 45 } }
  const draft = slotDraft(day, 601, now, 30)
  const seen = await mount('day', {
    entries: [task],
    editor: { type: 'editor', fixedSpan: true, draft },
  })
  await click(find('.task-choices button'))
  await act(async () => dispatch(find('form'), 'submit'))
  const [id, value, base] = seen.commits[0]
  assert.notEqual(id, task.id)
  assert.equal(base, undefined)
  assert.equal(value.kind, 'log')
  assert.equal(value.cat, 'work')
  assert.deepEqual(value.ranges, draft.ranges)
})
test('past plans can be backfilled explicitly without editing the original', async () => {
  const seen = await mount('day', {
    entries: [appointment],
    editor: { type: 'editor', entry: appointment },
  })
  await click(find('.form-actions .secondary'))
  assert.equal(seen.panels[0].draft.kind, 'log')
  assert.equal(seen.panels[0].draft.planId, appointment.id)
  assert.equal(seen.commits.length, 0)
})
test('tray choices respect owners, omit private logs and notes, and keep pause segments when assigning', () => {
  const task = {
    ...appointment,
    id: 't',
    value: { kind: 'task', title: '去跑步', cat: 'health', duration: 30, note: 'secret' },
  }
  const rows = [
    appointment,
    theirs,
    task,
    session,
    { ...session, id: 'copy' },
    { ...session, id: 'hide', value: { ...session.value, hidden: true, title: 'hidden' } },
  ]
  const list = quickTimer(rows, 'me', makeLabels(rows, 'me'), now, burst)
  assert.deepEqual(
    [...list.choices.values()].map((r) => r.id),
    ['mine', 't', 'session'],
  )
  assert.doesNotMatch(list.message, /secret|hidden|练琴/)
  const changed = assignTimer(burst.value, appointment)
  assert.equal(changed.planId, 'mine')
  assert.equal(changed.ranges, burst.value.ranges)
  const fromTask = assignTimer(changed, task)
  assert.equal(fromTask.planId, undefined)
  assert.equal(fromTask.cat, 'health')
  assert.equal(startTimer(task, now).planId, undefined)
  assert.equal(startTimer(session, now).planId, undefined)
  assert.equal(startTimer(appointment, now).planId, 'mine')
})
const timerTask = {
  ...appointment,
  id: 'task-run',
  value: { kind: 'task', title: '跑步', cat: 'health', duration: 30 },
}
test('main timer separates free play from choosing an item', async () => {
  const starts = []
  const seen = await mount('day', { timer: true, extra: { start: (row) => starts.push(row) } })
  // Idle slots preserve the running layout without exposing inactive actions.
  assert.equal(find('.timer-name').textContent, '关联事项')
  assert.equal(all('.timer-status').length, 0)
  for (const selector of ['.timer-stop', '.timer-discard']) {
    const slot = find(selector)
    assert.equal(slot.getAttribute('aria-hidden'), 'true')
    assert.equal(slot.disabled, true)
  }
  await click(find('button.timer-title'))
  assert.equal(seen.panels[0].type, 'timerLink')
  assert.equal(starts.length, 0)
  await click(find('.timer-play'))
  assert.deepEqual(starts, [undefined])
})
test('the picker uses today even on a different calendar date and starts the selected plan', async () => {
  const starts = []
  await mount('month', {
    link: {},
    date: '2026-12-01',
    entries: [appointment, theirs, timerTask, session],
    extra: { start: (row) => starts.push(row) },
  })
  assert.equal(all('.timer-options button').length, 1)
  await click(find('.timer-options button'))
  assert.deepEqual(starts, [appointment])
})
test('reassigning a running stopwatch leaves the start and pauses intact and keeps the task', async () => {
  const timer = { ...burst, value: { ...burst.value, since: now - 1000 } }
  const seen = await mount('day', {
    link: { timerId: timer.id },
    entries: [timer, appointment, timerTask],
    extra: { timer },
  })
  await click(all('.timer-picker .segments button')[1])
  await click(find('.timer-options button'))
  assert.equal(seen.commits.length, 1)
  const [id, value, base] = seen.commits[0]
  assert.equal(id, timer.id)
  assert.equal(base, timer)
  assert.equal(value.title, timerTask.value.title)
  assert.equal(value.cat, timerTask.value.cat)
  assert.equal(value.planId, undefined)
  assert.equal(value.since, timer.value.since)
  assert.deepEqual(value.ranges, timer.value.ranges)
})
for (const unlink of [false, true])
  test(
    (unlink ? 'unlinking' : 'reusing a recent entry') + ' does not resume a paused timer',
    async () => {
      const seen = await mount('week', {
        link: { timerId: burst.id },
        entries: [burst, appointment, { ...session, id: 'yesterday' }],
        extra: { timer: burst },
      })
      if (unlink) await click(find('.timer-current button'))
      else {
        await click(all('.timer-picker .segments button')[2])
        await click(find('.timer-options button'))
      }
      assert.equal(seen.commits.length, 1)
      const [[id, value]] = seen.commits
      assert.equal(id, burst.id)
      assert.equal(value.since, null)
      assert.equal(value.planId, undefined)
      assert.deepEqual(value.ranges, burst.value.ranges)
      assert.equal(value.title, unlink ? '计时' : session.value.title)
    },
  )
test('the timer picker does not replace a timer that changed on a second device', async () => {
  await mount('day', { link: { timerId: 'finished' }, extra: { timer: burst } })
  assert.equal(all('.timer-options button').length, 0)
  assert.match(find('dialog [role=status]').textContent, /已更改/)
})
test('a task timer defaults to its own title and label at finish even when plans exist', async () => {
  const timer = { ...burst, value: assignTimer(burst.value, timerTask) }
  const seen = await mount('day', {
    entries: [appointment, timer, timerTask],
    finish: timer,
    extra: { timer },
  })
  assert.equal(find('input[aria-label="实际事项"]').value, '跑步')
  await act(async () => {
    dispatch(find('form'), 'submit')
  })
  const [[id, log]] = seen.commits
  assert.equal(id, timer.id)
  assert.equal(log.kind, 'log')
  assert.equal(log.cat, 'health')
  assert.equal(log.title, '跑步')
  assert.equal(log.planId, undefined)
  assert.deepEqual(log.ranges, timer.value.ranges)
})
test('week has exactly one column per person and no extra columns for pause fragments or conflicts', async () => {
  const clash = { ...appointment, id: 'clash', value: { ...appointment.value, title: '重叠' } }
  const seen = await mount('week', { phone: false, entries: [burst, appointment, clash, theirs] })
  assert.equal(all('.week-col').length, 7)
  assert.equal(all('.week-col .week-lane').length, 14)
  assert.equal(all('.own-lane .week-event.timer').length, 1)
  assert.equal(all('.peer-lane .week-event').length, 1)
  await click(find('.own-lane .week-group'))
  assert.equal(seen.panels[0].who, 'me')
  assert.equal(seen.panels[0].ids.length, 2)
})
test('removing a paused fragment requires confirmation and preserves its neighbours', async () => {
  const seen = await mount('week', { entries: [burst], finish: burst })
  assert.equal(find('.time-summary strong').textContent, '00:00:20')
  const row = all('.fragment button')[1]
  await click(row)
  assert.equal(seen.commits.length, 0)
  await click(row)
  assert.deepEqual(
    seen.commits[0][1].ranges,
    burst.value.ranges.filter((_, i) => i !== 1),
  )
})
test('single-fragment delete in a saved recording is draft-only until Save', async () => {
  const seen = await mount('day', {
    entries: [session],
    editor: { type: 'editor', entry: session },
  })
  await click(find('.fragment button'))
  assert.equal(seen.commits.length, 0)
  assert.equal(all('.times').length, 1)
  await act(async () => {
    dispatch(find('form'), 'submit')
  })
  assert.deepEqual(seen.commits[0][1].ranges, [session.value.ranges[1]])
})

const timerCopy = (ranges, since = null) => ({
  ...appointment,
  value: { ...startTimer(appointment, now), ranges, since },
})
const changed = (local, remote) => ({ local, remote, reason: 'changed' })
const totals = () => all('.conflict-clock b').map((n) => n.textContent)

test('timer comparison exposes second-level differences without resolving an old conflict', async () => {
  const conflicts = {
    old: changed(timerCopy([[now - 4500, now - 3000]]), timerCopy([[now - 4500, now - 2000]])),
    saved: changed(timerCopy([[now - 3601000, now]]), {
      ...appointment,
      value: { kind: 'log', title: '阅读', cat: 'study', ranges: [[now - 3600000, now]] },
    }),
  }
  const before = structuredClone(conflicts)
  let closed = false
  await mount('day', {
    conflicts: true,
    extra: { view: { data: { conflicts } }, close: () => (closed = true) },
  })
  assert.deepEqual(totals(), ['00:00:01', '00:00:02', '01:00:01', '01:00:00'])
  assert.match(find('.conflict').textContent, /本机 · 已暂停.*10:59:57.*已同步 · 已暂停.*10:59:58/)
  assert.doesNotMatch(find('.conflict').textContent, /不足 1 分钟|另一台设备/)
  assert.doesNotMatch(all('.conflict')[1].textContent, /用本机版/)
  await click(find('button[aria-label="关闭"]'))
  assert.ok(closed)
  assert.deepEqual(conflicts, before)
})

test('one clock sample updates running versions across a minute and leaves paused intervals fixed', async (ctx) => {
  const live = timerCopy([[now - 90000, now - 60000]], now - 29000)
  const conflicts = {
    run: changed(timerCopy([[now - 59000, now]]), live),
    other: changed(live, live),
  }
  let t = now + 750
  let tick
  ctx.mock.method(window, 'setTimeout', (fn, delay) => {
    assert.equal(delay, 255)
    tick = fn
  })
  await mount('day', {
    conflicts: true,
    extra: { view: { data: { conflicts } }, planner: { now: () => t } },
  })
  assert.match(find('.conflict').textContent, /已同步 · 计时中.*10:59:31 至今/)
  assert.deepEqual(totals(), ['00:00:59', '00:00:59', '00:00:59', '00:00:59'])
  t += 1000
  await act(async () => tick())
  assert.deepEqual(totals(), ['00:00:59', '00:01:00', '00:01:00', '00:01:00'])
})

test('missing, empty and sub-second versions stay distinct and ordinary conflicts keep their wording', async () => {
  const conflicts = {
    empty: changed(timerCopy([]), null),
    short: changed(timerCopy([[now - 1, now]]), { ...appointment, value: null }),
    plan: changed(appointment, appointment),
  }
  await mount('day', { conflicts: true, extra: { view: { data: { conflicts } } } })
  const [empty, short, plan] = all('.conflict')
  assert.match(empty.textContent, /暂无计时片段.*已删除或不可用/)
  assert.doesNotMatch(empty.textContent, /累计|00:00:00/)
  assert.match(short.textContent, /累计 不足 1 秒.*已删除或不可用/)
  assert.match(plan.textContent, /另一台设备也改了这条记录/)
  assert.doesNotMatch(plan.textContent, /累计/)
})

test('long timer comparisons show the last interval and retain earlier dates and hours', async () => {
  const midnight = timeAt(day, 0)
  const many = timerCopy([
    [midnight - 90000000, midnight - 2000],
    [midnight - 1000, midnight + 1500],
    [now - 1500, now],
  ])
  const conflicts = { long: changed(many, null) }
  await mount('day', { conflicts: true, extra: { view: { data: { conflicts } } } })
  assert.deepEqual(totals(), ['25:00:02'])
  assert.match(find('.conflict-version > .conflict-span').textContent, /10:59:58 – 11:00:00/)
  assert.equal(find('details').open, false)
  await click(find('summary'))
  assert.ok(find('details').open)
  assert.equal(all('details .conflict-span').length, 2)
  assert.match(find('details').textContent, /12月23日 23:59:59 – 12月24日 00:00:01/)
})
