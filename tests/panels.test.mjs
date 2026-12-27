import test from 'node:test'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import postcss from 'postcss'

const rules = []
for (const path of globSync(['src/**/*.css', 'windows/**/*.css'])) {
  const css = postcss.parse(readFileSync(path, 'utf8'), { from: path })
  css.walkRules((rule) => rules.push(rule))
}

// Require a shared declaration, including when a media query adds an override.
function shared(selectors, properties) {
  for (const [prop, value] of Object.entries(properties)) {
    const matches = rules
      .filter((rule) => selectors.some((s) => rule.selectors.includes(s)))
      .flatMap((rule) => rule.nodes.filter((node) => node.prop === prop))
    assert.ok(matches.length, `Missing ${prop} on ${selectors.join(', ')}`)
    for (const decl of matches) {
      const where = `${decl.source.input.file}:${decl.source.start.line} ${decl}`
      for (const s of selectors) assert.ok(decl.parent.selectors.includes(s), where)
      assert.equal(decl.value, value, where)
    }
  }
}

test('current time stays below events, groups and reaction controls without taking input', () => {
  const layer = (s) => Number(rules.filter((r) => r.selectors.includes(s))
    .flatMap((r) => r.nodes.filter((d) => d.prop === 'z-index')).at(-1)?.value)
  for (const [line, cards] of [
    ['.now-line', ['.time-block', '.bundle', '.reaction-day']],
    ['.week-now', ['.week-event', '.week-group', '.reaction-week']],
  ]) {
    shared([line], { 'pointer-events': 'none' })
    for (const card of cards) assert.ok(layer(line) < layer(card), card)
  }
  shared([':is(.time-block, .week-event)[data-at-now]'], { '--event-base': 'var(--page)' })
})

test('flush desktop columns share insets and reserve one Windows caption', () => {
  for (const rule of rules) {
    for (const decl of rule.nodes) {
      if (decl.type !== 'decl') continue
      const where = `${decl.source.input.file}:${decl.source.start.line} ${decl}`
      if (/^--panel-(gap|pad-|header-|section-|title-)/.test(decl.prop)) {
        const caption = decl.prop === '--panel-pad-top'
        assert.ok(rule.selector === ':root' || (caption && rule.selector === '#root .app .right'), where)
      }
      if (rule.selectors.some((s) => /(?:^|[ >])\.(sidebar|right)$/.test(s))) {
        assert.doesNotMatch(decl.prop, /^(padding|margin)-/, where)
      }
    }
  }
  shared([':root'], {
    '--panel-gap': '0px',
    '--panel-pad-x': 'var(--space-4)',
    '--panel-pad-top': 'var(--space-4)',
    '--panel-pad-bottom': 'var(--space-4)',
    '--panel-header-height': '28px',
    '--panel-section-gap': 'var(--space-4)',
    '--panel-title-gap': 'var(--space-2)',
    '--rule': '1px solid var(--divider)',
  })
  shared(['#root .app .right'], {
    '--panel-pad-top': 'calc(32px + var(--space-2))',
  })
  shared(['.sidebar', '.right'], {
    margin: '0',
    padding: 'var(--panel-pad-top) var(--panel-pad-x) var(--panel-pad-bottom)',
    'border-radius': '0',
    background: 'var(--rail-base)',
  })
  shared(['.sidebar'], { 'border-right': 'var(--rule)' })
  shared(['.right'], { 'border-left': 'var(--rule)' })
  for (const rule of rules.filter((r) => r.source.input.file.endsWith('Glass.css'))) {
    assert.doesNotMatch(rule.selector, /\.(sidebar|right)(?=[,):]|$)/, 'No floating column glass or rim')
  }
  shared(['.sidebar-body', '.review-scroll'], {
    'margin-inline': 'calc(-1 * var(--panel-pad-x))',
    'padding-left': 'var(--panel-pad-x)',
  })
  shared(['.sidebar-body > *', '.review-scroll > .review'], {
    width: '100cqi',
  })
  shared(['.brand img'], { height: 'var(--panel-header-height)' })
  shared(['.right .timer-title'], {
    height: 'var(--panel-header-height)',
    'min-height': '28px',
    'padding-inline': '11px',
    'border-radius': 'var(--rad-pill)',
  })
  shared(['.right > .timer-panel'], {
    'flex-direction': 'column',
    'margin-top': 'calc(-1 * var(--panel-pad-top))',
    'padding-top': 'var(--panel-pad-top)',
    'border-bottom': 'var(--rule)',
  })
})

test('the day glass spans the scroll gutter without filtering the sticky controls a second time', () => {
  const pane = '.stage:has(> .day-scroll)::before'
  shared([pane], {
    height: 'calc(var(--underlap, 0px) + var(--day-head))',
    'pointer-events': 'none',
    'box-shadow': '0 1px var(--divider)',
  })
  shared(['.track-head'], { position: 'sticky', height: 'var(--day-head)' })
  shared(['.day-scroll'], { 'scroll-padding-top': 'calc(var(--day-head) + var(--underlap, 0px))' })
  const filters = rules.filter((r) =>
    r.nodes.some((d) => d.prop === 'backdrop-filter' && d.value !== 'none'))
  assert.equal(filters.filter((r) => r.selectors.includes(pane)).length, 1)
  for (const r of filters)
    for (const s of r.selectors) {
      assert.doesNotMatch(s, /\.(track-head|my-head|partner-head|axis-label)\b/)
      if (s.endsWith('.calendar-toolbar::before')) assert.fail('Toolbar glass must exclude day view')
    }
})

test('desktop timer actions stay 52px across poses, with the classic short-screen exception', () => {
  const diameters = []
  for (const rule of rules) {
    for (const decl of rule.nodes) {
      if (decl.prop === '--timer-diameter') {
        diameters.push([rule.selector, rule.parent.params, decl.value])
      }
      if (rule.selector.includes('.right') && /\.timer-(buttons|play|stop)/.test(rule.selector)
          && /^(width|height)$/.test(decl.prop) && !rule.selector.endsWith(' svg'))
        assert.equal(decl.value, 'var(--timer-diameter)', rule.selector)
    }
  }
  assert.deepEqual(diameters, [
    ['.right > .timer-panel', undefined, '52px'],
    ['.right > .timer-panel:not([data-skin])', '(height <= 720px)', '48px'],
  ])
  shared(['.right .timer-buttons button'], { width: 'var(--timer-diameter)', height: 'var(--timer-diameter)' })
  shared(['.right .timer-buttons'], { height: 'var(--timer-diameter)', 'margin-top': '18px', '--spread': 'var(--space-4)' })
  shared(['.right .timer-copy'], { gap: '14px' })
  shared(['.right .counter'], { 'line-height': '1.04', 'letter-spacing': '-0.042em' })
  shared(['.timer-discard'], { height: '22px', 'margin-top': 'var(--space-2)' })
})

test('panel separators, title typography and vertical spacing stay paired', () => {
  shared(['.range-report > .agenda'], {
    'margin-top': 'var(--panel-section-gap)',
    'padding-top': 'var(--panel-section-gap)',
    'border-top': 'var(--rule)',
  })
  shared(['.right .journal', '.right .range-report .time-details'], {
    'margin-top': 'var(--panel-section-gap)',
  })
  shared(['.sidebar .tasks', '.sidebar-body > .account-link'], {
    'border-top': 'var(--rule)',
  })
  shared(['.sidebar :is(.month, .label-sidebar, .tasks)'], {
    'padding-block': 'var(--panel-section-gap)',
  })
  for (const selector of ['.sidebar-body > .account-link', '.review-scroll']) {
    shared([selector], { 'padding-top': 'var(--panel-section-gap)' })
  }
  const review = ['.right .journal > span', '.right .agenda-date', '.right .time-details h3']
  shared(['.month strong', '.panel-title h2', ...review], {
    'font-size': 'var(--text-title)',
    'font-weight': '600',
    'line-height': '1.45',
  })
  shared(['.sidebar .month > .row', '.panel-title', ...review], {
    'min-height': 'var(--control)',
    'margin-bottom': 'var(--panel-title-gap)',
  })
})
