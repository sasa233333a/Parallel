import { useCallback, useLayoutEffect, useState } from 'react'
import { periodsList, type Period } from './calendar.ts'
import { readAppearance, type SunPlace, type Theme } from './solar.ts'
import { iosPilot } from './edition.ts'

const key = 'duallog-view-2'
const viewKey = iosPilot ? 'parallel-ios-pilot-view-1' : key
export const timerSkins = [
  { id: 'classic', label: '经典' },
  { id: 'bear', label: '自嘲熊' },
  { id: 'capoo', label: '咖波' },
] as const
export type TimerSkin = (typeof timerSkins)[number]['id']

export const textSizes = [
  { id: 'small', label: '小' },
  { id: 'standard', label: '标准' },
  { id: 'large', label: '大' },
  { id: 'extra-large', label: '特大' },
] as const

export type Prefs = {
  timerSkin: TimerSkin
  period: Period
  textSize: (typeof textSizes)[number]['id']
  theme: Theme
  sunPlace?: SunPlace
  height: 60 | 80 | 108
  plans: boolean
  wake: number
  sleep: number
  single: boolean
}

const defaults: Prefs = {
  timerSkin: 'classic',
  period: 'day',
  theme: 'auto',
  textSize: 'standard',
  height: 80,
  plans: true,
  wake: 7,
  sleep: 23,
  single: false,
}

// A malformed value can be replaced. If storage itself is inaccessible, let
// the caller skip the entire read-modify-write rather than lose other fields.
function storedFields(): Partial<Prefs> {
  const raw = window.localStorage.getItem(viewKey)
  try {
    const value = JSON.parse(raw || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

export function readPrefs(): Prefs {
  try {
    const value = { ...defaults, ...storedFields() }
    return {
      ...value,
      period: periodsList.includes(value.period) ? value.period : 'day',
      timerSkin: timerSkins.find((skin) => skin.id === value.timerSkin)?.id ?? defaults.timerSkin,
      textSize: textSizes.find((size) => size.id === value.textSize)?.id ?? defaults.textSize,
      ...readAppearance(value.theme, value.sunPlace),
    }
  } catch {
    return defaults
  }
}

// Device preferences stay outside the calendar store and its sync queue.
export function useViewPrefs() {
  const [prefs, setPrefs] = useState(readPrefs)
  const settings = useCallback((changes: Partial<Prefs>) => {
    setPrefs((p) => ({ ...p, ...changes }))
    try {
      // Another tab may have edited unrelated fields since this view mounted.
      window.localStorage.setItem(viewKey, JSON.stringify({ ...storedFields(), ...changes }))
    } catch {
      /* use this view only */
    }
  }, [])
  // Run before the first paint, including content rendered into dialog portals.
  useLayoutEffect(() => {
    document.documentElement.dataset.textSize = prefs.textSize
  }, [prefs.textSize])
  return { prefs, settings }
}
