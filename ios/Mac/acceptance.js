// Function body for WKWebView.callAsyncJavaScript. It can only run on the
// disposable calendar selected by the explicit --check-* process arguments.
async function _verify(stage) {
  const get = (selector) => document.querySelector(selector)
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const until = async (name, read) => {
    for (let attempt = 0; attempt < 240; attempt++) {
      const found = read()
      if (found) return found
      if (get('.warning,.problem')) throw new Error('Unexpected warning at ' + name)
      await pause(50)
    }
    throw new Error('Missing ' + name)
  }
  const find = (selector) => until(selector, () => get(selector))
  const key = (key) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
  const click = async (selector) => (await find(selector)).click()
  const type = async (selector, value) => {
    const field = await find(selector)
    field.focus()
    if (document.activeElement !== field) throw new Error('Focus ' + selector)
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value').set.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
    await pause(120)
    field.blur()
  }
  const save = async () => {
    await click('.sheet[open] button[type=submit]:enabled')
    await until('dismissal', () => !get('dialog[open]'))
  }
  const currentDay = () => get('.my-track')?.dataset.taskDay
  const card = (name) => '.time-block[aria-label^="' + name + '，"]'
  const revised = '周末阅读计划'
  const note = '整理了阅读笔记，明天继续。'
  const report = '.review .journal textarea'
  await find('.app')
  if (document.documentElement.dataset.mac !== 'true' || location.protocol !== 'file:')
    throw new Error('Expected bundled Mac content')
  if (stage === 'reopened') {
    await find('.stage .my-track')
    await find('.timer-play')
    return 'ready'
  }
  if (stage === 'narrow') {
    await find('.app.pad .pad-rail')
    await until('resized sidebar', () => innerWidth <= 850 && get('.stage').clientWidth > 440)
    return 'resized'
  }
  await find('.app.full .right .review')
  await find('.app.full .sidebar')
  const date = await until('calendar', currentDay)
  const target = stage === 'first' ? 'light' : 'dark'
  // Drive the actual preference picker, including on runners that don't
  // propagate a per-application appearance override to the renderer.
  await click('.tools [aria-label="日历显示"]')
  await click('.appearance .picker-button')
  const theme = target === 'dark' ? '深色' : '浅色'
  const option = await until('appearance choice', () =>
    [...document.querySelectorAll('.picker-option')].find((node) => node.textContent.trim() === theme))
  option.click()
  await until('theme applied', () => document.documentElement.dataset.theme === target)
  await click('.sheet[open] [aria-label="关闭"]')
  await until('settings closed', () => !get('dialog[open]'))
  await pause(150)
  if (stage === 'first') {
    key('ArrowRight')
    await until('next day', () => currentDay() && currentDay() !== date)
    key('n')
    await type('.sheet .title-input', '阅读计划')
    await save()
    await click(card('阅读计划'))
    await type('.sheet .title-input', revised)
    await save()
    await find(card(revised))
    await click('.date-controls .today')
    await until('today', () => currentDay() === date)
    await click('.timer-play[aria-label="开始计时"]:enabled')
    await find('.running .timer-play:enabled')
    await pause(1300)
    await click('.timer-play[aria-label="暂停"]:enabled')
    await find('.timer-play[aria-label="继续"]:enabled')
    await type(report, note)
  } else {
    await until('restored journal', () => get(report)?.value === note)
    await find('.timer-play[aria-label="继续"]:enabled')
    await click('.date-controls [aria-label="后一天"]')
    await find(card(revised))
    await click('.date-controls .today')
    await until('today after restart', () => currentDay() === date)
    await click('.timer-play[aria-label="继续"]:enabled')
    await find('.running .timer-stop:enabled')
    await pause(1200)
    await click('.running .timer-stop:enabled')
    await find('.sheet[open] .time-summary')
    if (!get('.sheet .title-input')) await click('.sheet .segments button:last-child')
    await type('.sheet .title-input', '整理阅读笔记')
    await save()
    await find('.timer-play[aria-label="开始计时"]')
    await until('review time', () => {
      const total = get('.review .record-total strong')?.textContent
      return total && total !== '0分'
    })
  }
  await pause(350)
  get('.toast [aria-label="关闭提示"]')?.click()
  await pause(350)
  if (get('.warning, .problem') || document.documentElement.scrollWidth > innerWidth + 1)
    throw new Error('Window layout or storage failure')
  return target
}
