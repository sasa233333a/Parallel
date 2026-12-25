import { LOCAL, MINUTE, isCategory, labelId, clock, iso, timeAt, rangesOf } from './model.ts'
import type { Category, Entry, Value } from './model.ts'
import { edit, viewRows } from './sync.ts'
import type { Planner, Store } from './sync.ts'

type OldEvent = {
  id?: string
  owner?: string
  date?: string
  title?: string
  start?: string
  end?: string
  note?: string
  dur?: number
  cat?: string
  status?: string
  source?: string
  actualStart?: string
  actualEnd?: string
  actualSeconds?: number
}
type Old = { events?: OldEvent[]; inbox?: OldEvent[]; dailyJournal?: string; activeDate?: string }
export type Pick = { from: string; name: string; data: Value; partner?: boolean }
function parse(key: string) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null')
  } catch {
    return null
  }
}
async function oldKey(name: string) {
  return new Promise<unknown>((resolve) => {
    try {
      const req = indexedDB.open('paper-gap-duallog-db')
      req.onerror = () => resolve(undefined)
      req.onupgradeneeded = () => req.transaction?.abort()
      req.onsuccess = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('kv')) {
          db.close()
          resolve(undefined)
          return
        }
        const r = db.transaction('kv').objectStore('kv').get(name)
        r.onsuccess = () => resolve(r.result?.value)
        r.onerror = () => resolve(undefined)
        db.close()
      }
    } catch {
      resolve(undefined)
    }
  })
}
export function convert(old: Old) {
  const result: Pick[] = []
  const catFor = (c?: string): Category => (isCategory(c) ? c : c === 'shared' ? 'social' : 'life')
  const date = (s?: string) =>
    [s, old.activeDate].find((t) => t && /^20\d\d-\d\d-\d\d$/.test(t) && iso(timeAt(t, 0)) === t) ||
    iso()
  const valid = (s?: string) => !!s && /^(?:[01]\d|2[0-3]):[0-5]\d$|^24:00$/.test(s)
  for (const [i, e] of (old.events || []).entries()) {
    if (!e || !valid(e.start) || !valid(e.end)) continue
    const day = date(e.date)
    const start = timeAt(day, e.start!),
      end = timeAt(day, e.end!)
    const common = {
      title:
        String(e.title || '旧版记录')
          .trim()
          .slice(0, 160) || '旧版记录',
      cat: catFor(e.cat),
      note: String(e.note || '').slice(0, 4000),
    }
    const from = 'v1-' + (e.id || i) + '-' + (e.owner || 'me')
    const partner = e.owner === 'partner'
    if (e.source !== 'timer' && end > start) {
      result.push({
        from,
        name: (day !== e.date ? '请核对日期 · ' : '') + day + ' ' + clock(start) + ' · 计划',
        partner,
        data: { ...common, kind: 'plan', start, end, skipped: e.status === 'skipped' },
      })
    }
    if (e.status === 'logged' || e.source === 'timer') {
      const a = valid(e.actualStart) ? timeAt(day, e.actualStart!) : start
      const b =
        e.actualSeconds && e.actualSeconds > 0
          ? a + Math.floor(e.actualSeconds * 1000)
          : valid(e.actualEnd)
            ? timeAt(day, e.actualEnd!)
            : end
      if (b > a && b - a <= 7 * 1440 * MINUTE)
        result.push({
          from: from + '-log',
          partner,
          name: (day !== e.date ? '请核对日期 · ' : '') + day + ' ' + clock(a) + ' · 记录',
          data: {
            ...common,
            kind: 'log',
            ranges: [[a, b]],
            ...(e.source !== 'timer' ? { planId: from } : {}),
          },
        })
    }
  }
  for (const [i, e] of (old.inbox || []).entries()) {
    if (!e?.title) continue
    result.push({
      from: 'v1-task-' + (e.id || i),
      name: '旧版待办',
      data: {
        kind: 'task',
        title: e.title.slice(0, 160),
        cat: catFor(e.cat),
        duration: Math.max(1, Math.min(1440, Math.round(e.dur || 30))),
      },
    })
  }
  if (old.dailyJournal) {
    const day = date(old.activeDate)
    result.push({
      from: 'journal-' + day,
      name: '旧版复盘 · ' + day,
      data: { day, kind: 'journal', note: old.dailyJournal.slice(0, 4000) },
    })
  }
  return result
}

export async function migrationOptions(p: Planner): Promise<Pick[]> {
  const result: Pick[] = []
  if (p.view.session) {
    const local = await p.vault.get<Store>('calendar-' + LOCAL)
    if (local)
      for (const e of viewRows(local, LOCAL)) {
        const data = e.value
        if (data.kind === 'timer') continue
        const date = data.kind === 'plan' ? data.start : data.kind === 'log' ? data.ranges[0][0] : null
        result.push({
          from: e.id.replace(/^m-local-v1-/, 'v1-'),
          name: '本机' + (date ? ' · ' + iso(date) + ' ' + clock(date) : ''),
          data,
        })
      }
  }
  const old = ((await oldKey('state')) || parse('paper-gap-duallog-local-v1')) as Old | null
  if (old) result.push(...convert(old))
  return result.filter((v, i, all) => all.findIndex((r) => r.from === v.from) === i)
}
function importId(item: Pick, me: string) {
  if (item.data.kind === 'label') return labelId(me, item.data.cat)
  return item.data.kind === 'journal'
    ? 'journal-' + me + '-' + item.data.day
    : ('m-' + me + '-' + item.from.replace(/[^a-zA-Z0-9_-]/g, '_')).slice(0, 128)
}
export function available(s: Store, me: string, item: Pick) {
  const id = importId(item, me)
  return (
    !s.imports[id] &&
    !s.cache[id] &&
    !s.pending[id] &&
    !s.conflicts[id] &&
    !s.cache[item.from]?.value &&
    !s.pending[item.from] &&
    !s.conflicts[item.from]
  )
}
export function includeLabels(choices: Pick[], checked: Set<string>) {
  const cats = new Set(
    choices.flatMap(({ from, data }) =>
      checked.has(from) && data.kind !== 'journal' && data.kind !== 'label' ? [data.cat] : [],
    ),
  )
  return choices.filter(
    ({ from, data }) => checked.has(from) || (data.kind === 'label' && cats.has(data.cat)),
  )
}
export async function importItems(p: Planner, selected: Pick[]) {
  const me = p.view.owner
  const ids = new Map(selected.map((item) => [item.from, importId(item, me)]))
  let count = 0
  await p.adjust((s) => {
    for (const item of selected) {
      const id = ids.get(item.from)!
      if (!available(s, me, item)) continue
      const data = { ...item.data }
      if (data.kind === 'plan') {
        delete data.answer
        delete data.guest
      }
      if (data.kind === 'log' && data.planId) {
        const original = data.planId.replace(/^m-local-v1-/, 'v1-')
        const plan = ids.get(original) || importId({ from: original, name: '', data }, me)
        const linked =
          ids.has(original) ||
          s.pending[plan]?.value?.kind === 'plan' ||
          s.cache[plan]?.value?.kind === 'plan'
        if (linked) data.planId = plan
        else if (
          s.cache[original]?.value?.kind === 'plan' ||
          s.pending[original]?.value?.kind === 'plan'
        )
          data.planId = original
        else delete data.planId
      }
      edit(s, me, id, data)
      s.imports[id] = true
      count++
    }
  })
  return count
}
export function backupRows(rows: Entry[], me: string) {
  const result = []
  const now = Date.now()
  for (const { owner, id, value } of rows) {
    if (owner !== me) continue
    if (value.kind === 'timer') {
      const ranges = rangesOf(value, now)
      if (ranges.length)
        result.push({
          id,
          kind: 'log',
          title: value.title,
          cat: value.cat,
          ranges,
          planId: value.planId,
        })
    } else result.push({ id, ...value })
  }
  return result
}
export function readBackup(raw: string): Pick[] {
  const input = JSON.parse(raw)
  if (input.schema !== 2 || !Array.isArray(input.entries)) throw Error('invalid')
  const seen = new Set<string>()
  const validRange = (a: number, b: number) =>
    Number.isSafeInteger(a) &&
    Number.isSafeInteger(b) &&
    a > 0 &&
    b > a &&
    b < 4102444800000 &&
    b - a <= 7 * 1440 * MINUTE
  return input.entries.flatMap((item: Value & { id: string }) => {
    const { id, ...data } = item
    if (!id || typeof id !== 'string' || !/^[A-Za-z0-9_-]{3,128}$/.test(id) || seen.has(id))
      throw Error('invalid')
    seen.add(id)
    if (data.kind === 'timer') return []
    if (data.kind === 'label') {
      if (
        !isCategory(data.cat) ||
        typeof data.title !== 'string' ||
        !data.title.trim() ||
        Array.from(data.title.trim()).length > 24 ||
        typeof data.color !== 'string' ||
        !/^#[a-fA-F0-9]{6}$/.test(data.color) ||
        typeof data.archived !== 'boolean'
      )
        throw Error('invalid')
      return [
        {
          from: id,
          name: '标签',
          data: {
            kind: 'label',
            cat: data.cat,
            title: data.title.trim(),
            color: data.color,
            archived: data.archived,
          } as Value,
        },
      ]
    }
    if (data.note !== undefined && (typeof data.note !== 'string' || data.note.length > 4000))
      throw Error('invalid')
    if (data.kind === 'journal') {
      if (
        typeof data.note !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(data.day) ||
        iso(timeAt(data.day, 0)) !== data.day
      )
        throw Error('invalid')
      return [
        {
          from: id,
          name: '复盘 · ' + data.day,
          data: { kind: 'journal', day: data.day, note: data.note } as Value,
        },
      ]
    }
    if (
      !isCategory(data.cat) ||
      typeof data.title !== 'string' ||
      !data.title.trim() ||
      data.title.length > 160
    )
      throw Error('invalid')
    const common = { title: data.title, cat: data.cat, note: data.note || '' }
    let value: Value
    if (data.kind === 'log') {
      const spans = data.ranges
      if (
        !Array.isArray(spans) ||
        !spans.length ||
        spans.length > 1024 ||
        spans.some(
          (s, i) =>
            !Array.isArray(s) ||
            s.length !== 2 ||
            !validRange(s[0], s[1]) ||
            (i > 0 && spans[i - 1][1] > s[0]),
        )
      )
        throw Error('invalid')
      if (
        data.planId !== undefined &&
        (typeof data.planId !== 'string' || !/^[A-Za-z0-9_-]{3,128}$/.test(data.planId))
      )
        throw Error('invalid')
      value = {
        ...common,
        kind: 'log',
        ranges: spans,
        hidden: !!data.hidden,
        ...(data.planId ? { planId: data.planId } : {}),
      }
    } else if (data.kind === 'plan') {
      if (!validRange(data.start, data.end)) throw Error('invalid')
      value = { ...common, kind: 'plan', start: data.start, end: data.end, skipped: !!data.skipped }
    } else if (
      data.kind === 'task' &&
      Number.isInteger(data.duration) &&
      data.duration >= 1 &&
      data.duration <= 1440
    ) {
      value = { ...common, kind: 'task', duration: data.duration }
    } else throw Error('invalid')
    const when = value.kind === 'log' ? value.ranges[0][0] : value.kind === 'plan' ? value.start : null
    return [
      {
        from: id,
        name: when
          ? iso(when) + ' ' + clock(when) + (value.kind === 'log' ? ' · 记录' : ' · 计划')
          : '待办',
        data: value as Value,
      },
    ]
  })
}
