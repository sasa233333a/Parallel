import test, { after, afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { createElement as h, act } from 'react'
import { createServer } from 'vite'
import { startTimer, toggleTimer } from '../src/model.ts'

const { window } = new JSDOM('<main></main>', { url: 'http://localhost/' })
const { document, localStorage } = window
Object.assign(globalThis, { window, document, IS_REACT_ACT_ENVIRONMENT: true })
const { createRoot } = await import('react-dom/client')
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true, include: [] },
  logLevel: 'error',
})
const { Context } = await vite.ssrLoadModule('/src/workspace.ts')
const { readPrefs, useViewPrefs } = await vite.ssrLoadModule('/src/viewPrefs.ts')
const { TimerSkinPicker } = await vite.ssrLoadModule('/src/TimerSkinPicker.tsx')
const { TimerControls } = await vite.ssrLoadModule('/src/Panels.tsx')
const now = Date.now()
const active = { id: 'run', owner: 'me', value: startTimer(undefined, now - 360001000) }
const paused = { ...active, value: toggleTimer(active.value, now) }
const planner = { now: () => now }
let root
const find = (selector) => document.querySelector(selector)
const pose = () => find('.timer-panel .timer-companion')?.dataset.pose
const select = (id) => act(async () => find('input[value=' + id + ']').click())
function View({ timer, timerSaves, compact }) {
  const local = useViewPrefs()
  const value = { ...local, timer, timerSaves, now, planner, labels: { style: () => ({}) } }
  return h(Context.Provider, { value }, h(TimerControls, { compact }), h(TimerSkinPicker))
}
async function show(timer, timerSaves = 0, compact = false) {
  root ??= createRoot(find('main'))
  await act(async () => root.render(h(View, { timer, timerSaves, compact })))
}
afterEach(async () => {
  if (root) await act(async () => root.unmount())
  root = null
  localStorage.clear()
})
after(async () => {
  await vite.close()
  window.close()
})

test('each device skin is opt-in, preserves the clock and changes only its view preference', async () => {
  const key = 'duallog-view-2'
  for (const timerSkin of [null, 'unknown', 4, {}, ['bear']]) {
    localStorage.setItem(key, JSON.stringify({ timerSkin, textSize: 'large' }))
    assert.equal(readPrefs().timerSkin, 'classic')
  }
  await show(paused)
  assert.equal(find('.timer-panel .timer-art'), null)
  const counter = find('.counter')
  for (const id of ['bear', 'capoo', 'classic']) {
    await select(id)
    assert.equal(readPrefs().timerSkin, id)
    assert.deepEqual(JSON.parse(localStorage.getItem(key)), { timerSkin: id, textSize: 'large' })
    assert.equal(find('input:checked').value, id)
    assert.equal(find('.counter'), counter)
    assert.equal(counter.textContent, '100:00:01')
    assert.equal(document.querySelectorAll('.timer-panel .timer-art').length, id === 'classic' ? 0 : 1)
    assert.equal(pose(), id === 'classic' ? undefined : 'paused')
  }
})

test('compact timer can change skins with storage blocked and keeps its accessible label', async (t) => {
  const denied = () => { throw Error('denied') }
  t.mock.method(window.Storage.prototype, 'getItem', denied)
  t.mock.method(window.Storage.prototype, 'setItem', denied)
  await show(active, 1, true)
  const name = find('.timer-title').getAttribute('aria-label')
  await select('capoo')
  assert.equal(find('.timer-title').getAttribute('aria-label'), name)
  assert.match(name, /100:00:01/)
  assert.equal(find('.timer-title .timer-art').getAttribute('aria-hidden'), 'true')
  assert.equal(pose(), 'running')
  assert.equal(find('[data-moving]'), null)
  await show(paused, 1, true)
  assert.equal(pose(), 'paused')
  await show(active, 1, true)
  assert.ok(find('[data-moving]'))
})

test('only a fresh local save celebrates and a new clock or skin consumes that feedback', async () => {
  await show(active, 2)
  await select('bear')
  assert.equal(pose(), 'running')
  await show(undefined, 2) // Timer disappeared by sync or discard.
  assert.equal(pose(), 'idle')
  await show(paused, 2)
  await show(undefined, 3)
  assert.equal(pose(), 'saved')
  assert.ok(find('.timer-panel .bear-paw'))
  await select('capoo')
  assert.equal(pose(), 'idle')
  await show(paused, 3)
  await show(undefined, 4)
  assert.equal(pose(), 'saved')
  assert.ok(find('.timer-panel .capoo-pencil'))
  await show(active, 4)
  await show(undefined, 4)
  assert.equal(pose(), 'idle')
  assert.equal(find('.timer-panel .capoo-pencil'), null)
})

test('Capoo keeps its closed smile on the clock and the resting kitten in settings', async () => {
  await show()
  await select('capoo')
  const artwork = () => find('.timer-panel .timer-art')
  const icon = () => find('input[value=capoo] + .timer-art')
  const idle = artwork().outerHTML
  assert.equal(artwork().querySelectorAll('ellipse').length, 2)
  assert.equal(find('.timer-panel .timer-skins'), null)
  const states = [
    [undefined, 0, 'idle'],
    [active, 0, 'running'],
    [paused, 0, 'paused'],
    [undefined, 1, 'saved'],
  ]
  for (const [timer, saves, expected] of states) {
    await show(timer, saves)
    assert.equal(pose(), expected)
    assert.equal(icon().outerHTML, idle)
    // Only the book and pencil use accent fills, never the face.
    const face = artwork().querySelector('.capoo-reader') ?? artwork().firstElementChild
    for (const part of face.querySelectorAll('[fill]')) {
      if (part.closest('.capoo-pencil')) continue
      assert.ok(['none', 'currentColor', 'white'].includes(part.getAttribute('fill')))
    }
  }
})

test('the same car and book stay in place on pause and use a separate slot from the controls', async () => {
  await show(active)
  for (const [skin, detail] of [['bear', '.plush-edge'], ['capoo', '.book-lines']]) {
    await select(skin)
    const art = find('.timer-buttons > .timer-companion > svg')
    const subject = art.querySelector(detail)
    assert.ok(subject)
    const frame = art.getAttribute('viewBox')
    await show(paused)
    assert.equal(pose(), 'paused')
    assert.equal(art.getAttribute('viewBox'), frame)
    assert.equal(find('.timer-panel ' + detail), subject)
    assert.equal(find('.timer-panel .capoo-pencil'), null)
    await show(active)
    assert.equal(pose(), 'running')
    assert.equal(find('.timer-panel ' + detail), subject)
  }
})
