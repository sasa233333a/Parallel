export const categories = {
  study: '学习',
  work: '工作',
  life: '生活',
  health: '运动',
  rest: '休息',
  social: '社交',
}
export type BuiltIn = keyof typeof categories
export type Category = BuiltIn | `tag-${string}`
export type Label = {
  kind: 'label'
  cat: Category
  title: string
  color: string
  archived: boolean
}
export const labelId = (owner: string, cat: Category) => 'label-' + owner + '-' + cat
export function isCategory(cat: unknown): cat is Category {
  return (
    typeof cat === 'string' &&
    (Object.hasOwn(categories, cat) ||
      /^tag-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(cat))
  )
}
export const categoryKeys = Object.keys(categories) as BuiltIn[]
export const week = ['一', '二', '三', '四', '五', '六', '日']
export const MINUTE = 60000
export const HOUR = 60 * MINUTE
export const LOCAL = 'local'
export type Span = [number, number]
export type Common = { title: string; cat: Category; note?: string }
export type Plan = Common & {
  kind: 'plan'
  start: number
  end: number
  skipped?: boolean
  guest?: string
  answer?: 'pending' | 'accepted' | 'declined'
}
export type Log = Common & { kind: 'log'; ranges: Span[]; planId?: string; hidden?: boolean }
export type Timer = Common & {
  kind: 'timer'
  ranges: Span[]
  since: number | null
  planId?: string
}
export type Task = Common & { kind: 'task'; duration: number }
export type Journal = { kind: 'journal'; day: string; note: string }
export type Value = Plan | Log | Task | Timer | Journal | Label
export type Entry<T extends Value | null = Value> = {
  id: string
  owner: string
  rev: number
  value: T
}
export type Row = Entry<Value | null>
export type Block = {
  entry: Entry<Plan | Log | Timer>
  start: number
  end: number
  index: number
  lane: number
  count: number
  continued?: boolean
  parts?: Block[]
  // Display only. The timer keeps its real end, even when its lane extends to the plan end.
  timerPlan?: Block
  // Saved comparisons never extend the actual block or add a draggable tail.
  comparisonPlan?: Block
}
export type Person = { id: string; displayName: string; avatarId?: string; avatar?: string }
export type Profile = {
  profileRev?: number
  account: Person & { email: string }
  pairId: string
  partner: (Person & { online: boolean }) | null
}
export type Session = Profile & { sessionToken: string }
export const pad = (n: number) => String(n).padStart(2, '0')
export const key = (prefix = 'item') => prefix + '-' + crypto.randomUUID()
export function iso(t: Date | number = Date.now()) {
  const d = new Date(t)
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate())
}
export function midnight(day: string) {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(y, m - 1, d).getTime()
}
export function offset(day: string, days: number) {
  const d = new Date(midnight(day))
  d.setDate(d.getDate() + days)
  return iso(d)
}
export function clock(t: number) {
  const d = new Date(t)
  return pad(d.getHours()) + ':' + pad(d.getMinutes())
}
export function dateText(day: string, year = false) {
  const d = new Date(midnight(day))
  return (year ? d.getFullYear() + '年' : '') + (d.getMonth() + 1) + '月' + d.getDate() + '日'
}
export function weekday(day: string) {
  return (new Date(midnight(day)).getDay() + 6) % 7
}
export function timeAt(day: string, minute: number | string) {
  const d = new Date(midnight(day))
  const m =
    typeof minute === 'string'
      ? Number(minute.slice(0, 2)) * 60 + Number(minute.slice(3, 5))
      : minute
  d.setMinutes(Math.floor(m), typeof minute === 'string' ? Number(minute.slice(6, 8) || 0) : 0, 0)
  return +d
}
export function dayMinutes(t: number, day: string) {
  if (t <= midnight(day)) return 0
  if (t >= timeAt(day, 1440)) return 1440
  const d = new Date(t)
  return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60 + d.getMilliseconds() / 60000
}
export function duration(ms: number) {
  if (ms <= 0) return '0 分钟'
  if (ms < MINUTE) return '不足 1 分钟'
  const total = Math.floor(ms / MINUTE),
    h = Math.floor(total / 60),
    m = total % 60
  return [h ? h + ' 小时' : '', m ? m + ' 分钟' : ''].filter(Boolean).join(' ')
}
export function compact(ms: number) {
  if (ms > 0 && ms < MINUTE) return '<1分'
  const total = Math.floor(ms / MINUTE),
    h = Math.floor(total / 60),
    m = total % 60
  return (h ? h + '时' : '') + (m || !h ? m + '分' : '')
}
export function timerText(ms: number) {
  const minutes = Math.max(0, Math.floor(ms / MINUTE))
  return pad(Math.floor(minutes / 60)) + ':' + pad(minutes % 60)
}
export function stopwatchText(ms: number) {
  return timerText(ms) + ':' + pad(Math.max(0, Math.floor(ms / 1000)) % 60)
}
export function activityDuration(ms: number) {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return seconds + '秒'
  const minutes = Math.floor(seconds / 60)
  const hours = Math.floor(minutes / 60)
  return (hours ? hours + '小时' + pad(minutes % 60) : minutes) + '分' + pad(seconds % 60) + '秒'
}
export type TimerSource = Entry<Plan | Task | Log>
export const timerTitle = '计时'
export function unassignedTimer(timer: Timer) {
  return !timer.planId && (timer.title === timerTitle || timer.title === '自由计时')
}
export function startTimer(from?: TimerSource, t = Date.now()): Timer {
  return {
    kind: 'timer',
    title: from?.value.title || timerTitle,
    cat: from?.value.cat || 'study',
    ...(from?.value.kind === 'plan' ? { planId: from.id } : {}),
    ranges: [],
    since: t,
  }
}
export function rangesOf(v: Log | Timer, t = Date.now()): Span[] {
  return v.kind === 'timer' && v.since && t > v.since ? [...v.ranges, [v.since, t]] : v.ranges
}
export function toggleTimer(v: Timer, t = Date.now()): Timer {
  return v.since
    ? { ...v, ranges: rangesOf(v, Math.max(t, v.since + 1)), since: null }
    : { ...v, since: Math.max(t, v.ranges.at(-1)?.[1] || 0) }
}
export function finishTimer(
  v: Timer,
  title: string,
  cat: Category,
  planId?: string,
  hidden = false,
  t = Date.now(),
): Log {
  const ranges = rangesOf(v, t)
  if (!ranges.length) throw Error('empty_timer')
  return {
    kind: 'log',
    title: title.trim(),
    cat,
    ranges,
    ...(planId ? { planId } : {}),
    ...(hidden ? { hidden } : {}),
  }
}
export function elapsed(spans: Span[]) {
  return spans.reduce((sum, [s, e]) => sum + e - s, 0)
}
export function union(intervals: Span[]): Span[] {
  const merged: Span[] = []
  for (const [s, e] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const last = merged.at(-1)
    if (last && last[1] >= s) last[1] = Math.max(last[1], e)
    else if (e > s) merged.push([s, e])
  }
  return merged
}
export function clip(spans: Span[], from: number, to: number): Span[] {
  return spans
    .filter(([s, e]) => e > from && s < to)
    .map(([s, e]) => [Math.max(s, from), Math.min(e, to)])
}
export function holes(intervals: Span[], from: number, to: number, minMinutes = 15): Span[] {
  const free: Span[] = []
  let pos = from
  for (const [s, e] of [...union(clip(intervals, from, to)), [to, to]]) {
    if (s - pos >= minMinutes * MINUTE) free.push([pos, s])
    pos = e
  }
  return free
}
export const ofKind = <K extends Value['kind']>(list: Entry[], kind: K) =>
  list.filter((row) => row.value.kind === kind) as Entry<Extract<Value, { kind: K }>>[]
export function belongs(row: Entry, me: string) {
  return (
    row.owner === me ||
    (row.value.kind === 'plan' && row.value.guest === me && row.value.answer === 'accepted')
  )
}
export function suggestedPlans(entries: Entry[], user: string, spans: Span[], linked?: string) {
  const first = spans[0]?.[0] || Date.now()
  const last = spans.at(-1)?.[1] || first
  const score = (p: Plan) => elapsed(clip(spans, p.start, p.end)) * 20 - Math.abs(p.start - first)
  return ofKind(entries, 'plan')
    .filter(
      (r) =>
        belongs(r, user) &&
        !r.value.skipped &&
        (r.id === linked ||
          (r.value.start < timeAt(iso(last), 1440) && r.value.end > midnight(iso(first)))),
    )
    .sort(
      (a, b) =>
        Number(b.id === linked) - Number(a.id === linked) || score(b.value) - score(a.value),
    )
}

// In comparison mode the plan is context on a substantially completed record,
// not a second appointment. Count real work within today's portion of the plan.
const comparisonCoverage = 0.8
type PlanUse = { plan: Block; timer?: Block; spans: Span[]; cards: Block[] }

export function joinLinkedPlans(blocks: Block[]) {
  if (!blocks.some(({ entry: { value } }) => value.kind !== 'plan' && value.planId)) return blocks
  const plans = new Map<string, Block>()
  for (const b of blocks) {
    const v = b.entry.value
    if (v.kind === 'plan' && !v.skipped) plans.set(b.entry.id, b)
  }
  if (!plans.size) return blocks
  // Combined agendas can include both participants of the same shared plan.
  const uses = new Map<string, PlanUse>()
  for (const b of blocks) {
    const v = b.entry.value
    if (v.kind === 'plan' || !v.planId || (v.kind === 'log' && v.hidden)) continue
    const plan = plans.get(v.planId)
    if (!plan || !belongs(plan.entry, b.entry.owner) || b.end < plan.start || b.start >= plan.end)
      continue
    const id = b.entry.owner + '/' + v.planId
    const use: PlanUse = uses.get(id) ?? { plan, spans: [], cards: [] }
    if (v.kind === 'timer') {
      // Only the last overlapping timer slice carries the remaining plan.
      if (!use.timer || use.timer.end < b.end) use.timer = b
    } else {
      const ranges = (b.parts ?? [b]).map((p): Span => [p.start, p.end])
      const spans = clip(ranges, plan.start, plan.end)
      if (!spans.length) continue
      use.spans.push(...spans)
      use.cards.push(b)
    }
    uses.set(id, use)
  }
  const attached = new Map<Block, Block>()
  const folded = new Set<string>()
  for (const { plan, timer, spans, cards } of uses.values()) {
    if (timer) attached.set(timer, plan)
    else {
      if (elapsed(union(spans)) < comparisonCoverage * (plan.end - plan.start)) continue
      for (const card of cards) attached.set(card, plan)
    }
    folded.add(plan.entry.id)
  }
  if (!folded.size) return blocks
  return blocks
    .filter((b) => !folded.has(b.entry.id))
    .map((b) => {
      const plan = attached.get(b)
      if (!plan) return b
      return b.entry.value.kind === 'timer'
        ? { ...b, timerPlan: plan }
        : { ...b, comparisonPlan: plan }
    })
}

export function laneEnd(b: Block) {
  return Math.max(b.end, b.timerPlan?.end ?? b.end)
}
function visualEnd(item: Block, height: number) {
  return item.entry.value.kind === 'timer'
    ? laneEnd(item)
    : Math.max(item.end, item.start + (24 * HOUR) / height)
}
export function arrange(blocks: Block[], height: number) {
  const sorted = [...blocks].sort(
    (a, b) => a.start - b.start || b.end - a.end || a.entry.id.localeCompare(b.entry.id),
  )
  const lanes: number[] = []
  let group: Block[] = [],
    limit = 0
  for (const item of sorted) {
    if (item.start >= limit) {
      lanes.length = 0
      group = []
    }
    const first = lanes.findIndex((e) => e <= item.start)
    item.lane = first === -1 ? lanes.length : first
    lanes[item.lane] = visualEnd(item, height)
    limit = Math.max(limit, lanes[item.lane])
    group.push(item)
    item.count = lanes.length
    if (first === -1) for (const block of group) block.count = lanes.length
  }
  return sorted
}
// Adjacent fragments of one recording share a visual hit target. The raw
// intervals remain separate for editing, summaries and overnight clipping.
export function displayBlocks(blocks: Block[], height: number) {
  const cards: Block[] = []
  const last = new Map<string, Block>()
  for (const b of blocks) {
    const prev = last.get(b.entry.id)
    if (prev && b.start < Math.max(prev.end + 5 * MINUTE, prev.start + (24 * HOUR) / height)) {
      prev.parts!.push(b)
      prev.end = b.end
      continue
    }
    const card = { ...b, parts: [b] }
    cards.push(card)
    last.set(b.entry.id, card)
  }
  return arrange(joinLinkedPlans(cards), height)
}

export function blockDuration(b: Block) {
  return b.parts?.reduce((sum, p) => sum + p.end - p.start, 0) ?? b.end - b.start
}

export function blockIds(list: Block[]) {
  return list.flatMap((b) => {
    const parts = b.parts ?? [b]
    return (b.timerPlan ? [...parts, b.timerPlan] : parts).map((p) => p.entry.id + '-' + p.index)
  })
}
export type Bundle = { start: number; end: number; members: Block[] }
// Timer captions may borrow empty space above their true start, never time
// after their end. Only the current, still running slice gets the fade.
export function timerBox(block: Block, column: Block[], day: string, now: number, unit: number) {
  const value = block.entry.value
  if (value.kind !== 'timer') return
  const running = !!value.since && block.end === now && day === iso(now)
  const bottom = Math.max(0, dayMinutes(Math.min(block.end, now), day) * unit - 1)
  const start = Math.min(bottom, dayMinutes(block.start, day) * unit + 1)
  const minimum = running ? 28 : 22
  let top = start
  if (bottom - start < minimum) {
    let boundary = 0
    for (const item of column) {
      if (item === block || item.end > block.start) continue
      boundary = Math.max(boundary, dayMinutes(item.end, day) * unit + 1)
      if (item.entry.value.kind !== 'timer')
        boundary = Math.max(boundary, dayMinutes(item.start, day) * unit + 24)
    }
    top = Math.min(start, Math.max(boundary, bottom - minimum))
  }
  const height = bottom - top
  return { running, style: { top, height } }
}

const minLaneWidth = 93

// For any lane count, all widths in a bucket make the same grouping decision.
// The actual card edges still follow the column continuously in CSS.
export function laneWidthBucket(width: number) {
  return Math.floor(width / minLaneWidth) * minLaneWidth
}

export function compactLanes(blocks: Block[], height: number, width: number): (Block | Bundle)[] {
  const cards: (Block | Bundle)[] = []
  let set: Block[] = [],
    until = 0
  function flush() {
    if (!set.length) return
    if (set.length > 1 && width < set[0].count * minLaneWidth) {
      cards.push({ start: set[0].start, end: Math.max(...set.map(laneEnd)), members: set })
    } else cards.push(...set)
    set = []
  }
  for (const item of blocks) {
    if (item.start >= until) flush()
    until = Math.max(until, visualEnd(item, height))
    set.push(item)
  }
  flush()
  return cards
}
export function blocksFor(
  entries: Entry[],
  who: string,
  day: string,
  now: number,
  showPlans: boolean,
  height: number,
) {
  const min = midnight(day),
    max = timeAt(day, 1440)
  const out: Block[] = []
  const measured = new Set(
    ofKind(entries, 'log')
      .filter((r) => r.owner === who && !r.value.hidden)
      .map((r) => r.value.planId)
      .filter(Boolean),
  )
  for (const row of entries) {
    if (!belongs(row, who)) continue
    const v = row.value
    if (
      v.kind === 'journal' ||
      v.kind === 'label' ||
      v.kind === 'task' ||
      (v.kind === 'log' && v.hidden)
    )
      continue
    if (v.kind === 'plan' && !showPlans && measured.has(row.id)) continue
    const spans: Span[] = v.kind === 'plan' ? [[v.start, v.end]] : rangesOf(v, now)
    spans.forEach(([s, e], index) => {
      if (s < max && e > min)
        out.push({
          entry: row as Block['entry'],
          start: Math.max(min, s),
          end: Math.min(max, e),
          index,
          lane: 0,
          count: 1,
          continued: s < min || e > max,
        })
    })
  }
  return arrange(out, height)
}

function splitDays(begin: number, end: number): Span[] {
  const spans: Span[] = []
  for (let start = begin; start < end;) {
    const boundary = Math.min(end, timeAt(iso(start), 1440))
    if (boundary <= start) break
    spans.push([start, boundary])
    start = boundary
  }
  return spans
}
// Reuse the same clipped runs for the day, week, month and year. Splitting before sorting
// preserves the day view's tie breaker for overlapping recordings that cross midnight.
export function summarize(entries: Entry[], who: string, min: number, max: number, now: number) {
  const mine = entries.filter((r) => belongs(r, who))
  const plans = ofKind(mine, 'plan').filter((r) => r.value.start < max && r.value.end > min)
  const planned = plans.filter((p) => !p.value.skipped)
  const allPlans = new Map(ofKind(entries, 'plan').map((p) => [p.id, p]))
  const buckets = new Map<string, { plan: number; actual: number }>()
  function bucket(stamp: number) {
    const date = iso(stamp)
    if (!buckets.has(date)) buckets.set(date, { plan: 0, actual: 0 })
    return buckets.get(date)!
  }
  const totals = new Map<Category, { cat: Category; plan: number; actual: number }>()
  function tally(cat: Category) {
    if (!totals.has(cat)) totals.set(cat, { cat, plan: 0, actual: 0 })
    return totals.get(cat)!
  }
  for (const { value: p } of planned) {
    const stat = tally(p.cat)
    for (const [start, end] of splitDays(Math.max(p.start, min), Math.min(p.end, max))) {
      stat.plan += end - start
      bucket(start).plan += end - start
    }
  }
  const runs = mine
    .flatMap((row) => {
      const v = row.value
      if (v.kind !== 'log' && v.kind !== 'timer') return []
      return clip(rangesOf(v, now), min, max)
        .flatMap(([s, e]) => splitDays(s, e))
        .map(([s, e]) => ({ s, e, v, row }))
    })
    .sort((a, b) => a.s - b.s || a.row.id.localeCompare(b.row.id))
  let last = 0,
    actual = 0,
    unplanned = 0,
    shared = 0,
    overlap = 0
  for (const { s, e, v } of runs) {
    // Credit overlapping actual records once, to the earliest interval.
    const credit = Math.max(0, e - Math.max(s, last))
    last = Math.max(e, last)
    overlap += e - s - credit
    actual += credit
    bucket(s).actual += credit
    tally(v.cat).actual += credit
    const source = v.planId ? allPlans.get(v.planId) : null
    if (!source) unplanned += credit
    if (source?.value.guest && source.value.answer === 'accepted') shared += credit
  }
  const stats = [...totals.values()]
  return {
    actual,
    overlap,
    planned: stats.reduce((s, t) => s + t.plan, 0),
    shared,
    unplanned,
    buckets,
    plans,
    stats: stats
      .filter((s) => s.plan || s.actual)
      .sort((a, b) => b.actual - a.actual || b.plan - a.plan),
    runs,
  }
}

export function daily(
  entries: Entry[],
  who: string,
  day: string,
  now: number,
  wake = 7,
  sleep = 23,
) {
  const min = midnight(day),
    max = timeAt(day, 1440)
  const report = summarize(entries, who, min, max, now)
  // These entries have no timeline hit target. Group paused intervals by
  // record and use the same day-clipped spans as the review totals.
  const hidden = new Map<string, { row: Entry<Log>; spans: Span[] }>()
  for (const { row, v, s, e } of report.runs) {
    if (row.owner !== who || v.kind !== 'log' || !v.hidden) continue
    const record = hidden.get(row.id)
    if (record) record.spans.push([s, e])
    else hidden.set(row.id, { row: { ...row, value: v }, spans: [[s, e]] })
  }
  const from = timeAt(day, wake * 60),
    to = timeAt(day, sleep * 60)
  const busy: Span[] = entries.flatMap((row) => {
    const v = row.value
    if (v.kind === 'plan' && !v.skipped) return [[v.start, v.end] as Span]
    if (v.kind === 'timer' || v.kind === 'log') return rangesOf(v, now)
    return []
  })
  const free = holes(busy, Math.max(from, Math.ceil(now / (15 * MINUTE)) * 15 * MINUTE), to, 30)
  return { ...report, free, hidden: [...hidden.values()] }
}

export function draft(day: string, minute: number, duration = 60, task?: Task): Plan {
  const start = Math.min(Math.max(minute, 0), 1439)
  return {
    kind: 'plan',
    title: task?.title || '',
    cat: task?.cat || 'study',
    note: task?.note || '',
    start: timeAt(day, start),
    end: task
      ? timeAt(day, start) + duration * MINUTE
      : timeAt(day, Math.min(1440, start + duration)),
  }
}
// Only for uncommitted personal slots. Moving a saved plan keeps its kind.
export function classifySlot(slot: Plan | Log, now: number): Plan | Log {
  const { title, cat, note } = slot
  if (slot.kind === 'log') {
    if (slot.planId || slot.hidden || slot.ranges.length !== 1) return slot
    const [[start, end]] = slot.ranges
    if (end <= now || end <= start) return slot
    return { kind: 'plan', title, cat, note, start, end }
  }
  if (slot.guest || slot.end > now || slot.end <= slot.start) return slot
  return { kind: 'log', title, cat, note, ranges: [[slot.start, slot.end]] }
}
export function slotDraft(
  day: string,
  minute: number,
  now: number,
  duration = 60,
  task?: Task,
): Plan | Log {
  return classifySlot(draft(day, minute, duration, task), now)
}
export function nextStart(day: string, now: number) {
  return day === iso(now) ? Math.min(1425, Math.ceil(dayMinutes(now, day) / 15) * 15) : 9 * 60
}
export function extractCode(raw: string) {
  const value = raw.trim()
  try {
    return decodeURIComponent(value.match(/(?:#|&|\?)invite=([^&\s]+)/)?.[1] || value).trim()
  } catch {
    return ''
  }
}

export function spanText([s, e]: Span) {
  const start = iso(s),
    end = iso(e)
  if (e > s && e - s < MINUTE && start === end && clock(s) === clock(e))
    return clock(s) + '（不足 1 分钟）'
  const mid = end !== start && e === timeAt(start, 1440)
  const next = end === start ? '' : dateText(end, start.slice(0, 4) !== end.slice(0, 4)) + ' '
  return clock(s) + ' – ' + (mid ? '24:00' : next + clock(e))
}
