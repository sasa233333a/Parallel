import test from 'node:test'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import postcss from 'postcss'

const tokens = new Set([
  'surface',
  'group',
  'control',
  'inner',
  'circle',
  'pill',
  'tab',
  'dock',
  'sheet',
  'grouped-sheet',
  'settings-sheet',
  'event',
  'track-inner',
])
const allowed = new Set(['0', 'var(--sheet-radius)', ...Array.from(tokens, (key) => `var(--rad-${key})`)])
const windowsThumb = 'var(--rad-track-inner, calc(var(--rad-group) - var(--control-inset)))'
const levels = {
  event: ['.time-block', '.week-event', '.bundle', '.month-event', '.week-ghost', '.ghost'],
  surface: ['.pad-rail', '.picker-menu', '.toast', '.setting-group'],
  group: ['.server-origin', '.plan-reference', '.pad-rail .tabs button'],
  control: [
    'button',
    'input',
    'textarea',
    '.hour-button',
    '.field-button',
    '.segments',
    '.picker-option',
    '.line.choose-tag',
  ],
  inner: ['.segments button'],
  pill: ['.right .timer-title', '.timer-discard'],
  circle: ['.timer-buttons button', '.right .timer-buttons button::after'],
}
const expected = new Map(
  Object.entries(levels).flatMap(([level, selectors]) =>
    selectors.map((selector) => [selector, `var(--rad-${level})`]),
  ),
)
expected.set('.sheet', 'var(--sheet-radius)')
for (const column of ['.sidebar', '.right', '#root .app :is(.sidebar, .right)']) expected.set(column, '0')

function checkRadius(file, decl) {
  const { value, parent } = decl
  // The glass highlights trace the actual edge, including the sheet's square bottom corners.
  if (
    file === 'src/Glass.css' &&
    value === 'inherit' &&
    parent.selectors.every((s) => /::(before|after)$/.test(s))
  )
    return
  if (
    file === 'windows/Frame.css' &&
    value === windowsThumb &&
    parent.selectors.every((s) => s.includes('.period-segment'))
  )
    return
  const location = `${file}:${decl.source.start.line} ${parent.selector} { ${decl} }`
  assert.ok(
    postcss.list.space(value).every((part) => allowed.has(part)),
    location,
  )
  for (const selector of parent.selectors) {
    const target = selector.replace(/:has\(\.calendar-settings\)$/, '')
    const radius = expected.get(target)
    if (!radius) continue
    if (target === '.sheet' && value === `${radius} ${radius} 0 0`) continue
    assert.equal(value, radius, location)
  }
}

test('all CSS corners use registered radii and shared surface geometry', () => {
  const defined = new Set()
  for (const path of globSync(['**/*.css', '**/*.scss'], {
    exclude: ['node_modules/**', 'dist/**', 'ios/Native/Web/**', '.local/**'],
  })) {
    const file = path.replaceAll('\\', '/')
    const css = postcss.parse(readFileSync(path, 'utf8'), { from: path })
    css.walkDecls((decl) => {
      if (decl.prop === '--sheet-radius') {
        assert.equal(file, 'src/index.css')
        assert.match(decl.value, /^var\(--rad-(?:grouped-|settings-)?sheet\)$/)
      }
      if (decl.prop.startsWith('--rad-')) {
        const name = decl.prop.slice(6)
        assert.equal(file, 'src/index.css', decl.prop)
        assert.equal(decl.parent.selector, ':root', decl.prop)
        assert.ok(!defined.has(name), `Duplicate radius token ${decl.prop}`)
        if (name === 'pill') assert.equal(decl.value, '9999px')
        else assert.doesNotMatch(decl.value, /[\d.]px\b/i, decl.prop)
        defined.add(name)
      }
      // Include physical and logical corner longhands, also inside media/container queries.
      if (/^(?:-\w+-)?border-(?:[a-z]+-[a-z]+-)?radius$/i.test(decl.prop)) checkRadius(file, decl)
    })
  }
  assert.deepEqual(defined, tokens)
})

test('component code cannot bypass the radius scale', () => {
  for (const file of globSync(['**/*.{js,jsx,ts,tsx,html}'], {
    exclude: ['node_modules/**', 'dist/**', 'ios/Native/Web/**', '.local/**'],
  })) {
    const source = readFileSync(file, 'utf8')
    assert.doesNotMatch(
      source,
      /\bborder(?:[A-Z]\w*)?Radius\b|\bborder-(?:[a-z]+-)*radius\b|\brounded-/,
      file,
    )
  }
})

test('nested controls and sheets use the actual content insets', () => {
  const values = new Map()
  for (const file of ['src/index.css', 'src/CalendarSettings.css']) {
    postcss.parse(readFileSync(file, 'utf8')).walkDecls(/^--/, (d) => {
      values.set(d.prop, d.value)
    })
  }
  for (const [outer, inner, inset] of [
    ['sheet', 'control', 'surface-inset'],
    ['grouped-sheet', 'group', 'surface-inset'],
    ['settings-sheet', 'surface', 'surface-inset'],
    ['surface', 'control', 'space-2'],
    ['dock', 'tab', 'dock-inset'],
  ]) {
    assert.equal(values.get('--rad-' + outer), `calc(var(--rad-${inner}) + var(--${inset}))`)
  }
  assert.equal(values.get('--row-padding'), 'var(--space-2)')
  assert.equal(values.get('--rad-inner'), 'calc(var(--rad-control) - var(--control-inset))')
  assert.equal(values.get('--rad-track-inner'), 'calc(var(--rad-group) - var(--control-inset))')
})
