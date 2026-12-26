import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import { JSDOM } from 'jsdom'
import { createServer } from 'vite'
import { createElement as h, act } from 'react'
import { timeAt } from '../src/model.ts'
import { Planner } from '../src/sync.ts'

const { window } = new JSDOM('<main></main>', { url: 'http://localhost/' })
const { document, localStorage } = window
Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
window.HTMLDialogElement.prototype.showModal ||= function () { this.open = true }
window.HTMLDialogElement.prototype.close ||= function () { this.open = false }
const { createRoot } = await import('react-dom/client')
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] },
  logLevel: 'error',
})
const { Context } = await vite.ssrLoadModule('/src/workspace.ts')
const { CalendarSettings } = await vite.ssrLoadModule('/src/CalendarSettings.tsx')
const { readPrefs, useViewPrefs } = await vite.ssrLoadModule('/src/viewPrefs.ts')
const { WeekCanvas } = await vite.ssrLoadModule('/src/WeekCanvas.tsx')
const day = '2026-12-21'
const now = timeAt(day, 11 * 60)
const key = 'duallog-view-2'
const find = (selector) => {
  const node = document.querySelector(selector)
  assert.ok(node, 'missing ' + selector)
  return node
}
function dispatch(node, type, props = {}) {
  const event = new window.Event(type, { bubbles: true, cancelable: true })
  node.dispatchEvent(Object.assign(event, props))
}

let root
afterEach(async () => {
  if (root) await act(async () => root.unmount())
  root = null
  localStorage.clear()
  delete document.documentElement.dataset.textSize
})
after(async () => {
  await vite.close()
  window.close()
})

function LocalSettings() {
  const local = useViewPrefs()
  return h(Context.Provider, {
    value: { ...local, now, close() {}, filters: { choices: [] } },
  }, h(CalendarSettings))
}

test('text size is applied on mount, changes live and persists with other local preferences', async () => {
  assert.equal(readPrefs().textSize, 'standard')
  for (const invalid of ['{', '{}', '{"textSize":3}', '{"textSize":"huge"}', '{"textSize":null}']) {
    localStorage.setItem(key, invalid)
    assert.equal(readPrefs().textSize, 'standard')
  }
  localStorage.setItem(key, JSON.stringify({ period: 'week', textSize: 'large' }))
  root = createRoot(find('main'))
  await act(async () => root.render(h(LocalSettings)))
  const slider = find('input[type=range][aria-label="文字大小"]')
  assert.equal(slider.value, '2')
  assert.equal(document.documentElement.dataset.textSize, 'large')
  assert.equal(slider.min, '0')
  assert.equal(slider.max, '3')
  assert.equal(slider.step, '1')
  const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set
  const ids = ['small', 'standard', 'large', 'extra-large']
  for (const [i, label] of ['小', '标准', '大', '特大'].entries()) {
    await act(async () => {
      setValue.call(slider, String(i))
      dispatch(slider, 'input')
    })
    assert.equal(slider.getAttribute('aria-valuetext'), label)
    assert.equal(find('.text-size-heading span').textContent, label)
    assert.equal(document.documentElement.dataset.textSize, ids[i])
    assert.equal(readPrefs().textSize, ids[i])
    assert.equal(JSON.parse(localStorage.getItem(key)).period, 'week')
  }
})

test('blocked local storage still permits live text size changes', async (t) => {
  const denied = () => { throw new Error('storage denied') }
  t.mock.method(window.Storage.prototype, 'getItem', denied)
  t.mock.method(window.Storage.prototype, 'setItem', denied)
  root = createRoot(find('main'))
  await act(async () => root.render(h(LocalSettings)))
  const slider = find('.text-size input')
  assert.equal(slider.getAttribute('aria-valuetext'), '标准')
  await act(async () => {
    slider.stepUp()
    dispatch(slider, 'input')
  })
  assert.equal(document.documentElement.dataset.textSize, 'large')
})

test('two tabs only persist the fields each changes, even after mounting with stale values', async () => {
  function Tab({ id }) {
    const { prefs, settings } = useViewPrefs()
    const change = id === 'calendar'
      ? { period: 'week', height: 108 }
      : { textSize: prefs.textSize === 'standard' ? 'extra-large' : 'large' }
    return h('button', { id, onClick: () => settings(change) }, prefs.textSize)
  }
  localStorage.setItem(key, JSON.stringify({ period: 'day', textSize: 'standard', future: 1 }))
  root = createRoot(find('main'))
  await act(async () => root.render(h('div', null, h(Tab, { id: 'display' }), h(Tab, { id: 'calendar' }))))
  await act(async () => find('#display').click())
  assert.equal(find('#calendar').textContent, 'standard')
  await act(async () => find('#calendar').click())
  assert.equal(readPrefs().textSize, 'extra-large')
  await act(async () => find('#display').click())
  assert.deepEqual(JSON.parse(localStorage.getItem(key)), {
    period: 'week', textSize: 'large', height: 108, future: 1,
  })
})

test('device text size stays out of calendar changes, including queued edits', async (t) => {
  localStorage.setItem(key, JSON.stringify({ textSize: 'extra-large' }))
  assert.equal(readPrefs().textSize, 'extra-large')
  const device = new Planner('type-size', process.env.QA_ORIGIN, false)
  await device.init()
  await device.login('type-size@example.test', 'test-calendar-only', 'type-size')
  const room = t.mock.method(device, 'room')
  await device.save('local-display-test', {
    kind: 'plan', title: '晨读', cat: 'study', start: timeAt(day, 540), end: timeAt(day, 600),
  })
  await device.sync()
  assert.equal(device.view.status, 'online', device.view.issue)
  const payloads = room.mock.calls.filter(({ arguments: [path] }) => path === 'changes')
  assert.ok(payloads.some(({ arguments: [, body] }) => body.ops?.length))
  for (const { arguments: [, body] } of payloads) {
    assert.doesNotMatch(JSON.stringify(body), /textSize|extra-large|duallog-view-2/)
  }
})

test('paired week drag shows both times, clears on release and keeps the 15-minute draft', async () => {
  const panels = []
  const value = {
    prefs: { ...readPrefs(), period: 'week', height: 60, textSize: 'extra-large' },
    now, day, today: day, me: 'me', other: 'peer', view: {},
    planner: { now: () => now }, open: (panel) => panels.push(panel), pickDay() {},
  }
  root = createRoot(find('main'))
  await act(async () => root.render(h(Context.Provider, { value }, h(WeekCanvas, {
    data: { first: day, byDay: new Map() }, locate: { serial: 0 }, turn() {},
  }))))
  const scroller = find('.week-canvas')
  scroller.getBoundingClientRect = () => ({ top: 0, bottom: 650 })
  find('.week-columns').getBoundingClientRect = () => ({ left: 0, top: -380, width: 1050 })
  scroller.scrollTop = 380
  const mouse = { pointerType: 'mouse', isPrimary: true, button: 0, clientX: 35 }
  await act(async () => {
    dispatch(find('.own-lane'), 'pointerdown', { ...mouse, clientY: 160 })
    dispatch(window, 'pointermove', { ...mouse, clientY: 175 })
  })
  const label = find('.week-ghost[data-mode="create"] .week-ghost-range')
  assert.equal(label.textContent, '09:00 – 09:15')
  assert.equal(label.style.top, '')
  assert.equal(find('.week-ghost').style.top, '540px')
  await act(async () => dispatch(window, 'pointerup', { ...mouse, clientY: 175 }))
  assert.equal(document.querySelector('.week-ghost-range'), null)
  assert.deepEqual(panels[0].draft.ranges, [[timeAt(day, 540), timeAt(day, 555)]])

  // At midnight there is no room above the selection for a floating label.
  find('.week-columns').getBoundingClientRect = () => ({ left: 0, top: 60, width: 1050 })
  scroller.scrollTop = 0
  await act(async () => {
    dispatch(find('.own-lane'), 'pointerdown', { ...mouse, clientY: 60 })
    dispatch(window, 'pointermove', { ...mouse, clientY: 75 })
  })
  const midnight = find('.week-ghost-range')
  assert.equal(midnight.textContent, '00:00 – 00:15')
  assert.ok(parseFloat(midnight.style.top) > parseFloat(find('.week-ghost').style.height))
  await act(async () => dispatch(window, 'keydown', { key: 'Escape' }))
  assert.equal(document.querySelector('.week-ghost-range'), null)
  assert.equal(panels.length, 1)
})
