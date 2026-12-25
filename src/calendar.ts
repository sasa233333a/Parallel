import {
  arrange,
  belongs,
  dayMinutes,
  summarize,
  iso,
  joinLinkedPlans,
  laneEnd,
  midnight,
  ofKind,
  offset,
  pad,
  rangesOf,
  timeAt,
  weekday,
} from './model.ts'
import type { Block, Entry, Span } from './model.ts'

export const periods = { day: '日', week: '周', month: '月', year: '年' }
export type Period = keyof typeof periods
export const pageNames = {
  day: ['前一天', '后一天'],
  week: ['上一周', '下一周'],
  month: ['上个月', '下个月'],
  year: ['上一年', '下一年'],
} as const
export const periodsList = Object.keys(periods) as Period[]
export const monday = (day: string) => offset(day, -weekday(day))
export const monthStart = (day: string) => day.slice(0, 7) + '-01'
export const yearStart = (day: string) => day.slice(0, 4) + '-01-01'
export const daysFrom = (day: string, count: number) =>
  Array.from({ length: count }, (_, i) => offset(day, i))
export const daysInMonth = (day: string) => new Date(+day.slice(0, 4), +day.slice(5, 7), 0).getDate()
export function calendarGrid(day: string) {
  const first = monthStart(day)
  const total = Math.ceil((weekday(first) + daysInMonth(day)) / 7) * 7
  return daysFrom(monday(first), total)
}
export function movePeriod(day: string, span: Period, step: number, preferred = +day.slice(8)) {
  if (span === 'day' || span === 'week') return offset(day, step * (span === 'week' ? 7 : 1))
  const first = new Date(midnight(monthStart(day)))
  first.setMonth(first.getMonth() + step * (span === 'year' ? 12 : 1))
  const target = iso(first)
  return target.slice(0, 8) + pad(Math.min(preferred, daysInMonth(target)))
}
export function titleFor(day: string, span: Period) {
  const y = day.slice(0, 4),
    m = Number(day.slice(5, 7)),
    d = Number(day.slice(8))
  if (span === 'year') return y + '年'
  if (span === 'month') return y + '年' + m + '月'
  if (span === 'day') return m + '月' + d + '日'
  const first = monday(day),
    last = offset(first, 6),
    a = Number(first.slice(5, 7)),
    b = Number(last.slice(5, 7))
  return (
    a + '月' + Number(first.slice(8)) + '–' + (a !== b ? b + '月' : '') + Number(last.slice(8)) + '日'
  )
}
export function shortWeek(day: string) {
  const first = monday(day),
    last = offset(first, 6)
  const format = (isoDay: string) => Number(isoDay.slice(5, 7)) + '/' + Number(isoDay.slice(8))
  const end = first.slice(0, 7) === last.slice(0, 7) ? Number(last.slice(8)) : format(last)
  return format(first) + '–' + end
}
export function periodStart(day: string, span: Period) {
  return span === 'year'
    ? yearStart(day)
    : span === 'month'
      ? monthStart(day)
      : span === 'week'
        ? monday(day)
        : day
}
export type CalendarData = {
  byDay: Map<string, Block[]>
  planned: number
  actual: number
  stats: ReturnType<typeof summarize>['stats']
  buckets: ReturnType<typeof summarize>['buckets']
  first: string
  last: string
}
// Index visible entries by period. Split by local midnights, including 23/25-hour days.
export function calendarData(
  entries: Entry[],
  me: string,
  first: string,
  span: Period,
  now: number,
  prefs: { plans: boolean; single: boolean; height: number },
  all: Entry[] = entries,
): CalendarData {
  const last = movePeriod(first, span, 1)
  const grid = span === 'month' ? calendarGrid(first) : undefined
  const from = midnight(grid?.[0] ?? first),
    to = grid ? timeAt(grid.at(-1)!, 1440) : midnight(last)
  const a = midnight(first),
    b = midnight(last)
  const byDay = new Map<string, Block[]>()
  const measured = new Set(
    ofKind(all, 'log').flatMap((r) =>
      !r.value.hidden && r.value.planId ? [r.owner + '/' + r.value.planId] : [],
    ),
  )
  const { planned, actual, stats, buckets } = summarize(all, me, a, b, now)
  for (const entry of entries) {
    const v = entry.value
    if (v.kind !== 'plan' && v.kind !== 'timer' && v.kind !== 'log') continue
    const mine = belongs(entry, me)
    if (prefs.single && !mine) continue
    const ranges: Span[] = v.kind === 'plan' ? [[v.start, v.end]] : rangesOf(v, now)
    if (v.kind === 'log' && v.hidden) continue
    if (v.kind === 'plan' && !prefs.plans && measured.has((mine ? me : entry.owner) + '/' + entry.id))
      continue
    ranges.forEach(([s, e], index) => {
      const end = Math.min(to, e)
      for (let start = Math.max(s, from); start < end;) {
        const date = iso(start)
        const next = Math.min(end, timeAt(date, 1440))
        if (next <= start) break
        const block: Block = {
          entry: entry as Block['entry'],
          start,
          end: next,
          index,
          count: 1,
          lane: 0,
          continued: s < start || e > next,
        }
        if (!byDay.has(date)) byDay.set(date, [])
        byDay.get(date)!.push(block)
        start = next
      }
    })
  }
  for (const [date, list] of byDay) byDay.set(date, arrange(list, prefs.height))
  return { byDay, planned, actual, stats, buckets, first, last }
}
// The exact start wins over any overlapping block when returning from Save.
export function agendaTarget(list: Block[], at: number) {
  const blocks = joinLinkedPlans(list)
  return (
    blocks.find((b) => b.start === at) ??
    blocks.find((b) => b.start <= at && at < laneEnd(b)) ??
    blocks.find((b) => b.start > at) ??
    blocks.at(-1)
  )?.entry.id
}
// In an agenda, each recording appears once per local date. Keep the fragments
// separate in the grid and in the editor, and never count paused time.
export function agendaItems(list: Block[]) {
  const rows = new Map<string, { block: Block; parts: Block[]; total: number }>()
  for (const block of joinLinkedPlans(list)) {
    const id = block.entry.id
    const item = rows.get(id) ?? { block, parts: [], total: 0 }
    item.parts.push(block)
    item.total += block.end - block.start
    rows.set(id, item)
  }
  return [...rows.values()]
}
export function uniqueBlocks(list: Block[]) {
  const ids = new Set<string>()
  return joinLinkedPlans(list).filter((b) => {
    if (ids.has(b.entry.id)) return false
    ids.add(b.entry.id)
    return true
  })
}
export function canRetime(block: Block) {
  return block.entry.value.kind !== 'timer' && !block.continued && !block.parts?.at(-1)?.continued
}

export type DragMode = 'move' | 'start' | 'end'

// A displayed log may contain several fragments separated by short pauses.
// Only the outer fragment on the dragged side changes.
function edgeBlock(block: Block, mode: DragMode) {
  return block.parts?.at(mode === 'end' ? -1 : 0) ?? block
}

export function dragSpan(
  block: Block,
  day: string,
  mode: DragMode,
  minutes: number,
  now: number,
  seam?: number,
) {
  const start = Math.floor(dayMinutes(block.start, day))
  const end = Math.floor(dayMinutes(block.end, day))
  if (mode === 'move') {
    const length = Math.max(1, Math.ceil(dayMinutes(block.end, day)) - start)
    const next = Math.max(0, Math.min(1440 - length, start + Math.round(minutes / 15) * 15))
    return { start: next, end: next + length }
  }
  const delta = Math.round(minutes / 5) * 5
  const edge = edgeBlock(block, mode)
  const v = edge.entry.value
  const ranges = v.kind === 'log' ? v.ranges : []
  if (mode === 'start') {
    const previous = ranges[edge.index - 1]
    const min = previous ? Math.ceil(dayMinutes(previous[1], day)) : 0
    const max = Math.max(start, Math.floor(dayMinutes(edge.end, day)) - 5)
    return { start: Math.min(max, Math.max(min, start + delta)), end }
  }
  const next = ranges[edge.index + 1]
  const stop = v.kind === 'log' ? Math.min(now, next?.[0] ?? now) : timeAt(day, 1440)
  const min = Math.min(end, Math.ceil(dayMinutes(Math.max(edge.start, seam ?? 0), day)) + 5)
  const max = Math.floor(dayMinutes(stop, day))
  return { start, end: Math.max(min, Math.min(max, end + delta)) }
}

// A move preserves duration and seconds. A resize preserves the untouched endpoint exactly.
export function retime(
  block: Block,
  day: string,
  start: number,
  end: number,
  mode: DragMode,
  now = Date.now(),
) {
  const v = block.entry.value
  if (!canRetime(block) || v.kind === 'timer') return { error: '请点开日程调整时间' }
  if (mode === 'move' && (block.parts?.length ?? 0) > 1) return {}
  const edge = edgeBlock(block, mode)
  if (mode === 'start' && start === Math.floor(dayMinutes(edge.start, day))) return {}
  if (mode === 'end' && end === Math.floor(dayMinutes(edge.end, day))) return {}
  const s = mode === 'move'
    ? timeAt(day, start) + (edge.start % 60000)
    : mode === 'start' ? timeAt(day, start) : edge.start
  const e = mode === 'move'
    ? s + (edge.end - edge.start)
    : mode === 'end' ? timeAt(day, end) : edge.end
  if (s === edge.start && e === edge.end) return {}
  if (e <= s || e > timeAt(day, 1440)) return { error: '跨天记录请点开修改' }
  if (v.kind === 'plan')
    return {
      value: { ...v, start: s, end: e, ...(v.guest ? { answer: 'pending' as const } : {}) },
      feedback: v.guest ? '已改期，等待对方确认' : '已调整时间',
    }
  if (e > now) return { error: '实际记录不能晚于现在' }
  const ranges = [...v.ranges]
  const i = edge.index
  if ((ranges[i - 1] && ranges[i - 1][1] > s) || (ranges[i + 1] && ranges[i + 1][0] < e))
    return { error: '与其他计时片段重叠' }
  ranges[i] = [s, e]
  return { value: { ...v, ranges }, feedback: '已调整记录' }
}
