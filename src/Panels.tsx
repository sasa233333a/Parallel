import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import {
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CloudOff,
  GripVertical,
  Link2,
  LockKeyhole,
  Plus,
  UsersRound,
} from 'lucide-react'
import {
  clock,
  compact,
  draft,
  nextStart,
  dateText,
  duration,
  elapsed,
  finishTimer,
  iso,
  midnight,
  MINUTE,
  offset,
  ofKind,
  rangesOf,
  stopwatchText,
  timerTitle,
  toggleTimer,
  unassignedTimer,
  week,
} from './model.ts'
import type { Entry, Task } from './model.ts'
import { errorMessage } from './sync.ts'
import { useDesk, useReport } from './workspace.ts'
import { useTaskDrag } from './useTaskDrag.ts'
import { Face } from './Avatar.tsx'
import { calendarGrid, daysFrom, movePeriod, monday } from './calendar.ts'
import { usePageSwipe } from './usePageSwipe.ts'
import { desktop } from './desktop.ts'
import { iosPilot } from './edition.ts'
import { pickTimerSource, quickTimer } from './quickTimer.ts'
import { TimerCompanion } from './TimerCompanion.tsx'

function useDates() {
  const {
    filters: { rows: entries },
    day,
    today,
    prefs,
  } = useDesk()
  const dates = useMemo(() => {
    const result = new Set<string>()
    for (const { value: v } of entries) {
      if (v.kind === 'plan' && !v.skipped)
        for (let date = iso(v.start); date <= iso(v.end - 1); date = offset(date, 1))
          result.add(date)
      if (v.kind === 'log' && !v.hidden)
        for (const [s, e] of v.ranges) {
          for (let date = iso(s); date <= iso(e - 1); date = offset(date, 1)) result.add(date)
        }
    }
    return result
  }, [entries])
  return { day, today, dates, prefs }
}
export function Month({ popup = false }: { popup?: boolean }) {
  const { day, today, dates } = useDates()
  const { pickDay, close } = useDesk()
  const [first, setFirst] = useState(day.slice(0, 7) + '-01')
  const nav = (move: number) => setFirst((current) => movePeriod(current, 'month', move))
  const swipe = usePageSwipe(nav, popup)
  const month = new Date(midnight(first))
  return (
    <section className="month" aria-label="月历" {...swipe}>
      <div className="row">
        <strong>
          {month.getFullYear()}年 {month.getMonth() + 1}月
        </strong>
        <div className="actions">
          <button className="icon" aria-label="上个月" onClick={() => nav(-1)}>
            <ChevronLeft />
          </button>
          <button className="icon" aria-label="下个月" onClick={() => nav(1)}>
            <ChevronRight />
          </button>
        </div>
      </div>
      <div className="month-grid">
        {week.map((n) => (
          <small key={n}>{n}</small>
        ))}
        {calendarGrid(first).map((d) => {
          return (
            <button
              key={d}
              aria-label={dateText(d, true)}
              aria-pressed={day === d}
              aria-current={today === d ? 'date' : undefined}
              className={
                'cal-date' +
                (d === today ? ' today' : '') +
                (dates.has(d) ? ' marked' : '') +
                (d.slice(0, 7) !== first.slice(0, 7) ? ' faint' : '')
              }
              onClick={() => {
                pickDay(d)
                if (popup) close()
              }}
            >
              <span>{Number(d.slice(-2))}</span>
            </button>
          )
        })}
      </div>
    </section>
  )
}
export function WeekStrip() {
  const { day, today, dates } = useDates()
  const { pickDay } = useDesk()
  const swipe = usePageSwipe((n) => pickDay(offset(day, 7 * n), undefined, n))
  return (
    <div className="week-strip" aria-label="本周日期" {...swipe}>
      {daysFrom(monday(day), 7).map((d, i) => (
        <button
          key={d}
          aria-label={dateText(d)}
          aria-current={today === d ? 'date' : undefined}
          aria-pressed={d === day}
          className={'cal-date' + (d === today ? ' today' : '') + (dates.has(d) ? ' marked' : '')}
          onClick={() => pickDay(d)}
        >
          <small>{week[i]}</small>
          <span>{Number(d.slice(-2))}</span>
        </button>
      ))}
    </div>
  )
}
export function Status({ slim = false }: { slim?: boolean }) {
  const { view, open } = useDesk()
  const { session, status, data } = view
  const count = Object.keys(data.conflicts).length
  const detail = count
    ? count + ' 项需要确认'
    : {
        offline: '离线 · 已在本机保存',
        pending: '等待同步',
        storage: '本机保存失败',
        local: desktop().info?.localOnly ? '仅此设备' : '登录与同步',
        syncing: '同步中',
        online: '已同步',
        loading: '准备中',
        error: '同步异常',
        expired: '请重新登录',
      }[status]
  const name = session?.account.displayName || (iosPilot ? '本机日程' : '我的账户')
  return (
    <button
      className={'account-link' + (slim ? ' small' : '')}
      title={name + ' · ' + detail}
      aria-label={name + '，' + detail}
      onClick={() => open({ type: 'account' })}
    >
      <span className="avatar">
        <Face person={session?.account} />
        {(!!count || ['error', 'storage', 'offline', 'expired'].includes(status)) && <em />}
      </span>
      {!slim && (
        <>
          <span className="name-stack">
            <strong>{name}</strong>
            <small>
              {status === 'offline' && <CloudOff />}
              {detail}
            </small>
          </span>
          <ChevronRight />
        </>
      )}
    </button>
  )
}
export function Tasks() {
  const { labels, entries, me, day, planner, open, commit, notify } = useDesk()
  const beginDrag = useTaskDrag()
  const tasks = ofKind(entries, 'task').filter((row) => row.owner === me)
  const schedule = (task: Entry<Task>) =>
    open({
      type: 'editor',
      assign: true,
      entry: task,
      draft: draft(day, nextStart(day, planner.now()), task.value.duration, task.value),
    })
  return (
    <section className="tasks">
      <div className="row panel-title">
        <h2>待办 {tasks.length > 0 && <small>{tasks.length}</small>}</h2>
        <button
          className="icon blue"
          title="添加待办"
          aria-label="添加待办"
          onClick={() =>
            open({
              type: 'editor',
              draft: { kind: 'task', title: '', cat: labels.first, duration: 30 },
            })
          }
        >
          <Plus />
        </button>
      </div>
      {!tasks.length && (
        <button
          className="task-placeholder"
          onClick={() =>
            open({
              type: 'editor',
              draft: { kind: 'task', title: '', cat: labels.first, duration: 30 },
            })
          }
        >
          <Circle />
          添加待办
        </button>
      )}
      {tasks.map((r) => (
        <div
          key={r.id}
          className="task-row"
          data-cat={r.value.cat}
          style={labels.style(r.value.cat)}
          onPointerDown={(e) => {
            if (e.pointerType !== 'touch' && e.button === 0 && e.isPrimary) beginDrag(e, r)
          }}
          onTouchStart={(e) => {
            if (e.touches.length === 1) beginDrag(e, r)
          }}
        >
          <button
            className="task-check"
            aria-label={'完成' + r.value.title}
            onClick={() =>
              void commit(r.id, null, r, '已完成待办').catch((e) => notify(errorMessage(e)))
            }
          >
            <span />
            <Check />
          </button>
          <button className="task-content" onClick={() => open({ type: 'editor', entry: r })}>
            <strong>{r.value.title}</strong>
            <small>
              {labels.get(r.value.cat).title} · {compact(r.value.duration * MINUTE)}
            </small>
          </button>
          <button
            className="icon"
            aria-label={'安排' + r.value.title}
            title="安排时间"
            onClick={() => schedule(r)}
          >
            <CalendarPlus />
          </button>
          <GripVertical className="grip" />
        </div>
      ))}
    </section>
  )
}

export function TimerControls({ compact = false }: { compact?: boolean }) {
  const desk = useDesk()
  const { timer, now, start, open, commit, notify, planner, entries, labels, me, zoom } = desk
  const [busy, setBusy] = useState(false)
  const [readAt, setReadAt] = useState(now)
  const v = timer?.value
  const running = !!v?.since
  const { host, info } = desktop()
  const quick = useMemo(
    () => (host && info ? quickTimer(entries, me, labels, now, timer) : null),
    [host, info, entries, me, labels, now, timer],
  )
  // Keep second ticks local to the owner's controls. The calendar has its own
  // minute clock. Re-read the calibrated time after sleep, sync or a pause.
  useEffect(() => {
    if (!v?.since) return
    let id: number
    const update = () => {
      window.clearTimeout(id)
      if (!host && document.visibilityState === 'hidden') return
      const t = planner.now()
      setReadAt(t)
      const ms = elapsed(rangesOf(v, t))
      id = window.setTimeout(update, 1000 - (ms % 1000) + 5)
    }
    update()
    document.addEventListener('visibilitychange', update)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('visibilitychange', update)
    }
  }, [v, now, planner, host])
  const displayAt = (t: number) => stopwatchText(v ? elapsed(rangesOf(v, t)) : 0)
  const display = displayAt(readAt)
  const assigned = v && !unassignedTimer(v)
  const started = v?.ranges[0]?.[0] ?? v?.since
  async function toggle() {
    setBusy(true)
    try {
      if (!timer) await start()
      else await commit(timer.id, toggleTimer(timer.value, planner.now()), timer)
    } catch (e) {
      notify(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  async function finish() {
    if (!timer) return
    setBusy(true)
    try {
      const paused = timer.value.since ? toggleTimer(timer.value, planner.now()) : timer.value
      if (timer.value.since) await commit(timer.id, paused, timer)
      open({ type: 'finish', timer: { ...timer, value: paused } })
    } catch (e) {
      notify(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const label = !timer ? '开始计时' : running ? '暂停' : '继续'
  const state = !timer ? 'idle' : running ? 'running' : 'paused'
  const skin = desk.prefs.timerSkin
  const companion = skin && skin !== 'classic' && (
    <TimerCompanion key={skin} skin={skin} state={state} saves={desk.timerSaves} />
  )
  const snapshot = (time: string) =>
    ['timer', busy ? 'busy' : state, time, v?.title || timerTitle].join('|')
  const message = snapshot(display)
  async function quickAction(request: string) {
    if (!host || !quick) return
    setBusy(true)
    try {
      const source = quick.choices.get(request.slice('timer:pick:'.length))
      if (request.startsWith('timer:pick:') && source) {
        await pickTimerSource(desk, source)
      } else if (timer && request === 'timer:save:' + timer.id) {
        const value = timer.value
        const log = finishTimer(value, value.title, value.cat, value.planId, false, planner.now())
        await commit(timer.id, log, timer, '已保存计时')
        host.postMessage('timer:notice:已保存到日历')
      } else if (request === 'timer:new:task' || request === 'timer:new:plan') {
        const t = planner.now(),
          date = iso(t)
        open({
          type: 'editor',
          explicitKind: request === 'timer:new:plan',
          draft:
            request === 'timer:new:task'
              ? { kind: 'task', title: '', cat: labels.first, duration: 30 }
              : draft(date, nextStart(date, t)),
        })
      } else host.postMessage('timer:notice:日程已更改，请重新选择')
    } catch (e) {
      host.postMessage('timer:notice:' + errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const command = useEffectEvent((e: MessageEvent) => {
    if (!host || typeof e.data !== 'string' || !e.data.startsWith('timer:')) return
    if (e.data === 'timer:read' || e.data === 'timer:refresh') {
      host.postMessage(snapshot(displayAt(planner.now())))
      if (quick && e.data === 'timer:read') host.postMessage(quick.message)
      if (e.data === 'timer:read' && !planner.running) void planner.sync()
      return
    }
    if (busy || document.querySelector('dialog[open]')) {
      host.postMessage('timer:editing')
      return
    }
    if (e.data === 'timer:toggle:' + state) void toggle()
    else if (e.data === 'timer:today') zoom('day', iso(planner.now()))
    else if (e.data === 'timer:finish' && timer) void finish()
    else if (/^timer:(pick|save|new):/.test(e.data)) void quickAction(e.data)
    else host.postMessage(message)
  })
  useEffect(() => {
    if (!host) return
    planner.setResident(true)
    const receive = (e: MessageEvent) => command(e)
    host.addEventListener('message', receive)
    return () => {
      planner.setResident(false)
      host.removeEventListener('message', receive)
    }
  }, [host, planner])
  useEffect(() => {
    host?.postMessage(message)
  }, [message, host])
  const drawerMessage = quick?.message
  useEffect(() => {
    if (drawerMessage) host?.postMessage(drawerMessage)
  }, [drawerMessage, host])
  const counter = (
    <time
      className="counter"
      aria-label={'已计时 ' + display}
      style={{ '--digits': display.length } as React.CSSProperties}
    >
      {display}
    </time>
  )
  const linkLabel = assigned ? '关联事项，当前为' + v.title : v ? '关联事项' : '关联事项并开始计时'
  const name = assigned ? v.title : '关联事项'
  const caption = timer ? (running ? '正在计时' : '已暂停') + ' · ' + name : name
  const hint = assigned ? v.title + ' · 更换关联事项' : v ? '关联事项' : '选择事项开始计时'
  return (
    <section
      className={'timer-panel' + (timer ? ' ongoing' : '') + (running ? ' running' : '')}
      aria-label="专注计时"
      data-skin={companion ? skin : undefined}
      data-cat={v?.cat}
      style={v && labels.style(v.cat)}
    >
      <div className="timer-copy">
        <button
          type="button"
          className="timer-title"
          aria-label={
            !timer ? linkLabel : compact ? (running ? '计时中 ' : '已暂停 ') + display + '，' + linkLabel : caption
          }
          aria-haspopup="dialog"
          title={!compact && started ? clock(started) + ' 开始 · ' + hint : hint}
          disabled={busy}
          onClick={() => open({ type: 'timerLink', timerId: timer?.id })}
        >
          {compact ? (
            <>
              {companion || <Link2 className="timer-rail-link" aria-hidden="true" />}
              {timer ? (
                <>
                  <i className="recording" aria-hidden="true" />
                  {counter}
                </>
              ) : (
                <span>关联</span>
              )}
            </>
          ) : (
            <>
              <i className="recording" aria-hidden="true" />
              <span className="timer-name">{caption}</span>
              <ChevronDown aria-hidden="true" />
            </>
          )}
        </button>
        {!compact && counter}
      </div>
      <div className="timer-buttons">
        {!compact && companion}
        <button
          aria-label={label}
          title={label}
          disabled={busy}
          className="timer-play"
          onClick={() => void toggle()}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M5 4.5 15 10 5 15.5Z" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" />
            <g>
              <rect x="4" y="3" width="4.5" height="14" rx="1.5" />
              <rect x="11.5" y="3" width="4.5" height="14" rx="1.5" />
            </g>
          </svg>
        </button>
        {(!compact || timer) && (
          <button
            className="timer-stop"
            aria-label="完成并记录"
            title="完成并记录"
            aria-haspopup="dialog"
            aria-hidden={!timer}
            disabled={busy || !timer}
            onClick={() => void finish()}
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <rect x="3" y="3" width="14" height="14" rx="3" />
            </svg>
          </button>
        )}
      </div>
      {!compact && (
        <button
          className="timer-discard"
          aria-haspopup="dialog"
          aria-hidden={!timer}
          disabled={busy || !timer}
          onClick={() => timer && open({ type: 'finish', timer, confirmDiscard: true })}
        >
          放弃本次计时
        </button>
      )}
    </section>
  )
}

function Journal({ id }: { id: string }) {
  const { day, entries, commit, notify } = useDesk()
  const current = ofKind(entries, 'journal').find((row) => row.id === id)

  const [value, setValue] = useState<string | null>(null)
  const attempt = useRef(0)
  return (
    <label className="journal">
      <span>复盘笔记</span>
      <textarea
        maxLength={4000}
        aria-label="复盘笔记"
        rows={3}
        placeholder="添加备注"
        value={value ?? current?.value.note ?? ''}
        onChange={(e) => {
          const note = e.target.value,
            n = ++attempt.current
          setValue(note)
          void commit(id, { kind: 'journal', day, note }, current)
            .then(() => {
              if (n === attempt.current) setValue(null)
            })
            .catch((e) => notify(errorMessage(e)))
        }}
      />
    </label>
  )
}
export function Review() {
  const { open, me, day, today } = useDesk()
  const r = useReport()
  const journalId = 'journal-' + me + '-' + day
  const past = day <= today
  return (
    <section className="review">
      <div className="row panel-title">
        <h2>{day === today ? '今日复盘' : dateText(day) + '复盘'}</h2>
        {r.hidden.length > 0 && (
          <button
            className="icon"
            aria-label="未显示在日历的记录"
            title="未显示在日历的记录"
            onClick={() => open({ type: 'hiddenRecords' })}
          >
            <LockKeyhole />
          </button>
        )}
      </div>
      <div className="record-total">
        <span>已记录</span>
        <strong>{compact(r.actual)}</strong>
      </div>
      {r.actual > 0 && (
        <div className="categories">
          <CategoryTable r={r} />
          {r.shared > 0 && (
            <small className="review-info">
              <UsersRound />
              共同事项已记录 {duration(r.shared)}
            </small>
          )}
          {r.overlap > 0 && (
            <small className="review-info">重叠的 {duration(r.overlap)} 只计一次</small>
          )}
        </div>
      )}
      {past && <Journal key={journalId} id={journalId} />}
    </section>
  )
}

type CategoryStats = Pick<ReturnType<typeof useReport>, 'stats'>

export function CategoryBar({ stats }: CategoryStats) {
  const { labels } = useDesk()
  return (
    <span className="bar" aria-hidden="true">
      {stats.filter((s) => s.actual > 0).map((s) => (
        <span
          key={s.cat}
          data-cat={s.cat}
          style={{ ...labels.style(s.cat), flexGrow: s.actual }}
          title={labels.get(s.cat).title + ' ' + duration(s.actual)}
        />
      ))}
    </span>
  )
}

export function CategoryTable({ r }: { r: CategoryStats }) {
  const { labels } = useDesk()
  const recorded = r.stats.filter((s) => s.actual > 0)
  return (
    <>
      <CategoryBar stats={recorded} />
      {recorded.map((s) => (
        <div className="cat-row" key={s.cat} data-cat={s.cat} style={labels.style(s.cat)}>
          <span>
            <i />
            <b title={labels.get(s.cat).title}>{labels.get(s.cat).title}</b>
          </span>
          <span>{compact(s.actual)}</span>
        </div>
      ))}
    </>
  )
}
