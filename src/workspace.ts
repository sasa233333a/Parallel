import type { SunPlace, Theme } from './solar.ts'
import { useMemo } from 'react'
import { daily } from './model.ts'
import { createContext, useContext } from 'react'
import type { Entry, Log, Plan, Task, Timer, TimerSource, Value } from './model.ts'
import type { Planner, View } from './sync.ts'
import type { UpdateState } from './desktop.ts'

import type { Labels, labelView } from './labels.ts'
export type Panel =
  | {
      type: 'editor'
      entry?: Entry
      draft?: Plan | Log | Task
      assign?: boolean
      fixedSpan?: boolean
      explicitKind?: boolean
    }
  | { type: 'finish'; timer: Entry<Timer> }
  | { type: 'timerLink'; timerId?: string }
  | { type: 'overlap'; ids: string[]; who: string }
  | { type: 'account'; code?: string; connect?: boolean }
  | {
      type:
        | 'labels'
        | 'date'
        | 'settings'
        | 'import'
        | 'conflicts'
        | 'together'
        | 'hiddenRecords'
        | 'review'
    }

import type { Period } from './calendar.ts'
import { calendarData, periodStart } from './calendar.ts'
export type Prefs = {
  period: Period
  theme: Theme
  sunPlace?: SunPlace
  height: 60 | 80 | 108
  plans: boolean
  wake: number
  sleep: number
  single: boolean
}
export type Workspace = {
  planner: Planner
  view: View
  entries: Entry[]
  labels: Labels
  filters: ReturnType<typeof labelView>
  filterBy: (id: string) => void
  me: string
  other?: string
  day: string
  today: string
  now: number
  timer?: Entry<Timer>
  updates?: UpdateState
  showNotes: (version: string) => void
  prefs: Prefs
  goto: (day: string, locate?: number) => void
  zoom: (period: Period, day: string) => void
  pickDay: (day: string, locate?: number, step?: number) => void
  settings: (changes: Partial<Prefs>) => void
  revealTaskTargets: () => () => void
  open: (p: Panel) => void
  close: () => void
  notify: (msg: string, undo?: () => Promise<void>) => void
  commit: (
    id: string,
    value: Value | null,
    from?: Entry,
    feedback?: string,
    reply?: boolean,
  ) => Promise<void>
  start: (source?: TimerSource) => Promise<void>
}
export const Context = createContext<Workspace | null>(null)
export const useDesk = () => useContext(Context)!
export function download(data: unknown, name: string) {
  const href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  )
  const a = document.createElement('a')
  a.download = name + '.json'
  a.href = href
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 2000)
}
export function initials(name: string) {
  return Array.from(name.trim())[0]?.toUpperCase() || '我'
}

export function useReport() {
  const { entries, me, day, now, prefs } = useDesk()
  return useMemo(
    () => daily(entries, me, day, now, prefs.wake, prefs.sleep),
    [entries, day, me, now, prefs.wake, prefs.sleep],
  )
}
export function useCalendar(
  entries: Entry[],
  rows: Entry[],
  me: string,
  day: string,
  now: number,
  prefs: Prefs,
) {
  const { period, single, plans, height } = prefs
  const first = periodStart(day, period)
  return useMemo(
    () =>
      period === 'day'
        ? null
        : calendarData(rows, me, first, period, now, { single, plans, height }, entries),
    [entries, rows, me, first, period, now, single, plans, height],
  )
}

export function useSaveToCalendar() {
  const {
    me,
    filters: { active },
    filterBy,
    commit,
  } = useDesk()
  return async (id: string, value: Plan | Log | Task, base?: Entry, feedback?: string) => {
    const clear =
      active &&
      (active.owner !== me || active.cat !== value.cat) &&
      (value.kind === 'plan' || (value.kind === 'log' && !value.hidden))
    await commit(id, value, base, clear && feedback ? feedback + '，已清除筛选' : feedback)
    if (clear) filterBy('')
  }
}
