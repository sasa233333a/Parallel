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
    throw new Error('Missing ' + name + ' in ' + get('.app')?.className + ' ' + innerWidth + '×' + innerHeight)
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
  const dates = () => {
    const fields = [...document.querySelectorAll('.sheet[open] .times .pilot-field')]
    if (fields.length !== 4) throw new Error('Missing start or end controls')
    const metrics = fields.map((field) => {
      const input = field.querySelector('input')
      const text = field.querySelector('.pilot-value')
      const value = text.textContent.trim()
      const raw = input.value
      if (!raw || value !== (input.type === 'time' ? raw.slice(0, 5) : raw.replaceAll('-', '/')))
        throw new Error('Date or time presentation')
      const box = field.getBoundingClientRect()
      const label = field.closest('.pilot-time-row').querySelector('.pilot-caption').getBoundingClientRect()
      const labelDelta = label.y + label.height / 2 - box.y - box.height / 2
      const range = document.createRange()
      range.selectNodeContents(text)
      const glyph = range.getBoundingClientRect()
      const offset = glyph.y + glyph.height / 2 - box.y - box.height / 2
      const horizontal = glyph.x + glyph.width / 2 - box.x - box.width / 2
      if (glyph.width > box.width + 1 || glyph.height > box.height + 1 || Math.abs(labelDelta) > 1 ||
          Math.abs(offset) > 3 || Math.abs(horizontal) > 2) throw new Error('Date or time centering')
      return { height: box.height, center: box.y + box.height / 2, raw, value,
               offset: Math.round(offset * 10) / 10, labelDelta, horizontal }
    })
    for (const i of [0,2]) {
      if (Math.abs(metrics[i].height - metrics[i+1].height) > 1 ||
          Math.abs(metrics[i].center - metrics[i+1].center) > 1) throw new Error('Date row alignment')
    }
    return JSON.stringify(metrics)
  }
  if (stage === 'check-click') {
    if (get('.sheet[open]')) return 'NSWindow.sendEvent'
    await click('.tools [aria-label="新建日程"]')
    return 'DOM after native hit test'
  }
  if (stage === 'editor') {
    await find('.sheet[open] .times input')
    await pause(350)
    return dates()
  }
  if (stage === 'dismiss') {
    await click('.sheet[open] [aria-label="关闭"]')
    await until('editor dismissed', () => !get('dialog[open]'))
    return 'closed'
  }
  if (stage === 'toolbar') {
    const field = await find('.tools [aria-label="新建日程"]')
    await pause(400)
    const rect = field.getBoundingClientRect()
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2
    const style = getComputedStyle(document.documentElement)
    const top = parseFloat(style.getPropertyValue('--mac-title-height'))
    const end = parseFloat(style.getPropertyValue('--mac-controls-end'))
    const logo = [...document.querySelectorAll('.brand')].find(e => e.offsetWidth)?.querySelector('img')
    const icon = logo?.getBoundingClientRect()
    if (!Number.isFinite(top) || !Number.isFinite(end) || (icon && icon.top < top && icon.left < end - 1))
      throw new Error('Traffic lights overlap')
    const stageRect = document.querySelector('.stage').getBoundingClientRect()
    if (stageRect.top > 1) throw new Error('Detached title bar')
    for (const node of document.querySelectorAll('.toolbar button,.toolbar input,.toolbar a,.pad-rail button,.sidebar button')) {
      const r = node.getBoundingClientRect()
      if (r.width && r.bottom > 0 && r.top < top && r.left < end - 1 && r.right > 0)
        throw new Error('Control in traffic light area: ' + node.className)
    }
    if ((rect.top < top - 1 && rect.left < end) || !field.contains(document.elementFromPoint(x, y)) ||
        document.documentElement.scrollWidth > innerWidth + 1) throw new Error('Blocked toolbar')
    return JSON.stringify([x, y, top, end])
  }
  if (stage === 'compact') {
    await until('compact window', () => innerWidth < 660 && get('.stage'))
    return 'compact'
  }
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
  const skin = stage === 'first' ? 'bear' : 'capoo'
  await click('.skin-choices input[value="' + skin + '"]')
  await find('.timer-panel[data-skin="' + skin + '"]')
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
    await type('.times [aria-label="开始时间"]', '09:15')
    await type('.times [aria-label="结束时间"]', '10:30')
    dates()
    await save()
    await click(card('阅读计划'))
    await type('.sheet .title-input', revised)
    const saved = JSON.parse(dates())
    if (saved[1].raw !== '09:15' || saved[3].raw !== '10:30') throw new Error('Time persistence')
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
