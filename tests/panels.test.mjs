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

test('desktop panels share their insets and reserve one Windows caption', () => {
  for (const rule of rules) {
    for (const decl of rule.nodes) {
      if (decl.type !== 'decl') continue
      const where = `${decl.source.input.file}:${decl.source.start.line} ${decl}`
      if (/^--panel-(gap|pad-|header-|section-|title-)/.test(decl.prop)) {
        const caption = ['--panel-pad-top', '--panel-header-height'].includes(decl.prop)
        assert.ok(rule.selector === ':root' || (caption && rule.selector === '#root .app'), where)
      }
      if (rule.selectors.some((s) => /(?:^|[ >])\.(sidebar|right)$/.test(s))) {
        assert.doesNotMatch(decl.prop, /^(padding|margin)-/, where)
      }
    }
  }
  shared([':root'], {
    '--panel-gap': 'var(--space-2)',
    '--panel-pad-x': 'var(--space-4)',
    '--panel-pad-top': 'var(--space-4)',
    '--panel-pad-bottom': 'var(--space-4)',
    '--panel-header-height': '28px',
    '--panel-section-gap': 'var(--space-4)',
    '--panel-title-gap': 'var(--space-2)',
    '--rule': '1px solid var(--divider)',
  })
  shared(['#root .app'], {
    '--panel-pad-top': 'calc(var(--win-title) - var(--panel-gap))',
    '--panel-header-height': '24px',
  })
  shared(['.sidebar', '.right'], {
    margin: 'var(--panel-gap)',
    padding: 'var(--panel-pad-top) var(--panel-pad-x) var(--panel-pad-bottom)',
  })
  shared(['.sidebar-body', '.review-scroll'], {
    'margin-inline': 'calc(-1 * var(--panel-pad-x))',
    'padding-left': 'var(--panel-pad-x)',
  })
  shared(['.sidebar-body > *', '.review-scroll > .review'], {
    width: '100cqi',
  })
  shared(['.brand img'], { height: 'var(--panel-header-height)' })
  shared(['.right .timer-title'], {
    'min-height': 'var(--panel-header-height)',
  })
  shared(['.right > .timer-panel'], {
    'align-content': 'start',
    'margin-top': 'calc(-1 * var(--panel-pad-top))',
    'padding-block': 'var(--panel-pad-top) var(--panel-section-gap)',
    'border-bottom': 'var(--rule)',
  })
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
