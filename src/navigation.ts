import { offset, timeAt } from './model.ts'
import { monday, movePeriod } from './calendar.ts'
import type { Period } from './calendar.ts'

export type Focus = { serial: number; at?: number; step?: number }
export const holdDelay = 360

// The floating phone tab bar covers the scroll view's bottom padding.
export function bottomInset(scroll: HTMLElement) {
  return parseFloat(window.getComputedStyle(scroll).paddingBottom) || 0
}

export function layoutFor(width: number, height: number) {
  // A phone in landscape still needs the same navigation and selected tab as in portrait.
  if (width >= 540 && width < 1140 && height <= 500) return 'pad'
  return width >= 1140 ? 'full' : width >= 900 ? 'medium' : width >= 660 ? 'pad' : 'phone'
}

export function yearContext(day: string, period: Period, today: string) {
  if (period === 'month' || period === 'year') return ''
  const first = period === 'week' ? monday(day) : day
  const firstYear = first.slice(0, 4)
  const endYear = (period === 'week' ? offset(first, 6) : first).slice(0, 4)
  if (firstYear !== endYear) return firstYear + '–' + endYear + '年'
  return firstYear === today.slice(0, 4) ? '' : firstYear + '年'
}

export function nextPage(day: string, period: Period, step: number, preferred: number, minute?: number) {
  const date = movePeriod(day, period, step, preferred)
  return {
    date,
    at:
      minute !== undefined && (period === 'day' || period === 'week')
        ? timeAt(date, Math.round(minute))
        : undefined,
  }
}

export function pageStep(dx: number, dy: number) {
  if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.8) return 0
  return dx > 0 ? -1 : 1
}

export function revealItem(
  top: number,
  height: number,
  itemTop: number,
  itemHeight: number,
  pinned = 0,
) {
  if (itemTop < top + pinned || itemHeight >= height - pinned) return Math.max(0, itemTop - pinned)
  if (itemTop + itemHeight > top + height) return itemTop + itemHeight - height
  return top
}
