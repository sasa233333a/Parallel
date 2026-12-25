import {
  belongs,
  compact,
  elapsed,
  iso,
  midnight,
  MINUTE,
  ofKind,
  spanText,
  summarize,
  timeAt,
  timerTitle,
  unassignedTimer,
} from './model.ts'
import type { Entry, Timer, TimerSource } from './model.ts'
import type { Labels } from './labels.ts'
import type { Workspace } from './workspace.ts'

// Use today even when the main calendar is browsing another day. Send only
// display fields to the drawer. The web app resolves each click against live rows.
export function quickTimer(
  entries: Entry[],
  me: string,
  labels: Labels,
  now: number,
  timer?: Entry<Timer>,
) {
  const date = iso(now)
  const report = summarize(entries, me, midnight(date), timeAt(date, 1440), now)
  const choices = new Map<string, TimerSource>()
  const items: {
    kind: string
    id: string
    title: string
    detail: string
    color: string
    linked: boolean
  }[] = []
  const add = (r: TimerSource, detail: string) => {
    const v = r.value
    const label = labels.get(v.cat, r.owner)
    const id = JSON.stringify([me, timer?.id, v.kind, r.id, r.rev])
    const linked =
      !!timer &&
      (v.kind === 'plan'
        ? timer.value.planId === r.id
        : !timer.value.planId &&
          !unassignedTimer(timer.value) &&
          timer.value.title === v.title &&
          timer.value.cat === v.cat)
    choices.set(id, r)
    items.push({
      kind: v.kind,
      id,
      title: v.title,
      detail: detail + ' · ' + label.title,
      color: label.color,
      linked,
    })
  }
  const plans = report.plans.filter((p) => !p.value.skipped && belongs(p, me))
  const rank = (p: (typeof plans)[number]) => (p.value.end <= now ? 2 : p.value.start > now ? 1 : 0)
  plans.sort(
    (a, b) =>
      rank(a) - rank(b) ||
      (rank(a) === 2 ? b.value.end - a.value.end : a.value.start - b.value.start),
  )
  for (const r of plans.slice(0, 60)) add(r, spanText([r.value.start, r.value.end]))
  const tasks = ofKind(entries, 'task').filter((r) => r.owner === me)
  for (const r of tasks.slice(0, 60)) add(r, compact(r.value.duration * MINUTE))
  const recent = ofKind(entries, 'log').filter(
    (r) => r.owner === me && !r.value.hidden && r.value.ranges.length,
  )
  recent.sort((a, b) => b.value.ranges.at(-1)![1] - a.value.ranges.at(-1)![1])
  const seen = new Set<string>()
  for (const r of recent) {
    const key = r.value.cat + ':' + r.value.title
    if (seen.has(key)) continue
    seen.add(key)
    add(r, compact(elapsed(r.value.ranges)))
    if (seen.size === 12) break
  }
  const activeId = timer?.id || ''
  const message =
    'timer:drawer:' + JSON.stringify({ activeId, total: compact(report.actual), items })
  return { choices, items, message }
}

export function assignTimer(timer: Timer, source: TimerSource): Timer {
  const value = { ...timer, title: source.value.title, cat: source.value.cat }
  if (source.value.kind === 'plan') value.planId = source.id
  else delete value.planId
  return value
}

// A change of subject never starts a second clock or resumes a paused one.
export async function pickTimerSource(
  { timer, start, commit, labels }: Pick<Workspace, 'timer' | 'start' | 'commit' | 'labels'>,
  source?: TimerSource,
) {
  if (!timer) return start(source)
  const next = source
    ? assignTimer(timer.value, source)
    : { ...timer.value, title: timerTitle, cat: labels.first }
  if (!source) delete next.planId
  return commit(timer.id, next, timer)
}
