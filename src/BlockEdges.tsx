import { useDesk } from './workspace.ts'
import { clock, dayMinutes, type Block } from './model.ts'
import { canRetime } from './calendar.ts'
import { laneStyle, plannedTime, useBlockActions } from './CalendarActions.tsx'

export function ResizeHandles({ block, tail = false }: { block: Block; tail?: boolean }) {
  if (!canRetime(block)) return null
  return (
    <>
      {!tail && <span data-resize="start" className="handle" aria-hidden="true" />}
      <span data-resize="end" className="handle" aria-hidden="true" />
    </>
  )
}

// The dashed portion is a separate hit target. It always opens the complete
// original plan, never the timer or a new record starting at the moving seam.
export function PlanTail({
  head,
  day,
  unit,
  slim,
  week = false,
}: {
  head: Block
  day: string
  unit: number
  slim: boolean
  week?: boolean
}) {
  const { inspect } = useBlockActions()
  const { labels, me } = useDesk()
  const plan = head.timerPlan
  if (!plan || plan.end <= head.end) return null
  const top = dayMinutes(head.end, day) * unit + 1
  const height = dayMinutes(plan.end, day) * unit - top - 2
  if (height < 2) return null
  const style = labels.style(head.entry.value.cat, head.entry.owner)
  const label = plan.entry.value.title + plannedTime(head)
  const end = dayMinutes(plan.end, day) === 1440 ? '24:00' : clock(plan.end)
  return (
    <button
      type="button"
      className={(week ? 'week-event' : 'time-block') + ' plan-tail' + (head.count > 1 ? ' stacked' : '')}
      data-cat={head.entry.value.cat}
      data-block={head.entry.id}
      data-part={head.index}
      data-tail
      aria-label={label}
      title={label}
      onClick={() => inspect(plan, day)}
      style={{ ...style, ...(week ? {} : laneStyle(head)), top, height }}
    >
      {slim && height >= 22 && <strong>{head.entry.value.title}</strong>}
      {height >= (slim ? 43 : 22) && <small>{week ? end : '计划至 ' + end}</small>}
      {head.entry.owner === me && plan.entry.owner === me && <ResizeHandles block={plan} tail />}
    </button>
  )
}
