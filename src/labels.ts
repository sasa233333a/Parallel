import type { CSSProperties } from 'react'
import { belongs, categories, categoryKeys, labelId, ofKind } from './model.ts'
import type { BuiltIn, Category, Entry, Label } from './model.ts'

const baseColors: Record<BuiltIn, string> = {
  study: '#116cd7',
  work: '#0d846c',
  life: '#ba6810',
  health: '#d8403c',
  rest: '#6657d5',
  social: '#bd3978',
}
export const palette = [
  ...Object.values(baseColors),
  '#0485a8',
  '#926049',
  '#606b7a',
  '#ac4dc9',
  '#8b8208',
  '#2d8651',
]
export function validTitle(title: string) {
  return title.trim().length > 0 && Array.from(title.trim()).length <= 24
}
export function labelColor(color: string) {
  // Keep user-picked colors legible against both the light and dark canvases.
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255)
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return {
    '--cat': 'color-mix(in srgb, ' + color + ' var(--label-weight, 100%), var(--ink))',
    '--light-weight': Math.min(100, Math.round(60 / Math.max(0.01, y))) + '%',
    '--dark-weight': Math.min(100, Math.round(54 / Math.max(0.01, 1 - y))) + '%',
  } as CSSProperties
}
export function makeLabels(entries: Entry[], me: string) {
  const byId = new Map(ofKind(entries, 'label').map((e) => [e.id, e]))
  const built = new Map<Category, Label>(
    categoryKeys.map((cat) => [
      cat,
      { kind: 'label', cat, title: categories[cat], color: baseColors[cat], archived: false },
    ]),
  )
  const mine = new Map(built)
  const foreign = new Map<Category, Label>()
  for (const entry of byId.values()) {
    const v = entry.value
    if (entry.owner === me) mine.set(v.cat, v)
    else foreign.set(v.cat, v)
  }
  // Each device can receive the same changes in a different order.
  const all = [
    ...categoryKeys.map((cat) => mine.get(cat)!),
    ...Array.from(mine.values())
      .filter((label) => !built.has(label.cat))
      .sort((a, b) => a.title.localeCompare(b.title, 'zh-CN') || a.cat.localeCompare(b.cat)),
  ]
  const active = all.filter((item) => !item.archived)
  // A concurrent archive on two devices may leave no active labels. Allow restoration.
  const first = active[0]?.cat ?? all[0].cat
  function get(cat: Category, owner = me): Label {
    const explicit = byId.get(labelId(owner, cat))?.value
    return (
      explicit ??
      built.get(cat) ??
      (owner === me ? foreign.get(cat) : undefined) ?? {
        kind: 'label',
        cat,
        title: '其他',
        color: '#606b7a',
        archived: false,
      }
    )
  }
  function style(cat: Category, owner = me): CSSProperties {
    const v = get(cat, owner)
    return built.get(cat)?.color === v.color ? {} : labelColor(v.color)
  }
  return { all, active, first, get, style, source: (cat: Category) => byId.get(labelId(me, cat)) }
}
export type Labels = ReturnType<typeof makeLabels>
export type FilterLabel = Label & { owner: string; id: string }
export function labelView(
  entries: Entry[],
  labels: Labels,
  me: string,
  single: boolean,
  selection: string,
) {
  const options = new Map<string, FilterLabel>()
  const mine = new Map(labels.all.map((v) => [v.cat, v]))
  function add(v: Label, owner: string) {
    const id = labelId(owner, v.cat)
    if (!options.has(id)) options.set(id, { ...v, owner, id })
    return id
  }
  for (const l of labels.active) add(l, me)
  const membership = new Map<string, string>()
  for (const r of entries) {
    const v = r.value
    if (
      v.kind === 'label' ||
      v.kind === 'journal' ||
      v.kind === 'task' ||
      (v.kind === 'log' && v.hidden)
    )
      continue
    if (single && !belongs(r, me)) continue
    const label = labels.get(v.cat, r.owner)
    const own = mine.get(v.cat)
    // Match shared tags while still handling older, unmerged offline data.
    const id = own && own.title === label.title ? add(own, me) : add(label, r.owner)
    membership.set(r.id, id)
  }
  const active = options.get(selection)
  const rows = entries.filter(
    (r) =>
      r.value.kind === 'task' ||
      (membership.has(r.id) && (!active || membership.get(r.id) === selection)),
  )
  return { choices: Array.from(options.values()), active, rows }
}
