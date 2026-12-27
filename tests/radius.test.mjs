import test from 'node:test'
import assert from 'node:assert/strict'
import { globSync, readFileSync } from 'node:fs'
import postcss from 'postcss'

const tokens = new Set(['surface', 'group', 'control', 'inner', 'circle', 'pill', 'tab', 'dock'])
const allowed = new Set(['0', ...Array.from(tokens, (key) => `var(--rad-${key})`)])
const windowsThumb = 'calc(var(--rad-group) - var(--control-inset))'
const levels = {
  surface: ['.sheet', '.pad-rail', '.picker-menu', '.toast'],
  group: ['.setting-group', '.server-origin'],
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
  const files = globSync('**/*.css', {
    exclude: ['**/node_modules/**', '**/dist/**', '**/.local/**', '**/DerivedData/**', 'ios/Native/Web/**'],
  })
  let corners = 0
  for (const path of files) {
    const file = path.replaceAll('\\', '/')
    const css = postcss.parse(readFileSync(path, 'utf8'), { from: path })
    css.walkDecls((decl) => {
      if (decl.prop.startsWith('--rad-')) {
        const name = decl.prop.slice(6)
        assert.equal(file, 'src/index.css', decl.prop)
        assert.equal(decl.parent.selector, ':root', decl.prop)
        assert.ok(!defined.has(name), `Duplicate radius token ${decl.prop}`)
        if (name === 'pill') assert.equal(decl.value, '999px')
        else assert.doesNotMatch(decl.value, /[\d.]px\b/i, decl.prop)
        defined.add(name)
      }
      // Include physical and logical corner longhands, also inside media/container queries.
      if (/^(?:-\w+-)?border-(?:[a-z]+-[a-z]+-)?radius$/i.test(decl.prop)) {
        checkRadius(file, decl)
        corners++
      }
    })
  }
  assert.deepEqual(defined, tokens)
  console.log(`Audited ${corners} corner declarations in ${files.length} CSS source files`)
})
