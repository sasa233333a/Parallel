import { desktop } from './desktop.ts'
import { dragSpan, retime } from './calendar.ts'
import { laneStyle, plannedTime } from './CalendarActions.tsx'
import { PlanTail, ResizeHandles } from './BlockEdges.tsx'
import { blockDrag, useBlockDragEvents, type BlockDrag } from './useBlockDrag.ts'
import { bottomInset, holdDelay } from './navigation.ts'
import type { Focus } from './navigation.ts'
import { usePageSwipe } from './usePageSwipe.ts'
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Check, ChevronRight, Clock3, Pause, UserRoundPlus, UsersRound } from 'lucide-react'
import {
  activityDuration,
  blocksFor,
  blockDuration,
  blockIds,
  displayBlocks,
  compactLanes,
  laneWidthBucket,
  clock,
  slotDraft,
  spanText,
  compact,
  dayMinutes,
  elapsed,
  HOUR,
  timerBox,
  ofKind,
  pad,
  rangesOf,
  timeAt,
} from './model.ts'
import type { Block, Bundle, Timer } from './model.ts'
import { useDesk } from './workspace.ts'
import { Face } from './Avatar.tsx'
import { iosPilot } from './edition.ts'
import { errorMessage, partnerPresence, presenceText } from './sync.ts'

const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(lo, x), hi)
type Preview = {
  start: number
  end: number
  seam?: number
  mode: BlockDrag['mode']
  label?: string
  id?: string
}
type Gesture = BlockDrag & {
  x: number
  y: number
  origin: number
  scroll: number
  ready: boolean
  moved: boolean
  preview?: Preview
}

function TrackActivity({ timer }: { timer: Timer }) {
  const { planner, now } = useDesk()
  const [readAt, setReadAt] = useState(now)
  // Only this label ticks. Re-read the calibrated clock on sync and after sleep.
  useEffect(() => {
    if (!timer.since) return
    let id: number
    const tick = () => {
      window.clearTimeout(id)
      if (document.visibilityState === 'hidden') return
      const t = planner.now()
      setReadAt(t)
      const ms = elapsed(rangesOf(timer, t))
      id = window.setTimeout(tick, 1000 - (ms % 1000) + 5)
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [timer, planner, now])
  const activity = timer.since ? '计时中' : '已暂停'
  const Icon = timer.since ? Clock3 : Pause
  const ms = elapsed(rangesOf(timer, readAt))
  const duration = activityDuration(ms)
  return (
    <small
      className="activity"
      role="timer"
      aria-label={activity + ' ' + duration}
      title={activity + ' · ' + duration}
    >
      <span>{activity} · </span>
      <Icon aria-hidden="true" />
      <span className={ms >= 1000 * HOUR ? 'long-duration' : undefined}>{duration}</span>
    </small>
  )
}

function TrackHeader({ partner = false }: { partner?: boolean }) {
  const { view, planner, open, notify, entries, me, other, now, day, today, prefs } = useDesk()
  const setup = desktop().info?.localOnly && desktop().info?.serverSettings
  const profile = partner ? view.session?.partner : view.session?.account
  const name = profile?.displayName || '我'
  const focus = ofKind(entries, 'timer').find((e) => e.owner === (partner ? other : me))
  const presence = partnerPresence(view, now)
  const availability = presenceText[presence]
  const waiting = ofKind(entries, 'plan').filter(
    (i) => i.value.guest === me && i.value.answer === 'pending' && !i.value.skipped,
  )
  const [tap, setTap] = useState(false)
  const poke = async () => {
    if (tap) return
    setTap(true)
    try {
      await planner.room('poke')
      notify('拍了拍' + name)
    } catch (e) {
      notify(errorMessage(e))
    } finally {
      window.setTimeout(() => setTap(false), 800)
    }
  }
  const timer = day === today && (!partner || presence !== 'unknown') ? focus : null
  // A running timer survives closing every device. The calendar shows its
  // activity without treating it as proof that a device is connected.
  const timedAway = !!(partner && timer?.value.since && presence === 'offline')
  const status = partner
    ? availability
    : view.status === 'offline'
      ? '离线 · 已存本机'
      : view.session
        ? '我的日程'
        : '本机日程'
  const badge = (
    <span className={'avatar' + (partner ? ' partner' : '') + (tap ? ' tapped' : '')}>
      <Face person={profile} />
      {partner && !timedAway && presence !== 'unknown' && <i className={presence} aria-hidden="true" />}
      {!partner && view.status === 'offline' && <em aria-label="离线" />}
    </span>
  )
  return (
    <div className={'person ' + (partner ? 'partner-head' : 'my-head')}>
      {partner ? (
        <button
          className="avatar-button"
          type="button"
          onClick={poke}
          title={name + ' · ' + (timedAway ? '计时中，设备未连接' : availability) + '，点击拍一拍'}
          aria-label={'拍一拍' + name}
        >
          {badge}
        </button>
      ) : (
        <button
          className="avatar-button"
          type="button"
          onClick={() => open({ type: 'account' })}
          title={iosPilot ? '本机日程' : '账户与配对'}
          aria-label={iosPilot ? '本机日程' : '账户与配对'}
        >
          {badge}
        </button>
      )}
      <div className="name-stack">
        <div className="person-name">
          <strong>{name}</strong>
          {partner && timer && !timedAway && <span className="presence">{availability}</span>}
        </div>
        {timer && (partner || view.status !== 'offline') ? (
          <TrackActivity timer={timer.value} />
        ) : (
          <small className={partner ? 'presence' : undefined}>{status}</small>
        )}
      </div>
      {!iosPilot && !partner && !other && (
        <button className="text-button invite" onClick={() => open({ type: 'account', connect: setup })}>
          <UserRoundPlus />
          {setup ? '双人同步' : '邀请搭档'}
        </button>
      )}
      {!partner && other && prefs.single && (
        <button className="text-button" onClick={() => open({ type: 'settings' })}>
          <UsersRound />
          双人视图
        </button>
      )}
      {partner && (
        <button
          className="text-button together"
          aria-label={waiting.length ? '待确认的共同日程' : '共同日程'}
          title="共同日程"
          onClick={() => open({ type: 'together' })}
        >
          <UsersRound />
          <span>{waiting.length ? '待确认' : '共同日程'}</span>
          {waiting.length > 0 && <b>{waiting.length}</b>}
        </button>
      )}
    </div>
  )
}

// A plan can appear on more than one recorded slice. Draw one shared marker.
function sharedPlans(column: Block[]) {
  const plans = new Map<string, Block>()
  for (const block of column) {
    const p = block.timerPlan ?? block.comparisonPlan ?? block
    if (p.entry.value.kind === 'plan' && p.entry.value.answer === 'accepted')
      plans.set(p.entry.id, p)
  }
  return plans
}

function GroupCard({ group, who, unit }: { group: Bundle; who: string; unit: number }) {
  const { day, open, labels } = useDesk()
  const { members, start, end } = group
  const names = Array.from(new Set(members.map((b) => b.entry.value.title)))
  const top = Math.min(dayMinutes(start, day) * unit + 1, 1440 * unit - 23)
  const height = Math.max(22, (dayMinutes(end, day) - dayMinutes(start, day)) * unit - 3)
  const pair =
    members.length === 2 &&
    members.some(
      (item) =>
        item.entry.value.kind === 'log' &&
        members.some(
          (other) =>
            other.entry.id === (item.entry.value.kind === 'log' ? item.entry.value.planId : ''),
        ),
    )
  const summary = pair ? '计划与实际' : members.length + ' 项日程'
  return (
    <button
      type="button"
      className={'bundle' + (height < 42 ? ' short' : '')}
      style={{ top, height }}
      aria-label={summary + '，' + spanText([start, end])}
      onClick={() => open({ type: 'overlap', who, ids: blockIds(members) })}
    >
      <span>
        <strong>{height < 42 ? summary : names[0]}</strong>
        {height >= 42 && <b>{members.length}</b>}
        <ChevronRight />
      </span>
      {height >= 42 && <small>{pair ? '计划与实际' : names.slice(1).join('、') || summary}</small>}
      {height >= 69 && <small>{spanText([start, end])}</small>}
      <div className="interval-strips" aria-hidden="true">
        {members.map((b) => (
          <i
            key={b.entry.id + b.index}
            data-cat={b.entry.value.cat}
            style={{
              ...labels.style(b.entry.value.cat, b.entry.owner),
              top: (100 * (b.start - start)) / (end - start) + '%',
              height: (100 * (b.end - b.start)) / (end - start) + '%',
              left: Math.min(2, b.lane) * 3,
            }}
          />
        ))}
      </div>
    </button>
  )
}
function Card({
  block,
  column,
  unit,
  nowY,
  onOpen,
  active,
  primary,
}: {
  block: Block
  column: Block[]
  unit: number
  nowY: number | null
  onOpen: () => void
  active: boolean
  primary: boolean
}) {
  const { me, day, now, entries, labels } = useDesk()
  const { entry, start, end, count } = block,
    v = entry.value
  const isPlan = v.kind === 'plan',
    isTimer = v.kind === 'timer'
  const title = v.title
  const a = dayMinutes(start, day),
    b = dayMinutes(end, day)
  const top = Math.min(a * unit + 1, 1440 * unit - 23)
  const timed = timerBox(block, column, day, now, unit)
  const height = timed?.style.height ?? Math.max(22, (b - a) * unit - 3)
  const cardTop = timed?.style.top ?? top
  const short = height < 44
  const merged = (block.parts?.length ?? 0) > 1
  const both = isPlan && !!v.guest
  const duration = compact(isTimer ? elapsed(rangesOf(v, now)) : blockDuration(block))
  const measured =
    isPlan && primary
      ? ofKind(entries, 'log')
          .filter((r) => r.value.planId === entry.id && r.owner === me)
          .reduce((sum, r) => sum + elapsed(r.value.ranges), 0)
      : 0
  const style = { top, height, ...laneStyle(block) }
  const range = spanText([start, end])
  const fullTime = range + (merged ? ' · ' + block.parts!.length + ' 段' : '')
  const plan = block.comparisonPlan
  const original = plan && spanText([plan.start, plan.end])
  const label = isPlan
    ? v.skipped
      ? '已跳过'
      : both
        ? v.answer === 'pending'
          ? '待确认'
          : v.answer === 'declined'
            ? '已婉拒'
            : '已约好'
        : '计划'
    : isTimer
      ? v.since
        ? '计时中'
        : '已暂停'
      : '实际记录'
  const attached = block.timerPlan && block.timerPlan.end > end
  const button = (
    <button
      type="button"
      data-at-now={(nowY !== null && nowY >= cardTop && nowY <= cardTop + height) || undefined}
      data-block={entry.id}
      data-part={block.index}
      data-cat={v.cat}
      className={[
        'time-block',
        v.kind,
        short ? 'short' : height < 56 ? 'fitted' : '',
        timed?.running ? 'live-timer' : '',
        attached ? 'with-tail' : '',
        timed && height < 22 ? 'timer-slim' : '',
        count > 1 ? 'stacked' : '',
        active ? 'source' : '',
        isPlan && v.skipped ? 'skipped' : '',
      ].join(' ')}
      style={{ ...style, ...timed?.style, ...labels.style(v.cat, entry.owner) }}
      title={title + ' · ' + labels.get(v.cat, entry.owner).title + ' · ' + label + ' ' + fullTime + plannedTime(block)}
      aria-label={title + '，' + label + '，' + fullTime + plannedTime(block)}
      onClick={onOpen}
    >
      <span className="card-heading">
        {both ? (
          <UsersRound />
        ) : isTimer ? (
          timed?.running ? (
            <i className="recording" />
          ) : (
            <Pause />
          )
        ) : isPlan ? (
          <i className="hollow" />
        ) : (
          <Check />
        )}
        <strong>{title}</strong>
        <small>
          {short && merged && block.parts!.length + ' 段 · '}
          {both ? label : measured ? '已记 ' + compact(measured) : duration}
        </small>
      </span>
      {!short && (
        <span className="card-detail">
          {fullTime}
          {both && <span className="small-rsvp"> · {label}</span>}
        </span>
      )}
      {original && original !== range && height >= 80 && (
        <span className="card-detail comparison">原计划 {original}</span>
      )}
      {primary && entry.owner === me && <ResizeHandles block={block} />}
    </button>
  )
  return attached ? (
    <>
      {button}
      <PlanTail head={block} day={day} unit={unit} slim={height < 22} />
    </>
  ) : button
}

export function Timeline({
  locate,
  turn,
}: {
  locate: Focus
  turn: (n: number, minute?: number) => void
}) {
  const { day, now, today, me, other, filters, prefs, commit, open, notify, timer, planner } = useDesk()
  const paired = !!other && !prefs.single
  const paper = useRef<HTMLDivElement>(null),
    mine = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const unit = prefs.height / 60
  const [trackWidth, setTrackWidth] = useState(laneWidthBucket(600))
  const [preview, setPreview] = useState<Preview | null>(null)
  const dragging = useRef<Gesture | null>(null),
    suppress = useRef(0)
  const didPosition = useRef(false)
  function visibleHeight(sc: HTMLElement) {
    return sc.clientHeight - (paper.current?.offsetTop ?? 0) - bottomInset(sc)
  }
  const swipe = usePageSwipe((step) => {
    const sc = scroll.current
    if (!sc || dragging.current?.ready) return
    const visible = visibleHeight(sc)
    turn(step, (sc.scrollTop + Math.max(28, visible * 0.3)) / unit)
  })
  const compactNow = now
  const own = useMemo(
    () =>
      displayBlocks(
        blocksFor(filters.rows, me, day, compactNow, prefs.plans, prefs.height),
        prefs.height,
      ),
    [filters.rows, me, day, compactNow, prefs.plans, prefs.height],
  )
  const theirs = useMemo(
    () =>
      paired
        ? displayBlocks(
            blocksFor(filters.rows, other!, day, compactNow, prefs.plans, prefs.height),
            prefs.height,
          )
        : [],
    [filters.rows, other, day, compactNow, paired, prefs.plans, prefs.height],
  )
  const at = dayMinutes(now, day)
  const positionView = useEffectEvent(() => {
    const sc = scroll.current
    if (!sc) return
    const first = Math.min(own[0]?.start ?? Infinity, theirs[0]?.start ?? Infinity)
    const target =
      locate.at !== undefined
        ? dayMinutes(locate.at, day)
        : day === today
          ? at
          : Number.isFinite(first)
            ? dayMinutes(first, day)
            : prefs.wake * 60
    const space = visibleHeight(sc)
    const top = Math.max(0, target * unit - Math.max(28, space * 0.3))
    sc.scrollTo({
      top,
      behavior:
        didPosition.current &&
        locate.at !== undefined &&
        !locate.step &&
        !window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'smooth'
          : 'instant',
    })
    didPosition.current = true
  })
  useLayoutEffect(() => {
    positionView()
  }, [day, locate.serial, prefs.height, paired])

  const resize = useEffectEvent((oldSpace: number, space: number, top: number) => {
    const sc = scroll.current
    if (!sc || dragging.current || space >= oldSpace) return
    const marker = at * unit - top
    if (
      day === today &&
      marker >= 0 &&
      marker < oldSpace &&
      marker > space - Math.min(52, space * 0.3)
    ) {
      sc.scrollTop = Math.max(0, at * unit - space * 0.48)
    }
  })
  useLayoutEffect(() => {
    const sc = scroll.current!,
      col = mine.current!
    let space = visibleHeight(sc)
    const update = () => {
      const current = visibleHeight(sc)
      setTrackWidth(laneWidthBucket(col.clientWidth || 600))
      resize(space, current, sc.scrollTop)
      space = current
    }
    const observer = new ResizeObserver(update)
    observer.observe(sc)
    observer.observe(col)
    return () => observer.disconnect()
  }, [])

  const position = useCallback(
    (y: number) =>
      clamp(
        Math.round((y - (mine.current?.getBoundingClientRect().top || 0)) / unit / 15) * 15,
        0,
        1440,
      ),
    [unit],
  )
  const cancel = useCallback(() => {
    clearTimeout(dragging.current?.hold)
    dragging.current = null
    setPreview(null)
  }, [])
  function begin(x: number, y: number, target: HTMLElement, touch: boolean) {
    if (dragging.current) return
    const drag = blockDrag(target, y, own, me)
    if (!drag) return
    const { block, mode } = drag
    const current: Gesture = {
      ...drag,
      x,
      y,
      origin: position(y),
      scroll: scroll.current?.scrollTop || 0,
      ready: !touch || mode === 'start' || mode === 'end',
      moved: false,
    }
    if (!current.ready)
      current.hold = window.setTimeout(() => {
        if (dragging.current !== current) return
        current.ready = true
        current.moved = true
        const start = block
          ? Math.floor(dayMinutes(block.start, day))
          : Math.min(1425, current.origin)
        current.preview = {
          mode,
          start,
          end: block ? Math.ceil(dayMinutes(block.end, day)) : start + 30,
          label: block?.entry.value.title,
          id: block?.entry.id,
        }
        setPreview(current.preview)
      }, holdDelay)
    dragging.current = current
  }
  function motion(x: number, y: number, ev: Event) {
    const g = dragging.current
    if (!g) return
    const dist = Math.hypot(x - g.x, y - g.y)
    if (!g.ready) {
      if (dist > 7) cancel()
      return
    }
    if (!g.moved && dist < 5) return
    if (ev.cancelable) ev.preventDefault()
    g.moved = true
    const sc = scroll.current
    if (sc) {
      const r = sc.getBoundingClientRect()
      if (y < r.top + (paper.current?.offsetTop ?? 56) + 20) sc.scrollTop -= 10
      if (y > r.bottom - bottomInset(sc) - 32) sc.scrollTop += 10
    }
    const b = g.block
    let start: number, end: number
    if (!b) {
      start = Math.min(g.origin, position(y), 1425)
      end = Math.max(g.origin, position(y), start + 15)
    } else {
      const dy = y - g.y + (sc?.scrollTop || 0) - g.scroll
      const span = dragSpan(b, day, g.mode, dy / unit, now, g.seam)
      start = span.start
      end = span.end
    }
    g.preview = {
      mode: g.mode, start, end, seam: g.seam, label: b?.entry.value.title, id: b?.entry.id,
    }
    setPreview(g.preview)
  }
  async function finish() {
    const g = dragging.current
    cancel()
    if (!g?.moved || !g.preview) return
    suppress.current = Date.now() + 420
    const start = g.preview.start,
      end = Math.min(1440, g.preview.end)
    if (!g.block) {
      open({ type: 'editor', draft: slotDraft(day, start, planner.now(), end - start), fixedSpan: true })
      return
    }
    const { entry } = g.block
    const change = retime(g.block, day, start, end, g.mode, now)
    if (change.error) return notify(change.error)
    if (!change.value) return
    try {
      await commit(entry.id, change.value, entry, change.feedback)
    } catch (error) {
      notify(errorMessage(error))
    }
  }
  useBlockDragEvents(dragging, motion, finish, cancel)
  const render = (block: Block | Bundle, primary: boolean) =>
    'members' in block ? (
      <GroupCard
        unit={unit}
        key={block.members[0].entry.id + block.start}
        group={block}
        who={primary ? me : other!}
      />
    ) : (
      <Card
        key={block.entry.id + '-' + block.index}
        unit={unit}
        nowY={showTime ? at * unit : null}
        block={block}
        column={primary ? own : theirs}
        active={preview?.id === block.entry.id}
        primary={primary}
        onOpen={() => {
          if (block.entry.value.kind === 'timer' && block.entry.owner === me && timer)
            open({ type: 'finish', timer })
          else open({ type: 'editor', entry: block.entry })
        }}
      />
    )
  const previewTop = preview?.seam ? dayMinutes(preview.seam, day) : preview?.start ?? 0
  const partnerPlans = sharedPlans(theirs)
  const showTime = day === today
  const pTime = (minute: number) => (minute >= 1440 ? '24:00' : clock(timeAt(day, minute)))
  return (
    <div
      className={'day-scroll ' + (paired ? 'paired' : 'solo')}
      ref={scroll}
      data-swipe={locate.step}
      {...swipe}
      aria-label="日程时间线"
    >
      <div className="track-head tracks">
        <div className="axis-label" title="设备所在时区">
          {'UTC' +
            (-new Date(now).getTimezoneOffset() >= 0 ? '+' : '') +
            -new Date(now).getTimezoneOffset() / 60}
        </div>
        <TrackHeader />
        {paired && <TrackHeader partner />}
      </div>
      <div
        ref={paper}
        className="paper tracks"
        style={{ height: prefs.height * 24, backgroundSize: '100% ' + prefs.height + 'px' }}
      >
        <div className="hour-axis">
          {Array.from({ length: 23 }, (_, i) => i + 1).map((h) => (
            <span
              key={h}
              style={{
                top: h * prefs.height,
                visibility: showTime && Math.abs(at - h * 60) * unit < 17 ? 'hidden' : undefined,
              }}
            >
              {pad(h)}:00
            </span>
          ))}
          {paired &&
            Array.from(sharedPlans(own).values()).map((b) =>
              partnerPlans.has(b.entry.id) ? (
                <b
                  key={b.entry.id}
                  className="bridge"
                  style={{
                    top:
                      dayMinutes(b.start, day) * unit +
                      Math.min(24, (((b.end - b.start) / HOUR) * prefs.height) / 2),
                  }}
                >
                  <UsersRound />
                </b>
              ) : null,
            )}
        </div>
        <div
          className="my-track track"
          data-task-day={day}
          ref={mine}
          aria-label="我的时间线"
          onPointerDown={(e) => {
            if (e.button === 0 && e.isPrimary)
              begin(e.clientX, e.clientY, e.target as HTMLElement, e.pointerType === 'touch')
          }}
          onClickCapture={(e) => {
            if (e.detail && Date.now() < suppress.current) {
              e.stopPropagation()
              e.preventDefault()
            }
          }}
          onContextMenu={(e) => e.preventDefault()}
          onDoubleClick={(e) => {
            if (e.target === mine.current && Date.now() > suppress.current)
              open({
                type: 'editor',
                draft: slotDraft(day, position(e.clientY), planner.now()),
              })
          }}
        >
          {compactLanes(own, prefs.height, trackWidth).map((b) => render(b, true))}
          {preview && (
            <div
              className="ghost"
              data-mode={preview.mode}
              style={{
                top: Math.min(previewTop * unit, 1440 * unit - 25),
                height: Math.max(25, (preview.end - previewTop) * unit),
              }}
            >
              <Clock3 />
              <span>{pTime(preview.start)}–{pTime(preview.end)}</span>
              <span>{preview.label || (timeAt(day, preview.end) <= now ? '实际记录' : '计划')}</span>
            </div>
          )}
        </div>
        {paired && (
          <div className="track their-track" aria-label="对方的时间线">
            {compactLanes(theirs, prefs.height, trackWidth).map((b) => render(b, false))}
          </div>
        )}
        {showTime && (
          <div
            className="now-line"
            style={{ top: at * unit }}
          >
            <span style={{ marginTop: Math.max(11, Math.min(1440 * unit - 11, at * unit)) - at * unit }}>
              {clock(now)}
            </span>
          </div>
        )}
      </div>
      <div className="end-day">24:00</div>
    </div>
  )
}
