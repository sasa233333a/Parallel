import type { PointerEvent as PointerStart, TouchEvent as TouchStart } from 'react'
import { key, nextStart, slotDraft, spanText } from './model.ts'
import type { Entry, Task } from './model.ts'
import { bottomInset, holdDelay } from './navigation.ts'
import { errorMessage, viewRows } from './sync.ts'
import { useDesk, useSaveToCalendar } from './workspace.ts'

type Point = { clientX: number; clientY: number }

// The only drop zones are the user's own day/week tracks and desktop month cells.
function targetAt({ clientX, clientY }: Point) {
  const lane = document.elementFromPoint(clientX, clientY)?.closest<HTMLElement>('[data-task-day]')
  if (!lane) return
  const day = lane.dataset.taskDay!
  const rect = lane.getBoundingClientRect()
  const minute = Math.round(((clientY - rect.top) * 96) / rect.height) * 15
  return {
    day,
    rect,
    minute: lane.classList.contains('month-cell') ? null : Math.max(0, Math.min(1425, minute)),
    scroll: lane.closest<HTMLElement>('.day-scroll,.week-canvas'),
  }
}

function suppressClick() {
  const controller = new window.AbortController()
  const options = { capture: true, signal: controller.signal }
  const clear = () => controller.abort()
  window.addEventListener(
    'click',
    (e) => {
      if (!e.detail) return
      e.preventDefault()
      e.stopPropagation()
      clear()
    },
    options,
  )
  window.addEventListener('pointerdown', clear, options)
  window.setTimeout(clear, 400)
}

export function useTaskDrag() {
  const { planner, me, notify, revealTaskTargets, open, pickDay, day } = useDesk()
  const save = useSaveToCalendar()

  async function place(task: Entry<Task>, target: NonNullable<ReturnType<typeof targetAt>>) {
    try {
      const current = viewRows(planner.view.data, me).find((e) => e.id === task.id)
      if (
        planner.view.owner !== me ||
        current?.owner !== me ||
        JSON.stringify(current.value) !== JSON.stringify(task.value)
      )
        throw Error('stale')
      const now = planner.now()
      const draft = slotDraft(
        target.day,
        target.minute ?? nextStart(target.day, now),
        now,
        task.value.duration,
        task.value,
      )
      if (target.minute === null) {
        // The month specifies a date only. Let the user choose the time.
        open({ type: 'editor', entry: current, draft, assign: true })
        return
      }
      if (draft.kind === 'plan') await save(task.id, draft, current, '已安排到日程')
      else await save(key(), draft, undefined, '已补记，保留原待办')
      if (target.day !== day) pickDay(target.day)
    } catch (e) {
      notify(errorMessage(e))
    }
  }

  return (event: PointerStart<HTMLElement> | TouchStart<HTMLElement>, task: Entry<Task>) => {
    const row: HTMLElement = event.currentTarget
    if ((event.target as Element).closest('.task-check,.icon') || task.owner !== me) return
    const origin = 'touches' in event ? event.touches[0] : event
    const controller = new window.AbortController()
    const opts = { capture: true, passive: false, signal: controller.signal }
    let point: Point = origin
    let restore: (() => void) | undefined
    let frame = 0,
      timer = 0
    const card = document.createElement('div')
    const tint = document.createElement('div')
    const title = document.createElement('strong')
    const detail = document.createElement('span')
    const color = window.getComputedStyle(row.querySelector('.task-check span')!).borderTopColor
    title.textContent = task.value.title
    card.className = 'task-preview'
    tint.className = 'task-slot'
    for (const el of [card, tint]) {
      el.setAttribute('aria-hidden', 'true')
      el.style.setProperty('--cat', color)
    }
    card.append(title, detail)

    function schedule() {
      if (!frame && restore) frame = window.requestAnimationFrame(draw)
    }
    function draw() {
      frame = 0
      const { clientX: x, clientY: y } = point
      const target = targetAt(point)
      tint.hidden = !target
      detail.textContent = '拖到日历安排时间'
      if (target) {
        const { day: date, rect, minute, scroll } = target
        let top = rect.top,
          bottom = rect.bottom
        if (minute !== null && scroll) {
          const unit = rect.height / 1440
          const bounds = scroll.getBoundingClientRect()
          const visibleBottom = bounds.bottom - bottomInset(scroll)
          const edge = scroll
            .querySelector('.track-head,.week-head')!
            .getBoundingClientRect().bottom
          top = Math.max(edge, rect.top + minute * unit)
          bottom = Math.min(
            rect.bottom,
            visibleBottom,
            rect.top + (minute + task.value.duration) * unit,
          )
          const slot = slotDraft(date, minute, planner.now(), task.value.duration, task.value)
          detail.textContent =
            slot.kind === 'plan'
              ? spanText([slot.start, slot.end]) + ' · 计划'
              : spanText(slot.ranges[0]) + ' · 补记'
          const dy = y < edge + 36 ? -7 : y > visibleBottom - 36 ? 7 : 0
          const dx = x < bounds.left + 62 ? -6 : x > bounds.right - 26 ? 6 : 0
          if (dy || dx) scroll.scrollBy(dx, dy)
        } else detail.textContent = date.slice(5).replace('-', '/') + ' · 选择时间'
        Object.assign(tint.style, {
          left: rect.left + 2 + 'px',
          top: top + 'px',
          width: rect.width - 4 + 'px',
          height: Math.max(2, bottom - top) + 'px',
        })
      }
      card.style.left =
        Math.max(8, Math.min(window.innerWidth - card.offsetWidth - 8, x - card.offsetWidth / 2)) +
        'px'
      card.style.top = (y < 88 ? y + 24 : y - card.offsetHeight - 22) + 'px'
    }

    const moved = () =>
      Math.hypot(point.clientX - origin.clientX, point.clientY - origin.clientY) >= 6
    function activate() {
      restore = revealTaskTargets()
      document.body.append(tint, card)
      row.classList.add('moving-task')
      window.addEventListener('scroll', schedule, opts)
      schedule()
    }
    function finish(drop: boolean) {
      controller.abort()
      clearTimeout(timer)
      if (frame) window.cancelAnimationFrame(frame)
      if (!restore) return
      card.remove()
      tint.remove()
      row.classList.remove('moving-task')
      suppressClick()
      const target = drop && moved() && targetAt(point)
      if (target) void place(task, target)
      else restore()
    }
    const cancel = () => finish(false)
    // Focus can move from a toolbar button to the source during pointerdown.
    window.addEventListener('blur', cancel, { signal: controller.signal })
    window.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Escape') cancel()
      },
      opts,
    )
    window.addEventListener('contextmenu', (e) => e.preventDefault(), opts)
    if ('touches' in event) {
      // Keep listening on the original node even when switching from the
      // compact task page to the grid. Short swipes still scroll the task list.
      timer = window.setTimeout(activate, holdDelay)
      window.addEventListener('touchstart', cancel, opts)
      row.addEventListener(
        'touchmove',
        (e) => {
          if (e.touches.length !== 1) return cancel()
          point = e.touches[0]
          if (restore) {
            e.preventDefault()
            schedule()
          } else if (moved()) cancel()
        },
        opts,
      )
      row.addEventListener(
        'touchend',
        (e) => {
          if (restore) e.preventDefault()
          point = e.changedTouches[0]
          finish(true)
        },
        opts,
      )
      row.addEventListener('touchcancel', cancel, opts)
    } else {
      window.addEventListener(
        'pointermove',
        (e) => {
          if (event.pointerId !== e.pointerId) return
          point = e
          if (!restore && moved()) activate()
          if (restore) {
            e.preventDefault()
            schedule()
          }
        },
        opts,
      )
      window.addEventListener(
        'pointerup',
        (e) => {
          if (event.pointerId !== e.pointerId) return
          point = e
          finish(true)
        },
        opts,
      )
      window.addEventListener('pointercancel', cancel, opts)
    }
  }
}
