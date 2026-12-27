import { Fragment, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import {
  belongs,
  blockIds,
  clock,
  compactLanes,
  dateText,
  dayMinutes,
  timerBox,
  displayBlocks,
  slotDraft,
  pad,
  timeAt,
  week,
} from './model.ts'
import type { Block } from './model.ts'
import { daysFrom, dragSpan, retime } from './calendar.ts'
import type { CalendarData } from './calendar.ts'
import { useBlockActions } from './CalendarActions.tsx'
import { PlanTail, ResizeHandles } from './BlockEdges.tsx'
import { blockDrag, useBlockDragEvents, type BlockDrag } from './useBlockDrag.ts'
import { useDesk } from './workspace.ts'
import { holdDelay } from './navigation.ts'
import type { Focus } from './navigation.ts'
import { usePageSwipe } from './usePageSwipe.ts'
import { errorMessage } from './sync.ts'
import { ReactionCard } from './Reactions.tsx'

type Preview = {
  date: string
  mode: BlockDrag['mode']
  top: number
  start: number
  end: number
  rangeOffset?: number
  block?: Block
}
type Drag = BlockDrag & {
  x: number
  y: number
  date: string
  origin: number
  ready: boolean
  view?: Preview
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

function PreviewTime({ date, mode, start, end, rangeOffset }: Preview) {
  const from = clock(timeAt(date, start))
  const to = end === 1440 ? '24:00' : clock(timeAt(date, end))
  if (mode === 'start') return from
  if (mode === 'end') return to
  return (
    <span className="week-ghost-range" style={{ top: rangeOffset }}>
      {from} – {to}
    </span>
  )
}

export function WeekCanvas({
  data,
  locate,
  turn,
}: {
  data: CalendarData
  locate: Focus
  turn: (n: number, minute?: number) => void
}) {
  const { prefs, now, today, day, me, other, view, commit, notify, open, pickDay, zoom, planner } = useDesk()
  const paired = !!other && !prefs.single
  const people = paired ? [me, other] : [me]
  const peer = view.session?.partner?.displayName || '搭档'
  const { info, inspect } = useBlockActions()
  const dates = daysFrom(data.first, 7)
  const height = prefs.height
  const unit = height / 60
  const scroll = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const [preview, setPreview] = useState<Preview | null>(null)
  const active = useRef<Drag | null>(null)
  const suppress = useRef(0)
  const current = dates.includes(today) ? dayMinutes(now, today) * unit : null
  const visibleOffset = () =>
    Math.max(
      26,
      ((scroll.current?.clientHeight ?? 0) - (canvas.current?.parentElement?.offsetTop ?? 0)) *
        0.28,
    )
  const swipe = usePageSwipe((n) => {
    if (active.current?.ready || !scroll.current) return
    turn(n, (scroll.current.scrollTop + visibleOffset()) / unit)
  })
  const focus = useEffectEvent((changing: boolean) => {
    const el = scroll.current
    if (!el || (changing && locate.at === undefined)) return
    const first = data.byDay.get(day)?.[0]
    const initial =
      day === today
        ? dayMinutes(now, today)
        : first
          ? dayMinutes(first.start, day)
          : prefs.wake * 60
    const target = locate.at === undefined ? initial : dayMinutes(locate.at, day)
    el.scrollTop = Math.max(0, target * unit - visibleOffset())
  })
  useLayoutEffect(() => {
    focus(false)
  }, [data.first, height, paired])
  useLayoutEffect(() => focus(true), [locate.serial])
  function position(y: number) {
    return (y - canvas.current!.getBoundingClientRect().top) / unit
  }
  function dateAt(x: number) {
    const bounds = canvas.current!.getBoundingClientRect()
    return dates[clamp(Math.floor(((x - bounds.left) * 7) / bounds.width), 0, 6)]
  }
  function cancel() {
    clearTimeout(active.current?.hold)
    active.current = null
    setPreview(null)
  }
  function begin(x: number, y: number, target: HTMLElement, touch: boolean) {
    if (active.current || target.closest('.peer-lane')) return
    const date = dateAt(x)
    const mine = (data.byDay.get(date) ?? []).filter((b) => belongs(b.entry, me))
    const drag = blockDrag(target, y, displayBlocks(mine, height), me)
    if (!drag) return
    const g: Drag = {
      ...drag,
      x,
      y,
      date,
      origin: position(y),
      ready: !touch || drag.mode === 'start' || drag.mode === 'end',
    }
    active.current = g
    if (!g.ready)
      g.hold = window.setTimeout(() => {
        if (active.current === g) {
          g.ready = true
          update(g, x, y)
        }
      }, holdDelay)
  }
  function update(g: Drag, x: number, y: number) {
    const date = g.mode === 'move' ? dateAt(x) : g.date
    const minute = position(y)
    let start = clamp(Math.round(g.origin / 15) * 15, 0, 1425)
    let end = start + 30
    if (g.block) {
      const span = dragSpan(g.block, g.date, g.mode, minute - g.origin, now, g.seam)
      start = span.start
      end = span.end
    } else {
      const bound = clamp(Math.round(minute / 15) * 15, 0, 1440)
      if (bound < start) {
        end = start
        start = bound
      } else end = bound === start ? start + 30 : bound
    }
    const top = g.seam ? dayMinutes(g.seam, date) : start
    // Above the selection by default. Near the sticky header place the
    // floating range below a short selection or inside a long one.
    const room = top * unit - scroll.current!.scrollTop
    const rangeOffset =
      room < 42 ? Math.max(-room, clamp((end - top) * unit, 22, 40)) + 6 : undefined
    g.view = { date, mode: g.mode, top, start, end: Math.min(1440, end), block: g.block, rangeOffset }
    setPreview(g.view)
  }
  function move(x: number, y: number, ev: Event) {
    const g = active.current
    if (!g) return
    const distance = Math.hypot(x - g.x, y - g.y)
    if (!g.ready) {
      if (distance > 7) cancel()
      return
    }
    if (!g.view && distance < 5) return
    if (ev.cancelable) ev.preventDefault()
    const sc = scroll.current
    if (sc) {
      const bounds = sc.getBoundingClientRect()
      if (y < bounds.top + (canvas.current?.parentElement?.offsetTop ?? 0) + 16) sc.scrollTop -= 10
      if (y > bounds.bottom - 30) sc.scrollTop += 10
    }
    update(g, x, y)
  }
  async function finish() {
    const g = active.current
    cancel()
    if (!g?.view) return
    suppress.current = Date.now() + 420
    const { date, start, end, block } = g.view
    if (!block || g.mode === 'create') {
      pickDay(date)
      open({ type: 'editor', draft: slotDraft(date, start, planner.now(), end - start), fixedSpan: true })
      return
    }
    const change = retime(block, date, start, end, g.mode, now)
    if (change.error) return notify(change.error)
    if (!change.value) return
    try {
      await commit(block.entry.id, change.value, block.entry, change.feedback)
      pickDay(date)
    } catch (e) {
      notify(errorMessage(e))
    }
  }
  useBlockDragEvents(active, move, finish, cancel)
  return (
    <div
      className={'week-canvas' + (paired ? ' week-duo' : '')}
      ref={scroll}
      {...swipe}
      aria-label="一周时间线"
      style={{ '--unit': height + 'px' } as CSSProperties}
    >
      <div className="week-matrix">
        <div className="week-head">
          <div className="week-corner" />
          {dates.map((d, i) => (
            <button
              key={d}
              aria-label={dateText(d, true)}
              aria-pressed={day === d}
              aria-current={today === d ? 'date' : undefined}
              className={(d === day ? 'selected ' : '') + (d === today ? 'current' : '')}
              title={'打开' + dateText(d) + '的日视图'}
              onClick={() => zoom('day', d)}
            >
              <span className="week-date">
                <small>周{week[i]}</small>
                <span className="day-number">{Number(d.slice(8))}</span>
              </span>
              {paired && (
                <span className="week-owners">
                  <span>我</span>
                  <span>{peer}</span>
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="week-body" style={{ height: height * 24 }}>
          <div className="week-hours">
            {Array.from({ length: 23 }, (_, i) => (
              <span
                key={i}
                style={{
                  top: (i + 1) * height,
                  visibility:
                    current !== null && Math.abs(current - (i + 1) * height) < 18
                      ? 'hidden'
                      : undefined,
                }}
              >
                {pad(i + 1)}:00
              </span>
            ))}
            {current !== null && (
              <time className="week-time" style={{ top: clamp(current, 11, height * 24 - 11) }}>
                {clock(now)}
              </time>
            )}
          </div>
          <div
            className="week-columns"
            ref={canvas}
            onPointerDown={(e) => {
              if (e.isPrimary && e.pointerType !== 'touch' && e.button === 0)
                begin(e.clientX, e.clientY, e.target as HTMLElement, false)
            }}
            onTouchStart={(e) => {
              if (e.touches.length === 1)
                begin(e.touches[0].clientX, e.touches[0].clientY, e.target as HTMLElement, true)
              else cancel()
            }}
            onClickCapture={(e) => {
              if (e.detail && Date.now() < suppress.current) {
                e.stopPropagation()
                e.preventDefault()
              }
            }}
            onContextMenu={(e) => {
              if (active.current) e.preventDefault()
            }}
          >
            {dates.map((d) => {
              const blocks = data.byDay.get(d) || []
              return (
                <div key={d} className={'week-col' + (d === day ? ' selected' : '')}>
                  {people.map((who) => {
                    const mine = who === me
                    const column = displayBlocks(
                      blocks.filter((b) => belongs(b.entry, who)),
                      height,
                    )
                    return (
                      <div
                        key={who}
                        className={'week-lane ' + (mine ? 'own-lane' : 'peer-lane')}
                        data-task-day={mine ? d : undefined}
                        aria-label={dateText(d) + ' · ' + (mine ? '我' : peer)}
                        onClick={(e) => {
                          if (e.target === e.currentTarget) pickDay(d)
                        }}
                        onDoubleClick={(e) => {
                          if (mine && e.currentTarget === e.target)
                            open({
                              type: 'editor',
                              draft: slotDraft(
                                d,
                                Math.min(1425, Math.floor(position(e.clientY) / 15) * 15),
                                planner.now(),
                              ),
                            })
                        }}
                      >
                        {compactLanes(column, height, 0).map((b) => {
                          const s = dayMinutes(b.start, d),
                            e = dayMinutes(b.end, d)
                          const box = {
                            top: Math.min(1440 * unit - 23, s * unit + 1),
                            height: Math.max(22, (e - s) * unit - 3),
                          }
                          if ('members' in b) {
                            const ids = blockIds(b.members)
                            const capacity = Math.max(0, Math.floor((box.height - 23) / 18))
                            const samples = b.members.slice(0, capacity)
                            return (
                              <button
                                key={ids.join()}
                                data-group
                                aria-label={
                                  b.members.length +
                                  ' 项日程，' +
                                  b.members.map((b) => b.entry.value.title).join('，')
                                }
                                className="week-group"
                                title={b.members.map((r) => r.entry.value.title).join('、')}
                                style={box}
                                onClick={() => {
                                  pickDay(d)
                                  open({ type: 'overlap', ids, who })
                                }}
                              >
                                <b>{b.members.length} 项</b>
                                {samples.map((sample) => (
                                  <span
                                    className="week-sample"
                                    key={sample.entry.id + sample.index}
                                    data-cat={sample.entry.value.cat}
                                    style={info(sample).style}
                                  >
                                    {sample.entry.value.title}
                                  </span>
                                ))}
                              </button>
                            )
                          }
                          const { text, cls, style } = info(b)
                          const timed = timerBox(b, column, d, now, unit)
                          const cardHeight = timed?.style.height ?? box.height
                          const cardTop = timed?.style.top ?? box.top
                          const { entry } = b
                          const v = entry.value
                          const merged = (b.parts?.length ?? 0) > 1
                          const attached = b.timerPlan && b.timerPlan.end > b.end
                          const event = (
                            <ReactionCard entry={entry} layout="week"
                              data-at-now={
                                (d === today && current !== null && current >= cardTop &&
                                  current <= cardTop + cardHeight) || undefined
                              }
                              className={
                                'week-event ' +
                                cls +
                                (cardHeight < 42 ? ' one-line' : '') +
                                (timed?.running ? ' live-timer' : '') +
                                (attached ? ' with-tail' : '') +
                                (timed && cardHeight < 16 ? ' timer-slim' : '') +
                                (preview?.block?.entry.id === entry.id &&
                                preview.block.index === b.index
                                  ? ' source'
                                  : '')
                              }
                              data-cat={v.cat}
                              data-block={entry.id}
                              data-part={b.index}
                              aria-label={text}
                              title={text}
                              onClick={() => inspect(b, d)}
                              style={{
                                ...box,
                                ...timed?.style,
                                ...style,
                              }}
                            >
                              <b className={cardHeight >= 58 ? 'wrap-title' : ''}>{v.title}</b>
                              {cardHeight >= 42 && (
                                <small>{merged ? b.parts!.length + ' 段' : clock(b.start)}</small>
                              )}
                              {mine && entry.owner === me && <ResizeHandles block={b} />}
                            </ReactionCard>
                          )
                          return (
                            <Fragment key={entry.id + '-' + b.index}>
                              {event}
                              {attached && (
                                <PlanTail head={b} day={d} unit={unit} slim={cardHeight < 16} week />
                              )}
                            </Fragment>
                          )
                        })}
                        {mine && preview?.date === d && (
                          <div
                            className="week-ghost"
                            data-mode={preview.mode}
                            style={{
                              top: Math.min(preview.top * unit, 1440 * unit - 22),
                              height: Math.max(22, (preview.end - preview.top) * unit),
                            }}
                          >
                            <PreviewTime {...preview} />
                          </div>
                        )}
                      </div>
                    )
                  })}
                  {d === today && current !== null && (
                    <i className="week-now" style={{ top: current }} />
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}
