import { calendarData } from './calendar.ts'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Check, ChevronRight, Clock3, Play, Plus, Trash2, UsersRound, X } from 'lucide-react'
import { Picker } from './Picker.tsx'
import { Switch } from './Switch.tsx'
import {
  belongs,
  classifySlot,
  clock,
  compact,
  dateText,
  duration,
  elapsed,
  finishTimer,
  iso,
  key,
  MINUTE,
  ofKind,
  rangesOf,
  suggestedPlans,
  timeAt,
  stopwatchText,
  timerText,
  toggleTimer,
  unassignedTimer,
} from './model.ts'
import type { Category, Entry, Log, Plan, Span, Task, Timer } from './model.ts'
import { useDesk, useReport, useSaveToCalendar } from './workspace.ts'
import type { Panel } from './workspace.ts'
import { spanText, draft, nextStart, blocksFor } from './model.ts'
import { errorMessage } from './sync.ts'

import { Sheet } from './Sheet.tsx'
import { TimeInput, TimeRow } from './editorLayout.ts'
import { iosPilot } from './edition.ts'
import { CategoryPicker } from './Labels.tsx'
export { Sheet } from './Sheet.tsx'

export function Segments({
  items,
  active,
  select,
}: {
  items: [string, string][]
  active: string
  select: (v: string) => void
}) {
  return (
    <div className="segments">
      {items.map(([v, label]) => (
        <button type="button" key={v} aria-pressed={active === v} onClick={() => select(v)}>
          {label}
        </button>
      ))}
    </div>
  )
}
function TimeFields({
  start,
  end,
  change,
}: {
  start: number
  end: number
  change: (s: number, e: number) => void
}) {
  const stamp = clock
  return (
    <div className="group times">
      <TimeRow>
        <span className="pilot-caption">开始</span>
        <TimeInput
          aria-label="开始日期"
          type="date"
          min="2000-01-01"
          max="2099-12-31"
          value={iso(start)}
          onChange={(e) => {
            if (e.target.value) {
              const s = timeAt(e.target.value, stamp(start)) + (start % MINUTE)
              change(s, s + (end - start))
            }
          }}
        />
        <TimeInput
          aria-label="开始时间"
          type="time"
          step={60}
          value={stamp(start)}
          onChange={(e) => {
            if (e.target.value) {
              const s = timeAt(iso(start), e.target.value)
              change(s, s + (end - start))
            }
          }}
        />
      </TimeRow>
      <TimeRow>
        <span className="pilot-caption">结束</span>
        <TimeInput
          aria-label="结束日期"
          type="date"
          min="2000-01-01"
          max="2099-12-31"
          value={iso(end)}
          onChange={(e) => {
            if (e.target.value) change(start, timeAt(e.target.value, stamp(end)) + (end % MINUTE))
          }}
        />
        <TimeInput
          aria-label="结束时间"
          type="time"
          step={60}
          value={stamp(end)}
          onChange={(e) => {
            if (e.target.value) change(start, timeAt(iso(end), e.target.value))
          }}
        />
      </TimeRow>
    </div>
  )
}
export function Failure({ message }: { message: string }) {
  return message ? (
    <p className="problem" role="alert">
      {message}
    </p>
  ) : null
}
function OriginalPlan({ log, owner, canOpen }: { log: Log; owner: string; canOpen: boolean }) {
  const { entries, open } = useDesk()
  const linked = ofKind(entries, 'plan').find((p) => p.id === log.planId && belongs(p, owner))
  if (!linked) return null
  const { start, end } = linked.value
  const date = iso(start) !== iso(log.ranges[0][0]) ? dateText(iso(start)) + ' ' : ''
  return (
    <button
      type="button"
      className="line original-plan"
      disabled={!canOpen}
      onClick={() => open({ type: 'editor', entry: linked })}
    >
      <span>原定时间</span>
      <span>
        {date + spanText([start, end])}
        {canOpen && <ChevronRight />}
      </span>
    </button>
  )
}

function ReadOnly({ entry }: { entry: Entry }) {
  const { labels, me, view, close, commit, entries, now, start, timer } = useDesk()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const v = entry.value
  if (v.kind === 'label' || v.kind === 'journal' || v.kind === 'task') return null
  const canReply = v.kind === 'plan' && v.guest === me && !v.skipped
  const respond = async (answer: 'accepted' | 'declined') => {
    if (v.kind !== 'plan' || busy) return
    setBusy(true)
    try {
      await commit(
        entry.id,
        { ...v, answer },
        entry,
        answer === 'accepted' ? '已接受共同安排' : '已婉拒',
        true,
      )
      close()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const info = v.kind === 'plan' ? [[v.start, v.end] as Span] : rangesOf(v, now)
  return (
    <Sheet
      title={canReply ? '共同安排' : (view.session?.partner?.displayName || '对方') + '的日程'}
      close={close}
    >
      <div className="form-stack">
        <h3 className="entry-title">{v.title}</h3>
        <p className="muted">
          {labels.get(v.cat, entry.owner).title} ·{' '}
          {v.kind === 'plan'
            ? v.skipped
              ? '已跳过'
              : canReply
                ? v.answer === 'accepted'
                  ? '已接受'
                  : v.answer === 'declined'
                    ? '已婉拒'
                    : '等待你的确认'
                : '计划'
            : v.kind === 'timer'
              ? (v.since ? '计时中 · ' : '已暂停 · ') + timerText(elapsed(info))
              : '已记录 ' + duration(elapsed(info))}
        </p>
        {info.map((span) => (
          <div className="line" key={span[0]}>
            {dateText(iso(span[0]))}　{spanText(span)}
          </div>
        ))}
        {v.kind === 'log' && v.planId && <OriginalPlan log={v} owner={entry.owner} canOpen />}
        {canReply && (
          <>
            {v.answer === 'accepted' && !timer && (
              <button
                className="primary"
                onClick={() =>
                  void start(entry as Entry<Plan>)
                    .then(close)
                    .catch((e) => setError(errorMessage(e)))
                }
              >
                <Play />
                开始计时
              </button>
            )}
            <div className="form-actions">
              {v.answer !== 'declined' && (
                <button
                  disabled={busy}
                  className="secondary"
                  onClick={() => void respond('declined')}
                >
                  婉拒
                </button>
              )}
              {v.answer !== 'accepted' && (
                <button
                  disabled={busy}
                  className="primary"
                  onClick={() => void respond('accepted')}
                >
                  接受安排
                </button>
              )}
            </div>
            {ofKind(entries, 'log').some((e) => e.owner === me && e.value.planId === entry.id) && (
              <p className="muted">你已为这项安排记录过时间</p>
            )}
          </>
        )}
        <Failure message={error} />
      </div>
    </Sheet>
  )
}
// When an explicit save takes the user to the result, an unrelated label
// filter would otherwise hide it. Don't clear filters on failure or for hidden logs.
export function Editor({ panel }: { panel: Extract<Panel, { type: 'editor' }> }) {
  const {
    planner,
    filters,
    labels,
    day,
    now,
    me,
    close,
    commit,
    open,
    other,
    view,
    start,
    timer,
    entries,
    goto,
  } = useDesk()
  const saveToCalendar = useSaveToCalendar()
  const [selection, selectTask] = useState<{ task: Entry<Task>; original: Plan | Log }>()
  const [fixedSpan, fixSpan] = useState(panel.fixedSpan)
  const [showTasks, showAllTasks] = useState(false)
  const [explicitKind, chooseKind] = useState(!!panel.explicitKind)
  const automatic = !explicitKind && (!panel.entry || panel.assign)
  const init = panel.draft || panel.entry?.value || draft(day, nextStart(day, now))
  const [input, set] = useState<Plan | Log | Task>(() =>
    init.kind === 'timer' || init.kind === 'journal' || init.kind === 'label'
      ? draft(day, nextStart(day, now))
      : !panel.entry && !init.title && filters.active?.owner === me && !filters.active.archived
        ? { ...init, cat: filters.active.cat }
        : !panel.entry && !init.title && labels.get(init.cat).archived
          ? { ...init, cat: labels.first }
          : init,
  )
  // Re-evaluate an unsaved slot after edits and at the minute boundary.
  // A task supplies details for a log, but only a plan consumes the task.
  const itemAt = (time: number) =>
    automatic && input.kind !== 'task' ? classifySlot(input, time) : input
  const item = itemAt(planner.now())
  const source = selection?.task ?? panel.entry
  const baseFor = (value: Plan | Log | Task) =>
    value.kind === 'log' && source?.value.kind === 'task' ? undefined : source
  const base = baseFor(item)
  const assigning = item.kind === 'plan' && (panel.assign || !!selection)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [newId] = useState(() => key())
  const id = base?.id ?? newId
  if (base && base.owner !== me) {
    const otherItem = entries.find((e) => e.id === base.id && e.owner === other)
    return otherItem ? (
      <ReadOnly entry={otherItem} />
    ) : (
      <Sheet title="日程已变更" close={close}>
        <p>这项安排已取消或不再共享。</p>
      </Sheet>
    )
  }
  const plan = item.kind === 'plan' ? item : undefined
  const tasks =
    !base && !selection && (plan || item.kind === 'log')
      ? ofKind(entries, 'task').filter(
          (t) =>
            t.owner === me && t.value.title.toLowerCase().includes(item.title.trim().toLowerCase()),
        )
      : []
  function schedule(task: Entry<Task>, original: Plan | Log) {
    selectTask({ task, original })
    setError('')
    set({
      ...original,
      title: task.value.title,
      cat: task.value.cat,
      note: task.value.note ?? '',
      ...(original.kind === 'plan' && !fixedSpan
        ? { end: original.start + task.value.duration * MINUTE }
        : {}),
    })
  }
  const spans: Span[] = item.kind === 'log' ? item.ranges : plan ? [[plan.start, plan.end]] : []
  const logged = ofKind(entries, 'log').filter((row) => row.owner === me && row.value.planId === id)
  const title = assigning
    ? '安排待办'
    : item.kind === 'task'
      ? base
        ? '编辑待办'
        : '新建待办'
      : item.kind === 'log'
        ? base
          ? '实际记录'
          : '补记时间'
        : plan?.guest
          ? '共同安排'
          : base
            ? '编辑日程'
            : '新建日程'
  const changeKind = (kind: string) => {
    if (!spans.length) return
    chooseKind(true)
    if (item.kind === kind) return set(item)
    const [s, e] = spans[0]
    const common = { title: item.title, cat: item.cat, note: item.note }
    const time = planner.now()
    if (kind === 'log' && e > time) {
      const finish = Math.floor(time / MINUTE) * MINUTE
      set({ ...common, kind: 'log', ranges: [[s < finish ? s : finish - 30 * MINUTE, finish]] })
      return
    }
    set(
      kind === 'plan'
        ? { ...common, kind: 'plan', start: s, end: e }
        : { ...common, kind: 'log', ranges: [[s, e]] },
    )
  }
  const save = async (e: FormEvent, mode: 'save' | 'timer' | 'skip' | 'delete' = 'save') => {
    e.preventDefault()
    if (busy) return
    setError('')
    setBusy(true)
    try {
      if (mode === 'delete') {
        if (!base) return
        await commit(base.id, null, base, plan?.guest ? '已取消共同安排' : '已删除')
        close()
        return
      }
      if (!item.title.trim()) return setError('请填写名称')
      if (
        spans.some(
          ([s, z], i) => z <= s || z - s > 7 * 24 * 60 * MINUTE || (i > 0 && spans[i - 1][1] > s),
        )
      )
        return setError('结束要晚于开始，各段时间不能重叠，单段最长 7 天')
      const time = planner.now()
      const value = { ...(mode === 'save' ? itemAt(time) : item), title: item.title.trim() }
      if (value.kind === 'log' && spans.some(([, end]) => end > time + 1000))
        return setError('实际记录不能晚于现在')
      if (value.kind === 'plan') {
        if (mode === 'skip') value.skipped = !value.skipped
        if (mode === 'timer') value.skipped = false
        const old = base?.value
        if (
          value.guest &&
          (old?.kind !== 'plan' ||
            old.title !== value.title ||
            old.start !== value.start ||
            old.end !== value.end)
        )
          value.answer = 'pending'
      }
      const target = baseFor(value)
      const changed = JSON.stringify(target?.value) !== JSON.stringify(value)
      if (changed)
        await saveToCalendar(
          target?.id ?? newId,
          value,
          target,
          mode === 'timer'
            ? undefined
            : value.kind === 'plan' && value.guest && value.answer === 'pending'
              ? '已保存，待对方确认'
              : target?.value.kind === 'task' && value.kind === 'plan'
                ? '已安排到日程'
                : target
                  ? '修改已保存'
                  : value.kind === 'task'
                    ? '已加入待办'
                    : value.kind === 'log'
                      ? '已补记'
                      : '已添加日程',
        )
      if (mode === 'timer' && value.kind === 'plan')
        await start({ id: id, owner: me, rev: base?.rev || 0, value })
      if (spans.length && (mode !== 'timer' || day !== iso(spans[0][0])))
        goto(iso(spans[0][0]), spans[0][0])
      close()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }
  const secondaryActions = !deleting && base && !assigning && (
    <div className="row bottom-options">
      <button
        type="button"
        disabled={busy}
        className="text-button danger"
        onClick={() => setDeleting(true)}
      >
        <Trash2 />
        {plan?.guest ? '取消共同安排' : item.kind === 'log' ? '删除整条记录' : '删除'}
      </button>
      {plan && !plan.guest && (
        <button
          type="button"
          className="text-button"
          disabled={busy}
          onClick={(e) => void save(e, 'skip')}
        >
          {plan.skipped ? '恢复计划' : '跳过这次'}
        </button>
      )}
    </div>
  )
  const fields = (
    <>
        {!panel.entry && item.kind !== 'task' && !plan?.guest && !selection && (
          <Segments
            items={[
              ['plan', '计划'],
              ['log', '实际记录'],
            ]}
            active={item.kind}
            select={changeKind}
          />
        )}
        {selection && (
          <button
            type="button"
            className="line task-selected"
            onClick={() => {
              set(selection.original)
              selectTask(undefined)
              setError('')
            }}
            aria-label="取消选择待办"
          >
            <span>来自待办 · {selection.task.value.title}</span>
            <X />
          </button>
        )}
        <input
          className="title-input"
          placeholder={
            item.kind === 'task' ? '待办名称' : item.kind === 'log' ? '事项名称' : '日程名称'
          }
          aria-label="名称"
          required
          maxLength={160}
          value={item.title}
          onChange={(e) => set({ ...item, title: e.target.value })}
        />
        {!!tasks.length && item.kind !== 'task' && (
          <section className="field task-choices" aria-label="从待办选择">
            <div className="row">
              <h3>从待办选择 · {tasks.length}</h3>
              {tasks.length > 3 && (
                <button
                  type="button"
                  className="text-button"
                  onClick={() => showAllTasks(!showTasks)}
                >
                  {showTasks ? '收起' : '全部'}
                </button>
              )}
            </div>
            <div className={'group' + (showTasks ? ' expanded' : '')}>
              {tasks.slice(0, showTasks ? undefined : 3).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className="line"
                  data-cat={t.value.cat}
                  style={labels.style(t.value.cat)}
                  onClick={() => schedule(t, item)}
                >
                  <i className="tag-dot" />
                  <span>{t.value.title}</span>
                  <small>{compact(t.value.duration * MINUTE)}</small>
                </button>
              ))}
            </div>
          </section>
        )}
        {spans.map(([s, e], idx) => (
          <div className="span-fields" key={idx}>
            {item.kind === 'log' && spans.length > 1 && (
              <div className="row fragment">
                <small>
                  第 {idx + 1} 段 · {duration(e - s)}
                </small>
                <button
                  type="button"
                  className="text-button danger"
                  aria-label={'删除第 ' + (idx + 1) + ' 段'}
                  onClick={() => set({ ...item, ranges: item.ranges.filter((_, i) => i !== idx) })}
                >
                  删除这一段
                </button>
              </div>
            )}
            <TimeFields
              start={s}
              end={e}
              change={(a, b) => {
                if (b - a !== e - s) fixSpan(true)
                if (plan) set({ ...plan, start: a, end: b })
                if (item.kind === 'log') {
                  const ranges = [...item.ranges]
                  ranges[idx] = [a, b]
                  set({ ...item, ranges })
                }
              }}
            />
            {item.kind === 'log' && spans.length === 1 && e - s < MINUTE && (
              <small>用时不足 1 分钟</small>
            )}
          </div>
        ))}
        {item.kind === 'task' && (
          <Picker
            variant="field"
            label="预计用时"
            value={String(item.duration)}
            onPick={(v) => set({ ...item, duration: Number(v) })}
            options={[...new Set([15, 30, 45, 60, 90, 120, item.duration])]
              .sort((a, b) => a - b)
              .map((m) => ({ value: String(m), text: duration(m * MINUTE) }))}
          />
        )}
        <CategoryPicker cat={item.cat} select={(cat) => set({ ...item, cat })} />
        {plan && other && (
          <label className="line">
            <span>
              <UsersRound />
              邀请{view.session?.partner?.displayName}参加
            </span>
            <Switch
              checked={!!plan.guest}
              onChange={(e) => {
                const copy = { ...plan }
                if (e.target.checked) {
                  copy.guest = other
                  copy.answer = 'pending'
                } else {
                  delete copy.guest
                  delete copy.answer
                }
                set(copy)
              }}
            />
          </label>
        )}
        {plan?.guest && (
          <p className="muted">
            {plan.answer === 'accepted'
              ? '对方已接受，改期后需要重新确认'
              : plan.answer === 'declined'
                ? '对方已婉拒'
                : '对方接受后，会加入两人的日程'}
          </p>
        )}
        {item.kind === 'log' && (
          <div className="group plan-reference">
            <Picker
              variant="field"
              label="关联计划"
              value={item.planId || ''}
              onPick={(id) => {
                const copy = { ...item }
                if (id) copy.planId = id
                else delete copy.planId
                set(copy)
              }}
              options={[
                { value: '', text: '计划外' },
                ...ofKind(entries, 'plan')
                  .filter(
                    (p) =>
                      belongs(p, me) &&
                      (p.id === item.planId || iso(p.value.start) === iso(item.ranges[0][0])),
                  )
                  .sort((a, b) => a.value.start - b.value.start)
                  .map(({ id, value: p, owner }) => ({
                    value: id,
                    text: p.title,
                    summary: base && item.planId === id ? p.title : clock(p.start) + ' ' + p.title,
                    detail:
                      (iso(p.start) === iso(item.ranges[0][0]) ? '' : dateText(iso(p.start)) + ' ') +
                      spanText([p.start, p.end]) + ' · ' + labels.get(p.cat, owner).title,
                    icon: <i className="tag-dot" data-cat={p.cat} style={labels.style(p.cat, owner)} />,
                  })),
              ]}
            />
            {base?.value.kind === 'log' && item.planId && (
              <OriginalPlan
                log={item}
                owner={me}
                canOpen={!busy && !deleting && JSON.stringify(init) === JSON.stringify(item)}
              />
            )}
          </div>
        )}
        {item.kind === 'log' && init.kind === 'log' && init.hidden && (
          <label className="line">
            显示在时间线上
            <Switch
              checked={!item.hidden}
              onChange={(e) => set({ ...item, hidden: !e.target.checked })}
            />
          </label>
        )}
        <textarea
          placeholder="备注"
          aria-label="备注"
          rows={2}
          maxLength={4000}
          value={item.note || ''}
          onChange={(e) => set({ ...item, note: e.target.value })}
        />
        {plan && logged.length > 0 && (
          <div className="group">
            <h3>实际记录</h3>
            {logged.map((r) => (
              <button
                key={r.id}
                type="button"
                className="line"
                onClick={() => open({ type: 'editor', entry: r })}
              >
                <span>
                  {spanText([r.value.ranges[0][0], r.value.ranges.at(-1)![1]])}
                  <small>
                    {r.value.ranges.length > 1 && r.value.ranges.length + ' 段 · '}
                    {duration(elapsed(r.value.ranges))}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        )}
        <Failure message={error} />
    </>
  )
  return (
    <Sheet title={title} close={close}>
      <form className="form-stack" onSubmit={(e) => void save(e)}>
        {iosPilot ? (
          <div className="form-stack sheet-editor-scroll">
            {fields}
            {secondaryActions}
          </div>
        ) : fields}
        {!deleting ? (
          <>
            <div className="form-actions">
              {plan &&
              base?.value.kind === 'plan' &&
              plan.end <= now &&
              !plan.skipped &&
              !logged.length &&
              timer?.value.planId !== id &&
              JSON.stringify(base.value) === JSON.stringify(plan) ? (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    open({
                      type: 'editor',
                      fixedSpan: true,
                      draft: {
                        kind: 'log',
                        title: plan.title,
                        cat: plan.cat,
                        planId: id,
                        ranges: [[plan.start, plan.end]],
                      },
                    })
                  }
                >
                  按计划补记
                </button>
              ) : (
                plan &&
                !timer && (
                  <button
                    type="button"
                    disabled={busy}
                    className="secondary"
                    onClick={(e) => void save(e, 'timer')}
                  >
                    <Play />
                    开始计时
                  </button>
                )
              )}
              {base && item.kind === 'task' && (
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() =>
                    open({
                      type: 'editor',
                      entry: base,
                      assign: true,
                      draft: draft(day, nextStart(day, planner.now()), item.duration, item),
                    })
                  }
                >
                  安排时间
                </button>
              )}
              <button type="submit" className="primary" disabled={busy}>
                {assigning ? '加入日程' : base ? '保存' : plan?.guest ? '发出邀请' : '添加'}
              </button>
            </div>
            {!iosPilot && secondaryActions}
          </>
        ) : (
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setDeleting(false)}>
              保留
            </button>
            <button
              type="button"
              className="danger-fill"
              disabled={busy}
              onClick={(e) => void save(e, 'delete')}
            >
              {plan?.guest
                ? '确认取消安排'
                : base?.value.kind === 'log' && base.value.ranges.length > 1
                  ? '删除全部 ' + base.value.ranges.length + ' 段'
                  : '确认删除'}
            </button>
          </div>
        )}
      </form>
    </Sheet>
  )
}

export function Finish({
  original,
  confirmDiscard = false,
}: { original: Entry<Timer>; confirmDiscard?: boolean }) {
  const { entries, me, commit, close, now, goto, planner } = useDesk()
  const saveToCalendar = useSaveToCalendar()
  const current = ofKind(entries, 'timer').find((row) => row.id === original.id && row.owner === me)
  const v = current?.value || original.value
  const ranges = rangesOf(v, now)
  const plans = suggestedPlans(entries, me, ranges, v.planId)
  const [target, choose] = useState(plans.find((r) => r.id === v.planId)?.id || '')
  const [title, setTitle] = useState(
    (v.planId && plans.some((p) => p.id === v.planId)) || unassignedTimer(v) ? '' : v.title,
  )
  const [custom, setCustom] = useState(
    !plans.length || (v.planId ? !plans.some((p) => p.id === v.planId) : !unassignedTimer(v)),
  )
  const [cat, setCat] = useState<Category>(v.cat)
  const [hidden, hide] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [removing, remove] = useState<number>()
  const pausedOnOpen = useRef(false)
  const chooseCustom = custom || !plans.length
  const chosen = chooseCustom ? undefined : plans.find((r) => r.id === target)
  useEffect(() => {
    if (confirmDiscard || pausedOnOpen.current) return
    pausedOnOpen.current = true
    if (current?.value.since)
      void commit(current.id, toggleTimer(current.value, planner.now()), current).catch((e) =>
        setError(errorMessage(e)),
      )
  }, [confirmDiscard, current, commit, planner])
  async function removePart(start: number) {
    if (busy || !current || v.since || v.ranges.length < 2) return
    setBusy(true)
    try {
      await commit(current.id, { ...v, ranges: v.ranges.filter(([s]) => s !== start) }, current)
      remove(undefined)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  async function action(mode: 'save' | 'discard' | 'resume') {
    if (busy || !current) return
    setBusy(true)
    try {
      if (mode === 'discard') await commit(current.id, null, current, '已放弃计时')
      else if (mode === 'resume')
        await commit(current.id, v.since ? v : toggleTimer(v, planner.now()), current)
      else {
        if (!chooseCustom && !chosen)
          return setError(target ? '这项计划已更改，请重新选择' : '请选择计划，或切换到其他事项')
        if (!chosen && !title.trim()) return setError('请输入事项名称')
        const log = finishTimer(
          v,
          chosen?.value.title || title,
          chosen?.value.cat || cat,
          chosen?.id,
          chooseCustom && hidden,
          planner.now(),
        )
        await saveToCalendar(current.id, log, current, '已记录 ' + duration(elapsed(log.ranges)))
        if (!log.hidden) goto(iso(log.ranges[0][0]), log.ranges[0][0])
      }
      close()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  if (confirmDiscard) {
    const changed = !current || JSON.stringify(current.value) !== JSON.stringify(original.value)
    return (
      <Sheet title="放弃计时？" close={close}>
        {changed ? (
          <p role="status">计时状态已更改，请重新打开。</p>
        ) : (
          <div className="form-stack">
            <p>「{v.title}」的全部计时片段都将被放弃。</p>
            <Failure message={error} />
            <div className="form-actions">
              <button type="button" className="secondary" disabled={busy} onClick={close}>
                取消
              </button>
              <button type="button" className="danger-fill" disabled={busy} onClick={() => void action('discard')}>
                确认放弃
              </button>
            </div>
          </div>
        )}
      </Sheet>
    )
  }
  return (
    <Sheet title="保存计时记录" close={close}>
      {!current ? (
        <p>此计时已在另一台设备结束。</p>
      ) : (
        <form
          className="form-stack"
          onSubmit={(e) => {
            e.preventDefault()
            void action('save')
          }}
        >
          <div className="time-summary">
            <strong>{stopwatchText(elapsed(ranges))}</strong>
            {ranges.length > 1 ? (
              <details>
                <summary>
                  {dateText(iso(ranges[0][0]))} · {ranges.length} 段计时
                </summary>
                {ranges.map((span, index) => (
                  <div key={span[0]} className="row fragment">
                    <small>
                      第 {index + 1} 段 · {dateText(iso(span[0]))} {spanText(span)}
                    </small>
                    {!v.since && (
                      <button
                        type="button"
                        className="text-button danger"
                        disabled={busy}
                        onClick={() =>
                          removing === span[0] ? void removePart(span[0]) : remove(span[0])
                        }
                      >
                        {removing === span[0] ? '确认删除此段' : '删除这一段'}
                      </button>
                    )}
                  </div>
                ))}
              </details>
            ) : (
              ranges.length === 1 && (
                <small>
                  {dateText(iso(ranges[0][0]))} {spanText(ranges[0])}
                </small>
              )
            )}
          </div>
          {plans.length > 0 && (
            <Segments
              items={[
                ['link', '关联计划'],
                ['new', '其他事项'],
              ]}
              active={chooseCustom ? 'new' : 'link'}
              select={(value) => {
                setCustom(value === 'new')
                setError('')
              }}
            />
          )}
          {!chooseCustom && (
            <div className="group targets">
              {plans.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className="line"
                  aria-pressed={p.id === target}
                  onClick={() => choose(p.id)}
                >
                  <span>
                    {p.value.title}
                    <small>
                      {iso(p.value.start) !== iso(ranges[0]?.[0] || now)
                        ? dateText(iso(p.value.start)) + ' '
                        : ''}
                      {spanText([p.value.start, p.value.end])}
                    </small>
                  </span>
                  {p.id === target && <Check />}
                </button>
              ))}
            </div>
          )}
          {chooseCustom && (
            <>
              <input
                className="title-input"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                aria-label="实际事项"
                placeholder="填写实际事项"
                required
                maxLength={160}
              />
              <CategoryPicker cat={cat} select={setCat} />
              <label className="line">
                显示在时间线上
                <Switch
                  checked={!hidden}
                  onChange={(e) => hide(!e.target.checked)}
                />
              </label>
            </>
          )}
          <Failure message={error} />
          {discard ? (
            <div className="form-actions">
              <button type="button" className="secondary" onClick={() => setDiscard(false)}>
                取消
              </button>
              <button
                type="button"
                disabled={busy}
                className="danger-fill"
                onClick={() => void action('discard')}
              >
                {ranges.length > 1 ? '放弃全部 ' + ranges.length + ' 段' : '确认放弃'}
              </button>
            </div>
          ) : (
            <>
              <div className="form-actions">
                <button
                  type="button"
                  className="secondary"
                  disabled={busy}
                  onClick={() => void action('resume')}
                >
                  继续计时
                </button>
                <button type="submit" className="primary" disabled={busy}>
                  保存记录
                </button>
              </div>
              <button
                className="text-button danger center"
                type="button"
                onClick={() => setDiscard(true)}
              >
                {ranges.length > 1 ? '放弃整次计时' : '放弃这次计时'}
              </button>
            </>
          )}
        </form>
      )}
    </Sheet>
  )
}
export function Together() {
  const { close, entries, me, other, open, day, now, view } = useDesk()
  const r = useReport()
  const invitations = ofKind(entries, 'plan')
    .filter((o) => o.value.guest === me && o.value.answer === 'pending' && !o.value.skipped)
    .sort((a, b) => a.value.start - b.value.start)
  const mine = ofKind(entries, 'plan').filter(
    (o) => o.owner === me && o.value.guest === other && o.value.end > now,
  )
  const create = (span?: Span) => {
    const item = span
      ? { ...draft(day, 0), start: span[0], end: Math.min(span[1], span[0] + 60 * MINUTE) }
      : draft(day, nextStart(day, now))
    open({ type: 'editor', draft: { ...item, cat: 'life', guest: other, answer: 'pending' } })
  }
  return (
    <Sheet title="共同日程" close={close}>
      <div className="form-stack">
        {invitations.length > 0 && (
          <div className="group">
            <h3>等你确认</h3>
            {invitations.map((i) => (
              <button
                key={i.id}
                className="line"
                onClick={() => open({ type: 'editor', entry: i })}
              >
                <span>
                  {i.value.title}
                  <small>
                    {dateText(iso(i.value.start))} {spanText([i.value.start, i.value.end])}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        )}
        <div className="group">
          <h3>{dateText(day)} · 共同空闲</h3>
          {r.free.length ? (
            r.free.map((span) => (
              <button className="line" key={span[0]} onClick={() => create(span)}>
                <span>
                  <Clock3 />
                  {spanText(span)}
                </span>
                <Plus />
              </button>
            ))
          ) : (
            <p className="muted">当天没有 30 分钟以上的共同空档</p>
          )}
        </div>
        <button className="primary" onClick={() => create()}>
          <Plus />
          自选时间
        </button>
        {mine.length > 0 && (
          <div className="group">
            <h3>发给{view.session?.partner?.displayName}的邀请</h3>
            {mine.map((i) => (
              <button
                key={i.id}
                className="line"
                onClick={() => open({ type: 'editor', entry: i })}
              >
                <span>
                  {i.value.title}
                  <small>
                    {dateText(iso(i.value.start))} {clock(i.value.start)}
                  </small>
                </span>
                <small>
                  {i.value.answer === 'accepted'
                    ? '已接受'
                    : i.value.answer === 'declined'
                      ? '已婉拒'
                      : '待确认'}
                </small>
              </button>
            ))}
          </div>
        )}
      </div>
    </Sheet>
  )
}
export function Overlap({ panel }: { panel: Extract<Panel, { type: 'overlap' }> }) {
  const { labels, day, entries, me, now, prefs, open, close, view } = useDesk()
  const cards = (
    panel.who === 'both'
      ? (calendarData(entries, me, day, 'day', now, prefs).byDay.get(day) ?? [])
      : blocksFor(entries, panel.who, day, now, prefs.plans, prefs.height)
  ).filter((b) => panel.ids.includes(b.entry.id + '-' + b.index))
  return (
    <Sheet title="同一时段" close={close}>
      <div className="group">
        {!cards.length && <p>这个时段的日程已变更。</p>}
        {cards.map(({ entry, start, end, index }) => {
          const v = entry.value
          const state =
            v.kind === 'plan'
              ? v.guest
                ? v.answer === 'accepted'
                  ? '已约好'
                  : v.answer === 'pending'
                    ? '待确认'
                    : '已婉拒'
                : '计划'
              : v.kind === 'log'
                ? '实际记录'
                : v.since
                  ? '正在计时'
                  : '已暂停'
          return (
            <button
              key={entry.id + index}
              className="line"
              data-cat={v.cat}
              style={labels.style(v.cat, entry.owner)}
              onClick={() => {
                if (v.kind === 'timer' && entry.owner === me)
                  open({ type: 'finish', timer: entry as Entry<Timer> })
                else open({ type: 'editor', entry })
              }}
            >
              <span>
                {v.title}
                <small>
                  {panel.who === 'both' && entry.owner !== me
                    ? (view.session?.partner?.displayName || '搭档') + ' · '
                    : ''}
                  {labels.get(v.cat, entry.owner).title} · {state} · {spanText([start, end])}
                </small>
              </span>
              <ChevronRight />
            </button>
          )
        })}
      </div>
    </Sheet>
  )
}
export function HiddenRecords() {
  const { open, close } = useDesk()
  const { hidden } = useReport()
  return (
    <Sheet title="未显示在日历的记录" close={close} focusTitle>
      <div className="group">
        {hidden.length === 0 && <p className="muted">当天没有隐藏记录</p>}
        {hidden.map(({ row, spans }) => (
          <button
            className="line"
            key={row.id}
            onClick={() => open({ type: 'editor', entry: row })}
          >
            <span>
              {row.value.title}
              <small>{spans.map(spanText).join('、')}</small>
            </span>
            <span>
              {duration(elapsed(spans))}
              <ChevronRight />
            </span>
          </button>
        ))}
      </div>
    </Sheet>
  )
}
