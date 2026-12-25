import { useMemo, useState } from 'react'
import { Check, Play } from 'lucide-react'
import { Segments, Sheet } from './Editors.tsx'
import { pickTimerSource, quickTimer } from './quickTimer.ts'
import { errorMessage } from './sync.ts'
import { useDesk } from './workspace.ts'
import { unassignedTimer } from './model.ts'

const tabs: [string, string][] = [
  ['plan', '今日计划'],
  ['task', '待办'],
  ['log', '最近'],
]
const empty: Record<string, string> = {
  plan: '今天还没有计划',
  task: '暂无待办',
  log: '暂无最近记录',
}

export function TimerLink({ timerId }: { timerId?: string }) {
  const desk = useDesk()
  const { entries, me, labels, now, timer, close } = desk
  const { items, choices } = useMemo(
    () => quickTimer(entries, me, labels, now, timer),
    [entries, me, labels, now, timer],
  )
  const [tab, setTab] = useState(
    () => items.find((item) => item.linked)?.kind ?? items[0]?.kind ?? 'plan',
  )
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const rows = items.filter((item) => item.kind === tab)
  const assigned = timer && !unassignedTimer(timer.value)
  const stale = timerId !== timer?.id
  async function pick(id?: string) {
    if (busy || stale) return
    const source = id ? choices.get(id) : undefined
    if (id && !source) return setError('事项已更改，请重新选择')
    setBusy(true)
    try {
      await pickTimerSource(desk, source)
      close()
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <Sheet title={timerId ? '关联事项' : '选择事项开始计时'} close={close}>
      {stale ? (
        <p role="status">计时状态已更改，请重新打开。</p>
      ) : (
        <div className="timer-picker">
          <Segments items={tabs} active={tab} select={setTab} />
          <div key={tab} className="group timer-options">
            {rows.map((item) => {
              const source = choices.get(item.id)!
              const cat = source.value.cat
              return (
                <button
                  key={item.id}
                  type="button"
                  className="line"
                  data-cat={cat}
                  style={labels.style(cat, source.owner)}
                  aria-pressed={timer ? item.linked : undefined}
                  disabled={busy}
                  onClick={() => (item.linked ? close() : void pick(item.id))}
                >
                  <span>
                    {item.title}
                    <small>{item.detail}</small>
                  </span>
                  {!timer ? (
                    <Play aria-hidden="true" />
                  ) : (
                    item.linked && <Check aria-hidden="true" />
                  )}
                </button>
              )
            })}
            {!rows.length && <p>{empty[tab]}</p>}
          </div>
          {error && (
            <p className="problem" role="alert">
              {error}
            </p>
          )}
          {assigned && (
            <div className="row timer-current">
              <span title={timer.value.title}>{timer.value.title}</span>
              <button
                type="button"
                className="text-button"
                disabled={busy}
                onClick={() => void pick()}
              >
                取消关联
              </button>
            </div>
          )}
          {!timer && !items.length && (
            <button className="secondary full" disabled={busy} onClick={() => void pick()}>
              开始计时
            </button>
          )}
        </div>
      )}
    </Sheet>
  )
}
