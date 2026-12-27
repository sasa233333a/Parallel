import { CategoryBar, CategoryTable } from './Panels.tsx'
import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Focus } from './navigation.ts'
import type { Block } from './model.ts'
import { revealItem } from './navigation.ts'
import { usePageSwipe } from './usePageSwipe.ts'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useDesk } from './workspace.ts'
import {
  calendarGrid,
  agendaItems,
  agendaTarget,
  pageNames,
  daysFrom,
  movePeriod,
  periods,
  periodsList,
  uniqueBlocks,
  titleFor,
} from './calendar.ts'
import type { CalendarData, Period } from './calendar.ts'
import {
  clock,
  belongs,
  compact,
  duration,
  spanText,
  dateText,
  dayMinutes,
  slotDraft,
  nextStart,
  week,
  weekday,
} from './model.ts'
import { plannedTime, useBlockActions } from './CalendarActions.tsx'
import { ReactionCard } from './Reactions.tsx'
import { WeekCanvas } from './WeekCanvas.tsx'

export function PeriodControl({
  choose,
  turn,
}: {
  choose: (period: Period) => void
  turn: (step: number) => void
}) {
  const {
    prefs: { period },
  } = useDesk()
  const count = periodsList.indexOf(period)
  return (
    <div className="period-switch">
      <button className="icon step" aria-label={pageNames[period][0]} onClick={() => turn(-1)}>
        <ChevronLeft />
      </button>
      <div
        role="group"
        aria-label="日历视图"
        className="period-segment"
        style={{ '--selected': count } as CSSProperties}
      >
        {periodsList.map((p, index) => (
          <button
            key={p}
            aria-label={periods[p] + '视图'}
            aria-pressed={p === period}
            title={periods[p] + '视图 · ' + (index + 1)}
            onClick={() => choose(p)}
          >
            {periods[p]}
          </button>
        ))}
      </div>
      <button className="icon step" aria-label={pageNames[period][1]} onClick={() => turn(1)}>
        <ChevronRight />
      </button>
    </div>
  )
}

function agendaTop(list: HTMLElement, group: HTMLElement, blocks: Block[], at?: number) {
  const top = group.hasAttribute('data-date') ? group.offsetTop : 0
  if (at === undefined) return top
  const id = agendaTarget(blocks, at)
  const row = Array.from(group.querySelectorAll<HTMLElement>('.agenda-line')).find(
    (el) => el.dataset.item === id,
  )
  if (!row) return top
  const rowTop = row.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop
  const header = group.querySelector('.agenda-date')?.clientHeight ?? 0
  const remaining = Math.max(0, list.clientHeight - header - row.clientHeight)
  return Math.max(top, rowTop - header - remaining * 0.4)
}
function Agenda({
  data,
  sidebar = false,
  locate,
}: {
  data: CalendarData
  sidebar?: boolean
  locate: Focus
}) {
  const { day, planner, open, zoom, filters } = useDesk()
  const list = data.byDay.get(day) || []
  const agenda = useRef<HTMLElement>(null)
  // A timer tick refreshes the list, but only explicit navigation should move the viewport.
  const reveal = useEffectEvent(() => {
    const group = agenda.current
    const viewport = sidebar ? group?.closest<HTMLElement>('.review-scroll') : group
    if (!group || !viewport || locate.at === undefined || locate.step) return
    viewport.scrollTop = agendaTop(viewport, group, list, locate.at)
  })
  useLayoutEffect(() => reveal(), [day, locate.serial, sidebar])
  return (
    <section ref={agenda} className="agenda" aria-label="所选日期的日程">
      <button className="agenda-date" title="打开日视图" onClick={() => zoom('day', day)}>
        {dateText(day)} 周{week[weekday(day)]}
        <ChevronRight />
      </button>
      {list.length === 0 ? (
        <div className="empty-agenda">
          {filters.active ? '当日无匹配日程' : '当日暂无日程'}
          {sidebar && (
            <button
              className="text-button"
              onClick={() => {
                const t = planner.now()
                open({ type: 'editor', draft: slotDraft(day, nextStart(day, t), t) })
              }}
            >
              添加日程
            </button>
          )}
        </div>
      ) : (
        <AgendaRows day={day} list={list} />
      )}
    </section>
  )
}

function AgendaRows({ day, list, lane = false }: { day: string; list: Block[]; lane?: boolean }) {
  const { info, inspect } = useBlockActions()
  return agendaItems(list).map(({ block: b, parts, total }) => {
    const v = b.entry.value
    const { caption, text, cls, mark, style } = info(b)
    const split = parts.length > 1
    const last = parts.at(-1)!
    const plannedEnd = last.timerPlan?.end
    const comparison = parts.find((p) => p.comparisonPlan)
    const plan = comparison?.comparisonPlan
    const original = plan && spanText([plan.start, plan.end])
    const status = split || v.kind === 'timer' ? caption + ' · ' + duration(total) : caption
    const accessible = split
      ? v.title +
        '，' +
        status +
        '，' +
        parts.length +
        ' 段，' +
        parts.map((p) => spanText([p.start, p.end])).join('，') +
        plannedTime(comparison ?? last)
      : text
    return (
      <ReactionCard entry={b.entry} layout="agenda"
        key={b.entry.id}
        data-item={b.entry.id}
        className={'agenda-line ' + cls}
        data-cat={v.cat}
        style={style}
        title={accessible}
        aria-label={accessible}
        onClick={() => inspect(b, day)}
      >
        <span className="agenda-copy">
          <b>
            {!lane && mark}
            {v.title}
          </b>
          {!lane ? (
            <small>{status}</small>
          ) : (
            (split || v.kind === 'timer') && (
              <small>
                {duration(total)}
                {v.kind === 'timer' && (v.since ? ' · 计时中' : ' · 已暂停')}
              </small>
            )
          )}
          {!lane && original && original !== spanText([b.start, last.end]) && (
            <small>原计划 {original}</small>
          )}
          {plannedEnd && plannedEnd > last.end && (
            <small>计划至 {dayMinutes(plannedEnd, day) === 1440 ? '24:00' : clock(plannedEnd)}</small>
          )}
        </span>
        <span className="agenda-time">
          {clock(b.start)}
          <small className={split || b.end - b.start < 60000 ? 'summary-time' : undefined}>
            {split
              ? parts.length + ' 段'
              : b.end - b.start < 60000
                ? duration(b.end - b.start)
                : dayMinutes(b.end, day) === 1440
                  ? '24:00'
                  : clock(b.end)}
          </small>
        </span>
      </ReactionCard>
    )
  })
}

function MonthPage({
  data,
  small,
  serial,
}: {
  data: CalendarData
  small: boolean
  serial: number
}) {
  const { day, today, pickDay, zoom, labels } = useDesk()
  const { info, inspect } = useBlockActions()
  const dates = calendarGrid(day)
  const gridRef = useRef<HTMLDivElement>(null)
  const [capacity, setCapacity] = useState(3)
  useLayoutEffect(() => {
    const grid = gridRef.current
    const viewport = grid?.parentElement
    const selection = grid?.querySelector<HTMLElement>('.month-cell.selected')
    if (!viewport || !selection) return
    const reveal = () => {
      viewport.scrollTop = revealItem(
        viewport.scrollTop,
        viewport.clientHeight,
        selection.offsetTop,
        selection.offsetHeight,
        viewport.querySelector<HTMLElement>('.month-heading')?.offsetHeight ?? 0,
      )
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(viewport)
    return () => observer.disconnect()
  }, [day, small, serial])
  useLayoutEffect(() => {
    if (small || !gridRef.current) return
    const node = gridRef.current
    const measure = () => {
      const cell = node.querySelector('section')
      if (cell) setCapacity(Math.max(1, Math.floor((cell.clientHeight - 35) / 21)))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [small, dates.length])
  return (
    <section className="calendar-month" aria-label="月视图日历">
      <div className="month-heading">
        {week.map((w) => (
          <span key={w}>{small ? w : '周' + w}</span>
        ))}
      </div>
      <div
        className="month-cells"
        ref={gridRef}
        style={{ '--weeks': dates.length / 7 } as CSSProperties}
      >
        {dates.map((d) => {
          const list = uniqueBlocks(data.byDay.get(d) || [])
          const other = d.slice(0, 7) !== day.slice(0, 7)
          const amount = list.length > capacity ? capacity - 1 : capacity
          const dots = Array.from(
            new Map(
              list.map((b) => [labels.get(b.entry.value.cat, b.entry.owner).color, b]),
            ).values(),
          )
          const text = dateText(d, true) + (list.length ? '，' + list.length + ' 项日程' : '')
          const cls =
            'month-cell' +
            (other ? ' outside' : '') +
            (d === day ? ' selected' : '') +
            (d === today ? ' current' : '')
          const number = <span className="day-number">{Number(d.slice(8))}</span>
          if (small)
            return (
              <button
                className={cls}
                key={d}
                aria-label={text}
                aria-pressed={day === d}
                aria-current={d === today ? 'date' : undefined}
                title={d === day ? '打开日视图' : text}
                onClick={() => (day === d ? zoom('day', d) : pickDay(d))}
              >
                {number}
                <span className="month-dots" aria-hidden>
                  {dots.slice(0, 3).map(({ entry: e }) => (
                    <i
                      key={e.id}
                      data-cat={e.value.cat}
                      style={labels.style(e.value.cat, e.owner)}
                    />
                  ))}
                </span>
              </button>
            )
          return (
            <section key={d} className={cls} data-task-day={d}>
              <button
                className="date-plane"
                aria-label={text}
                aria-pressed={day === d}
                aria-current={d === today ? 'date' : undefined}
                onClick={() => pickDay(d)}
                onDoubleClick={() => zoom('day', d)}
              />
              <button
                className="month-number"
                title="打开日视图"
                aria-label={'打开' + dateText(d) + '的日视图'}
                onClick={() => zoom('day', d)}
              >
                {d.endsWith('-01') && <small>{Number(d.slice(5, 7))}月</small>}
                {number}
              </button>
              {list.slice(0, amount).map((b) => {
                const {
                  entry: { value: v },
                } = b
                const { text, style, cls, mark } = info(b)
                return (
                  <button
                    key={b.entry.id}
                    className={'month-event ' + cls}
                    title={text}
                    aria-label={text}
                    data-cat={v.cat}
                    style={style}
                    onClick={() => inspect(b, d)}
                  >
                    <i />
                    {mark}
                    <span>{v.title}</span>
                    <small>{clock(b.start)}</small>
                  </button>
                )
              })}
              {list.length > amount && (
                <button
                  className="more-events"
                  onClick={() => zoom('day', d)}
                  aria-label={dateText(d) + '全部 ' + list.length + ' 项日程'}
                >
                  {amount ? '另有 ' + (list.length - amount) + ' 项' : '共 ' + list.length + ' 项'}
                </button>
              )}
            </section>
          )
        })}
      </div>
    </section>
  )
}

function YearPage({
  data,
  compact,
  serial,
}: {
  data: CalendarData
  compact: boolean
  serial: number
}) {
  const { day, today, zoom } = useDesk()
  const selected = useRef<HTMLElement>(null)
  const focusMonth = day.slice(0, 7)
  useLayoutEffect(() => {
    const node = selected.current
    const grid = node?.parentElement
    if (!grid || !node) return
    const reveal = () => {
      const top = node.offsetTop
      const bottom = top + node.offsetHeight
      // Position a whole row of months. Don't scroll away the first row when all twelve fit.
      if (top < grid.scrollTop || bottom > grid.scrollTop + grid.clientHeight)
        grid.scrollTop = Math.max(0, top - 8)
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(grid)
    return () => observer.disconnect()
  }, [focusMonth, compact, serial])
  return (
    <section className="calendar-year" aria-label="年视图日历">
      {Array.from({ length: 12 }, (_, m) => {
        const month = movePeriod(data.first, 'month', m)
        const dates = calendarGrid(month)
        const selectedMonth = month.startsWith(focusMonth)
        const anchor = selectedMonth ? day : month
        const label = data.first.slice(0, 4) + '年' + (m + 1) + '月'
        const days = (
          <span className="year-dates" aria-hidden={compact || undefined}>
            {week.map((w) => (
              <small key={w}>{w}</small>
            ))}
            {dates.map((d) => {
              if (!d.startsWith(month.slice(0, 7))) return <span key={d} />
              const n = data.byDay.get(d)?.length ?? 0
              const cls =
                'mini-date' +
                (d === day ? ' selected' : '') +
                (d === today ? ' current' : '') +
                (n ? ' marked' : '')
              if (compact)
                return (
                  <span key={d} className={cls} data-date={d}>
                    {Number(d.slice(8))}
                  </span>
                )
              return (
                <button
                  key={d}
                  aria-label={dateText(d, true) + (n ? '，有日程' : '')}
                  aria-current={today === d ? 'date' : undefined}
                  aria-pressed={d === day}
                  className={cls}
                  onClick={() => zoom('day', d)}
                >
                  {Number(d.slice(8))}
                </button>
              )
            })}
          </span>
        )
        return (
          <section
            key={month}
            ref={selectedMonth ? selected : undefined}
            className={'year-month' + (selectedMonth ? ' active-month' : '')}
          >
            {compact ? (
              <button
                className="year-link"
                aria-label={'打开' + label}
                aria-current={selectedMonth ? 'true' : undefined}
                onClick={(ev) => {
                  // A tap anywhere opens the month. A date under the finger is a useful starting point.
                  const hit = (ev.target as HTMLElement).closest<HTMLElement>('[data-date]')
                  zoom('month', hit?.dataset.date ?? anchor)
                }}
              >
                <span className="year-title">{m + 1}月</span>
                {days}
              </button>
            ) : (
              <>
                <button
                  className="year-title"
                  aria-label={'打开' + label}
                  onClick={() => zoom('month', anchor)}
                >
                  {m + 1}月
                </button>
                {days}
              </>
            )}
          </section>
        )
      })}
    </section>
  )
}

function PocketWeek({ data, locate }: { data: CalendarData; locate: Focus }) {
  const { day, today, pickDay, zoom, me, other, view, prefs } = useDesk()
  const paired = !!other && !prefs.single
  const days = daysFrom(data.first, 7)
  const scroller = useRef<HTMLDivElement>(null)
  const anchor = useRef<string | null>(null)
  const visibleDay = (d: string) =>
    scroller.current?.querySelector<HTMLElement>('[data-date="' + d + '"]')
  const reveal = useEffectEvent(() => {
    const list = scroller.current
    const group = visibleDay(day)
    if (!list || !group) return
    // Restore the right day on entry or Today. Never reset a long list when returning from an editor.
    const tapped = anchor.current === day
    anchor.current = null
    if (
      tapped ||
      locate.at !== undefined ||
      group.offsetTop + group.offsetHeight <= list.scrollTop ||
      group.offsetTop >= list.scrollTop + list.clientHeight ||
      list.scrollTop === 0
    ) {
      list.scrollTo({
        top: agendaTop(list, group, data.byDay.get(day) ?? [], locate.at),
        behavior:
          tapped && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'smooth'
            : 'instant',
      })
    }
  })
  useLayoutEffect(() => reveal(), [day, locate.serial])
  return (
    <section className="pocket-week" aria-label="本周日程">
      <div className="week-strip" aria-label="本周日期">
        {days.map((d, i) => {
          const n = uniqueBlocks(data.byDay.get(d) || []).length
          return (
            <button
              key={d}
              aria-pressed={day === d}
              aria-current={today === d ? 'date' : undefined}
              aria-label={dateText(d, true) + '，' + n + ' 项日程'}
              className={'cal-date' + (today === d ? ' today' : '') + (n ? ' marked' : '')}
              onClick={() => {
                if (day === d) return zoom('day', d)
                anchor.current = d
                pickDay(d)
              }}
            >
              <small>{week[i]}</small>
              <span>{Number(d.slice(8))}</span>
            </button>
          )
        })}
      </div>
      {paired && (
        <div className="pocket-owners">
          <span>我</span>
          <span>{view.session?.partner?.displayName || '搭档'}</span>
        </div>
      )}
      <div className="week-list" ref={scroller}>
        {days.map((d, i) => {
          const list = data.byDay.get(d) || []
          return (
            <section
              key={d}
              data-date={d}
              className={'agenda' + (d === day ? ' selected' : '')}
              aria-label={dateText(d) + (list.length ? '的日程' : '，无日程')}
            >
              <button className="agenda-date" title="打开日视图" onClick={() => zoom('day', d)}>
                {dateText(d)} 周{week[i]}
                {today === d && <span className="today-hint">今天</span>}
                <ChevronRight />
              </button>
              {paired && list.length > 0 ? (
                <div className="pocket-pair">
                  {[me, other].map((who) => (
                    <div key={who}>
                      <AgendaRows day={d} list={list.filter((b) => belongs(b.entry, who))} lane />
                    </div>
                  ))}
                </div>
              ) : (
                <AgendaRows day={d} list={list} />
              )}
            </section>
          )
        })}
      </div>
    </section>
  )
}

export function CalendarViews({
  data,
  phone,
  compact,
  turn,
  locate,
}: {
  data: CalendarData
  phone: boolean
  compact: boolean
  turn: (n: number, minute?: number) => void
  locate: Focus
}) {
  const {
    day,
    other,
    prefs: { period, single },
  } = useDesk()
  const showList = period === 'month' && compact
  const scene = useRef<HTMLDivElement>(null)
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = scene.current
    if (!el || period !== 'week') return
    const measure = () => setNarrow(el.clientWidth > 0 && el.clientWidth < 810)
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [period, data.first])
  const weekList = phone || (narrow && !!other && !single)
  const swipe = usePageSwipe(turn, period !== 'week' || weekList)
  return (
    <div
      className={'calendar-scene view-' + period + (showList ? ' compact-overview' : '')}
      ref={scene}
      key={period + data.first}
      data-swipe={locate.step}
      {...swipe}
    >
      {period === 'month' ? (
        <MonthPage data={data} small={compact} serial={locate.serial} />
      ) : period === 'year' ? (
        <YearPage data={data} compact={compact} serial={locate.serial} />
      ) : weekList ? (
        <PocketWeek data={data} locate={locate} />
      ) : (
        <WeekCanvas data={data} locate={locate} turn={turn} />
      )}
      {showList && <Agenda key={day} data={data} locate={locate} />}
    </div>
  )
}
export function PeriodStrip({ data, expand }: { data: CalendarData; expand: () => void }) {
  const { prefs } = useDesk()
  return (
    <button className="period-strip" onClick={expand}>
      <span>{periods[prefs.period]}复盘</span>
      <CategoryBar stats={data.stats} />
      <strong>已记录 {compact(data.actual)}</strong>
      <ChevronRight />
    </button>
  )
}

export function PeriodReport({ data, locate }: { data: CalendarData; locate?: Focus }) {
  const { day, prefs, close, zoom } = useDesk()
  const { period } = prefs
  const year = period === 'year'
  const points = new Map<string, number>()
  let days = 0
  for (const [date, times] of data.buckets) {
    if (!times.actual) continue
    days++
    const key = year ? date.slice(0, 7) + '-01' : date
    points.set(key, (points.get(key) ?? 0) + times.actual)
  }
  const dates = [...points.keys()].sort()
  const max = Math.max(1, ...points.values())
  return (
    <section className="review range-report">
      <div className="row panel-title">
        <h2>{titleFor(day, period)}复盘</h2>
      </div>
      <div className="record-total">
        <span>已记录{days > 0 && ' · ' + days + ' 天'}</span>
        <strong>{compact(data.actual)}</strong>
      </div>
      {data.actual > 0 && (
        <div className="categories">
          <CategoryTable r={data} />
        </div>
      )}
      {locate && <Agenda data={data} locate={locate} sidebar />}
      {!!dates.length && (
        <div className="group time-details">
          <h3>{year ? '每月' : '每日'}记录</h3>
          {dates.map((date) => {
            const point = points.get(date)!
            const label = year
              ? Number(date.slice(5, 7)) + '月'
              : dateText(date) + ' 周' + week[weekday(date)]
            return (
              <button
                className="line period-row"
                key={date}
                onClick={() => {
                  close()
                  zoom(year ? 'month' : 'day', date)
                }}
              >
                <span>{label}</span>
                <i>
                  <i style={{ width: (point * 100) / max + '%' }} />
                </i>
                <small>{compact(point)}</small>
                <ChevronRight />
              </button>
            )
          })}
        </div>
      )}
    </section>
  )
}
