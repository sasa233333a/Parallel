import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  CalendarDays,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  ClipboardList,
  Plus,
  SlidersHorizontal,
  X,
} from 'lucide-react'
import {
  slotDraft,
  extractCode,
  elapsed,
  MINUTE,
  rangesOf,
  nextStart,
  iso,
  key,
  ofKind,
  startTimer,
  weekday,
  week,
} from './model.ts'
import type { Entry, TimerSource, Value } from './model.ts'
import { Planner, edit, errorMessage, presenceLifetime, viewRows } from './sync.ts'
import { Context, useDesk, useCalendar } from './workspace.ts'
import type { Panel, Workspace } from './workspace.ts'
import { Month, Review, Status, Tasks, TimerControls, WeekStrip } from './Panels.tsx'
import { TimerLink } from './TimerLink.tsx'
import { Timeline } from './Timeline.tsx'
import { Editor, Finish, HiddenRecords, Overlap, Sheet, Together } from './Editors.tsx'
import { Account, Conflicts, ImportPanel } from './Account.tsx'
import { useDesktopUpdates } from './desktop.ts'
import { pageVersion } from './releasePage.ts'
import { ReleaseNotes } from './ReleaseNotes.tsx'
import { labelView, makeLabels } from './labels.ts'
import { LabelSheet, LabelSidebar } from './Labels.tsx'
import { PeriodControl, CalendarViews, PeriodStrip, PeriodReport } from './CalendarViews.tsx'
import { periodsList, titleFor, shortWeek, pageNames } from './calendar.ts'
import { layoutFor, nextPage, yearContext } from './navigation.ts'
import type { Focus } from './navigation.ts'
import type { Period } from './calendar.ts'
import { CalendarSettings } from './CalendarSettings.tsx'
import { bindAppearance } from './theme.ts'
import { useViewPrefs } from './viewPrefs.ts'
import { brandIcon, iosPilot } from './edition.ts'
import './App.css'
import './Calendar.css'
import './Glass.css'

const planner = new Planner()
const boot = planner.init()
// A breakpoint is an external browser value. Read the current layout during render,
// including when the page is resumed or rotated in the middle of a transition.
const watchLayout = (refresh: () => void) => {
  window.addEventListener('resize', refresh)
  return () => window.removeEventListener('resize', refresh)
}
const layout = () => {
  const mode = layoutFor(window.innerWidth, window.innerHeight)
  return iosPilot && mode === 'medium' ? 'pad' : mode
}
const sections = [
  { id: 'day', label: '日程', icon: CalendarDays },
  { id: 'tasks', label: '待办', icon: ClipboardList },
  { id: 'report', label: '复盘', icon: ChartNoAxesColumn },
]
function Modal({ panel }: { panel: Panel }) {
  const { close, today, pickDay } = useDesk()
  switch (panel.type) {
    case 'editor':
      return <Editor panel={panel} />
    case 'account':
      return <Account incoming={panel.code} connect={panel.connect} />
    case 'labels':
      return <LabelSheet close={close} />
    case 'settings':
      return <CalendarSettings />
    case 'conflicts':
      return <Conflicts />
    case 'import':
      return <ImportPanel />
    case 'finish':
      return <Finish original={panel.timer} confirmDiscard={panel.confirmDiscard} />
    case 'timerLink':
      return <TimerLink timerId={panel.timerId} />
    case 'together':
      return <Together />
    case 'hiddenRecords':
      return <HiddenRecords />
    case 'overlap':
      return <Overlap panel={panel} />
    case 'review':
      return (
        <Sheet close={close} title="待办">
          <Tasks />
        </Sheet>
      )
    case 'date':
      return (
        <Sheet title="选择日期" close={close}>
          <Month popup />
          <button
            className="secondary full"
            onClick={() => {
              pickDay(today, Date.now())
              close()
            }}
          >
            今天
          </button>
        </Sheet>
      )
  }
}
function App() {
  const view = useSyncExternalStore(planner.subscribe, planner.snapshot)
  const { owner: me, session } = view
  const [now, setNow] = useState(Date.now)
  const today = iso(now)
  const [day, setDay] = useState(today)
  const preferred = useRef<number | null>(null)
  const mode = useSyncExternalStore(watchLayout, layout)
  const [compactTab, setTab] = useState('day')
  const { prefs, settings } = useViewPrefs()
  useLayoutEffect(() => bindAppearance(prefs.theme, prefs.sunPlace), [prefs.theme, prefs.sunPlace])
  const [overlay, setPanel] = useState<{ owner: string; data: Panel } | null>(null)
  const panel =
    overlay && (overlay.owner === me || overlay.data.type === 'account') ? overlay.data : null
  const [panelKey, setPanelKey] = useState(0)
  const [locate, seek] = useState<Focus>({ serial: 0 })
  const [toast, show] = useState<{ msg: string; undo?: () => Promise<void>; release?: string } | null>(null)
  const lastToday = useRef(today)
  const other = session?.partner?.id
  const compact = mode === 'phone' || mode === 'pad'
  const tab = compact ? compactTab : 'day'
  const full = mode === 'full'
  const entries = useMemo(() => viewRows(view.data, me), [view.data, me])
  const labels = useMemo(() => makeLabels(entries, me), [entries, me])
  const [filterId, filterBy] = useState('')
  const filters = useMemo(
    () => labelView(entries, labels, me, prefs.single, filterId),
    [entries, labels, me, prefs.single, filterId],
  )
  const calendar = useCalendar(entries, filters.rows, me, day, now, prefs)
  const firstLabel =
    filters.active?.owner === me && !filters.active.archived ? filters.active.cat : labels.first
  const timer = ofKind(entries, 'timer').find((t) => t.owner === me)
  const [timerSaves, setTimerSaves] = useState(0)
  const conflicts = Object.keys(view.data.conflicts).length
  const blocking = view.status === 'storage' || view.status === 'error' || view.status === 'expired'
  const notify = useCallback((msg: string, undo?: () => Promise<void>) => show({ msg, undo }), [])
  const [release, showNotes] = useState('')
  const updates = useDesktopUpdates(showNotes, planner)
  const announced = useRef('')
  useEffect(() => {
    const version = updates?.ready || updates?.upgraded
    if (!version || version === announced.current) return
    if (!updates?.ready && version !== pageVersion(document)) return
    if (release === version || panel?.type === 'account') {
      announced.current = version
      return
    }
    if (release || panel || (toast && !(toast.release && updates?.ready)) || view.notice) return
    const announce = () => {
      if (document.visibilityState === 'hidden' || announced.current === version) return
      announced.current = version
      show({
        msg: updates?.ready ? 'Parallel ' + version + ' 已下载' : '已更新到 Parallel ' + version,
        release: version,
      })
    }
    const frame = requestAnimationFrame(announce)
    document.addEventListener('visibilitychange', announce)
    return () => {
      cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', announce)
    }
  }, [updates, panel, toast, release, view.notice])
  const open = useCallback((p: Panel) => {
    setPanel({ owner: planner.view.owner, data: p })
    setPanelKey((n) => n + 1)
    show(null)
  }, [])
  const close = useCallback(() => setPanel(null), [])
  const pickDay = useCallback((d: string, at?: number, step?: number) => {
    preferred.current = null
    setDay(d)
    seek((s) => ({ serial: s.serial + 1, at, step }))
  }, [])
  const goto = useCallback(
    (d: string, at?: number) => {
      pickDay(d, at)
      setTab('day')
    },
    [pickDay],
  )
  const zoom = useCallback(
    (period: Period, d: string) => {
      settings({ period })
      goto(d)
    },
    [settings, goto],
  )
  const turn = useCallback(
    (n: number, minute?: number) => {
      const anchor = preferred.current ?? Number(day.slice(8))
      const period = prefs.period
      const target = nextPage(day, period, n, anchor, minute)
      pickDay(target.date, target.at, n)
      if (period === 'year' || period === 'month') preferred.current = anchor
    },
    [day, prefs.period, pickDay],
  )
  const commit = useCallback(
    async (id: string, value: Value | null, from?: Entry, feedback?: string, reply = false) => {
      if (planner.view.owner !== me) throw Error('signedOut')
      if (from && from.owner !== me && !reply) throw Error('read-only')
      const current = viewRows(planner.view.data, me).find((e) => e.id === id)
      if (from && current && from.value.kind === 'timer' && current.value.kind !== 'timer')
        throw Error('stale')
      if (from && !current && from.value.kind !== 'journal') throw Error('stale')
      const same = from && current && JSON.stringify(from.value) === JSON.stringify(current.value)
      if (from?.value.kind === 'task' && value?.kind === 'plan' && !same) throw Error('stale')
      await planner.save(id, value, same ? current.rev : from?.rev, reply, value?.kind === 'timer')
      // Only an explicit local save (including the tray). Sync, undo and discard
      // can also remove a timer, but must never replay a celebration.
      if (from?.value.kind === 'timer' && value?.kind === 'log' && planner.view.owner === me)
        setTimerSaves((n) => n + 1)
      if (feedback)
        notify(planner.view.status === 'offline' ? '已存本机，联网后同步' : feedback, async () => {
          if (planner.view.owner !== me) throw Error('signedOut')
          await planner.adjust((state) => {
            const rows = viewRows(state, me),
              latest = rows.find((e) => e.id === id)
            if (JSON.stringify(latest?.value || null) !== JSON.stringify(value))
              throw Error('stale')
            if (from?.value.kind === 'timer' && value?.kind === 'log') {
              if (ofKind(rows, 'timer').some((i) => i.owner === me)) throw Error('timer')
              edit(state, me, id, null)
              edit(state, me, key('run'), from.value)
            } else edit(state, me, id, from?.value || null, reply)
          })
        })
    },
    [me, notify],
  )
  const start = useCallback(
    async (plan?: TimerSource) => {
      if (planner.view.owner !== me) throw Error('signedOut')
      if (ofKind(viewRows(planner.view.data, me), 'timer').some((t) => t.owner === me))
        throw Error('timer')
      await planner.save(
        key('run'),
        { ...startTimer(plan, planner.now()), cat: plan?.value.cat ?? firstLabel },
        undefined,
        false,
        true,
      )
      setNow(planner.now())
    },
    [me, firstLabel],
  )
  useEffect(() => {
    let active = true
    const link = () => {
      if (!location.hash.includes('invite=')) return
      const code = extractCode(location.hash)
      if (code) open({ type: 'account', code })
      window.history.replaceState(null, '', location.pathname + location.search)
    }
    void boot.then(() => {
      if (active) link()
    })
    const sync = () => {
      setNow(planner.now())
      if (document.visibilityState === 'visible' || planner.resident) void planner.sync()
    }
    const timeout = window.setInterval(() => {
      if (viewNeedsRetry()) sync()
    }, 9000)
    function viewNeedsRetry() {
      return (
        planner.view.session &&
        (document.visibilityState === 'visible' || planner.resident) &&
        !planner.running &&
        (planner.view.status === 'offline' || Date.now() - planner.view.lastSync > 22000)
      )
    }
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    window.addEventListener('hashchange', link)
    document.addEventListener('visibilitychange', sync)
    return () => {
      active = false
      clearInterval(timeout)
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
      window.removeEventListener('hashchange', link)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [open])
  useEffect(() => {
    let id: number
    const tick = () => {
      const t = planner.now(),
        d = iso(t)
      if (d !== lastToday.current) {
        if (day === lastToday.current) goto(d, t)
        lastToday.current = d
      }
      setNow(t)
      // A timer minute can turn over at any second, including on a partner's
      // device with no local timer. Advancing the display never writes a row.
      let delay = MINUTE - (t % MINUTE)
      const expiry = (view.serverTime ?? view.lastSync) + presenceLifetime
      if (view.session?.partner && view.lastSync && expiry > t) delay = Math.min(delay, expiry - t)
      for (const { value } of ofKind(entries, 'timer'))
        if (value.since) delay = Math.min(delay, MINUTE - (elapsed(rangesOf(value, t)) % MINUTE))
      id = window.setTimeout(tick, delay + 25)
    }
    tick()
    return () => clearTimeout(id)
  }, [day, goto, entries, view.lastSync, view.serverTime, view.session?.partner])
  useEffect(() => {
    if (!toast || updates?.restarting) return
    const id = setTimeout(() => show(null), toast.release ? 9000 : toast.undo ? 5800 : 2500)
    return () => clearTimeout(id)
  }, [toast, updates?.restarting])
  useEffect(() => {
    if (view.notice && !panel && !toast?.undo) {
      const t = requestAnimationFrame(() => {
        notify(view.notice)
        planner.publish({ notice: '' })
      })
      return () => cancelAnimationFrame(t)
    }
  }, [view.notice, notify, panel, toast])
  const add = useCallback(() => {
    const t = planner.now()
    open({ type: 'editor', draft: slotDraft(day, nextStart(day, t), t) })
  }, [day, open])
  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (
        panel || release ||
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        (event.target as HTMLElement).closest('input,textarea,select')
      )
        return
      if (tab !== 'tasks' && event.key === 'ArrowLeft') turn(-1)
      if (tab !== 'tasks' && event.key === 'ArrowRight') turn(1)
      if (/^[1-4]$/.test(event.key)) zoom(periodsList[Number(event.key) - 1], day)
      if (event.key.toLowerCase() === 't') pickDay(today, Date.now())
      if (event.key.toLowerCase() === 'n') add()
    }
    window.addEventListener('keydown', keyboard)
    return () => window.removeEventListener('keydown', keyboard)
  }, [panel, release, day, today, pickDay, add, turn, tab, zoom])
  const desk: Workspace = {
    planner,
    view,
    entries,
    labels,
    filters,
    filterBy,
    me,
    other,
    day,
    today,
    now,
    timer,
    timerSaves,
    updates,
    showNotes,
    prefs,
    goto,
    zoom,
    pickDay,
    settings,
    revealTaskTargets() {
      // A compact task list or a modal sheet covers the calendar. A cancelled
      // gesture returns to the exact source, including the previous period.
      const switchDay = !document.querySelector('[data-task-day]')
      if (panel?.type === 'review') close()
      if (compact) setTab('day')
      if (switchDay && prefs.period !== 'day') settings({ period: 'day' })
      return () => {
        if (switchDay) settings({ period: prefs.period })
        if (compact) setTab(tab)
        if (panel?.type === 'review') open(panel)
      }
    },
    open,
    close,
    notify,
    commit,
    start,
  }
  if (view.status === 'loading')
    return (
      <div className="loading">
        <img src={brandIcon} alt="Parallel" />
      </div>
    )
  const showDay = !compact || tab === 'day'
  const period = prefs.period
  const phone = mode === 'phone'
  const yearNote = yearContext(day, period, today)
  const selector = (
    <PeriodControl
      choose={(p) => {
        if (period === p) return
        if (tab === 'report') settings({ period: p })
        else zoom(p, day)
      }}
      turn={turn}
    />
  )
  const nav = (
    <nav className="tabs" aria-label="主导航">
      {sections.map(({ id, label, icon: Icon }) => (
        <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
          <Icon />
          {label}
        </button>
      ))}
    </nav>
  )
  const compactDate = compact && tab === 'tasks'
  const warning = conflicts
    ? '有 ' + conflicts + ' 处修改需要确认'
    : view.status === 'expired'
      ? '登录过期，修改保留在本机'
      : view.status === 'storage'
        ? '本机无法保存，请检查可用空间'
        : view.status === 'error'
          ? '同步遇到问题，点此查看'
          : ''
  return (
    <Context.Provider value={desk}>
      <div className={'app ' + mode}>
        {full && (
          <aside className="sidebar">
            <div className="sidebar-body">
              <div className="brand">
                <img src={brandIcon} alt="" />
                Parallel
              </div>
              {period === 'month' || period === 'year' ? (
                <LabelSidebar />
              ) : (
                <Month key={day + locate.serial} />
              )}
              <Tasks />
              <Status />
            </div>
          </aside>
        )}
        {mode === 'pad' && (
          <div className="pad-rail">
            {iosPilot && (
              <div className="ios-calendar">
                <div className="brand">
                  <img src={brandIcon} alt="" />
                  Parallel
                </div>
                <Month key={day + locate.serial} />
              </div>
            )}
            <Status slim />
            {nav}
            <TimerControls compact />
          </div>
        )}
        <main className="stage">
          <header className={'toolbar' + (!compactDate ? ' calendar-toolbar' : '')}>
            {phone && compactDate && <Status slim />}
            {compactDate ? (
              <h1>待办</h1>
            ) : (
              <>
                <button
                  className="date-button"
                  title="选择日期"
                  onClick={() => open({ type: 'date' })}
                >
                  <span aria-live="polite">
                    {yearNote && <span className="context-year">{yearNote}</span>}
                    {period === 'week' ? (
                      <>
                        <span className="week-range">{titleFor(day, period)}</span>
                        <span className="week-narrow">{shortWeek(day)}</span>
                      </>
                    ) : (
                      titleFor(day, period)
                    )}
                  </span>
                  {period === 'day' && <small>周{week[weekday(day)]}</small>}
                  <ChevronDown />
                </button>
                {!phone && selector}
                {phone && (!showDay || period !== 'day') && <Status slim />}
                <div className="date-controls">
                  {!phone && (
                    <button
                      className="icon"
                      aria-label={pageNames[period][0]}
                      onClick={() => turn(-1)}
                    >
                      <ChevronLeft />
                    </button>
                  )}
                  <button
                    className="today"
                    onClick={() => {
                      if (tab === 'report') pickDay(today)
                      else goto(today, Date.now())
                    }}
                  >
                    今天
                  </button>
                  {!phone && (
                    <button
                      className="icon"
                      aria-label={pageNames[period][1]}
                      onClick={() => turn(1)}
                    >
                      <ChevronRight />
                    </button>
                  )}
                </div>
              </>
            )}
            <div className="tools">
              {mode === 'medium' && period !== 'day' && <Status slim />}
              {mode === 'medium' && (
                <button
                  className="icon"
                  title="待办"
                  aria-label="待办"
                  onClick={() => open({ type: 'review' })}
                >
                  <ClipboardList />
                </button>
              )}
              {!compactDate && (
                <button
                  className="icon"
                  aria-label="日历显示"
                  title="日历显示"
                  onClick={() => open({ type: 'settings' })}
                >
                  <SlidersHorizontal />
                </button>
              )}
              {showDay && (
                <button
                  className="icon create"
                  aria-label="新建日程"
                  title="新建日程"
                  onClick={add}
                >
                  <Plus />
                </button>
              )}
            </div>
          </header>
          {phone && !compactDate && selector}
          {compact && !compactDate && period === 'day' && <WeekStrip />}
          {showDay && filters.active && (
            <div className="active-filter">
              <button
                type="button"
                aria-label={'清除标签筛选，' + filters.active.title}
                onClick={() => filterBy('')}
                data-cat={filters.active.cat}
                style={labels.style(filters.active.cat, filters.active.owner)}
              >
                <i className="tag-dot" />
                <b>{filters.active.title}</b>
                <X />
              </button>
              <small>复盘含全部标签</small>
            </div>
          )}
          {(blocking || conflicts > 0) && (
            <button
              className="warning"
              onClick={() => open({ type: conflicts ? 'conflicts' : 'account' })}
            >
              <CircleAlert />
              {warning}
              <ChevronRight />
            </button>
          )}
          {showDay && compact && calendar && (
            <PeriodStrip data={calendar} expand={() => setTab('report')} />
          )}
          {showDay ? (
            calendar ? (
              <CalendarViews
                data={calendar}
                compact={compact}
                phone={phone}
                turn={turn}
                locate={locate}
              />
            ) : (
              <Timeline key={day} locate={locate} turn={turn} />
            )
          ) : (
            <div key={period} className="page-content">
              {tab === 'tasks' ? (
                <Tasks />
              ) : calendar ? (
                <PeriodReport data={calendar} />
              ) : (
                <Review />
              )}
            </div>
          )}
        </main>
        {phone ? (
          <div className="bottom">
            {nav}
            <TimerControls compact />
          </div>
        ) : (
          !compact && (
            <aside className="right">
              <TimerControls />
              <div className="review-scroll" key={period + day}>
                {calendar ? <PeriodReport data={calendar} locate={locate} /> : <Review />}
              </div>
            </aside>
          )
        )}
        {panel && <Modal key={panelKey} panel={panel} />}
        {release && (
          <ReleaseNotes
            key={release}
            version={release}
            pending={updates?.ready === release}
            updates={updates}
            close={() => showNotes('')}
          />
        )}
        {toast && !panel && !release && (
          <div className={'toast' + (toast.release ? ' update-toast' : '')} role="status">
            <span>{(toast.release && updates?.restartError) || toast.msg}</span>
            {toast.release && (
              <button onClick={() => {
                showNotes(toast.release!)
                show(null)
              }}>
                更新日志
              </button>
            )}
            {toast.release && updates?.ready === toast.release && updates.restart && (
              <button className="restart-update" disabled={updates.restarting} onClick={updates.restart}>
                {updates.restarting ? '正在重启…' : '重启并更新'}
              </button>
            )}
            {toast.undo && (
              <button
                onClick={() => {
                  show(null)
                  void toast
                    .undo?.()
                    .then(() => notify('已撤销'))
                    .catch((e) => notify(errorMessage(e)))
                }}
              >
                撤销
              </button>
            )}
            <button className="icon" aria-label="关闭提示" onClick={() => show(null)}>
              <X />
            </button>
          </div>
        )}
      </div>
    </Context.Provider>
  )
}
export default App
