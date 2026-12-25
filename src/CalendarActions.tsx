import { UsersRound, UserRound } from 'lucide-react'
import { useDesk } from './workspace.ts'
import { spanText } from './model.ts'
import type { Block, Entry, Timer } from './model.ts'
export function useBlockActions() {
  const { labels, view, me, open, pickDay } = useDesk()
  const other = view.session?.partner?.displayName || '对方'
  function info(block: Block) {
    const {
      entry: { value: v, owner },
      start,
      end,
    } = block
    const shared = v.kind === 'plan' && !!v.guest
    const peer = owner !== me && !shared
    const status =
      v.kind === 'plan'
        ? v.skipped
          ? '已跳过'
          : !v.guest
            ? '计划'
            : v.answer === 'accepted'
              ? '共同安排'
              : v.answer === 'pending'
                ? '待确认'
                : '已婉拒'
        : v.kind === 'timer'
          ? v.since
            ? '计时中'
            : '已暂停'
          : '实际记录'
    const label = labels.get(v.cat, owner)
    const mark = peer ? <UserRound aria-hidden /> : shared ? <UsersRound aria-hidden /> : null
    const caption = (peer ? other + ' · ' : '') + label.title + ' · ' + status
    const text = v.title + '，' + spanText([start, end]) + '，' + caption + plannedTime(block)
    return {
      label,
      caption,
      mark,
      text,
      style: labels.style(v.cat, owner),
      cls: (v.kind === 'plan' && v.skipped ? 'skipped' : v.kind) + (peer ? ' peer' : ''),
    }
  }
  function inspect(block: Block, date: string) {
    const { entry } = block
    pickDay(date)
    if (entry.value.kind === 'timer' && entry.owner === me)
      open({ type: 'finish', timer: entry as Entry<Timer> })
    else open({ type: 'editor', entry })
  }
  return { info, inspect }
}

export function plannedTime(block: Block) {
  const v = (block.timerPlan ?? block.comparisonPlan)?.entry.value
  return v?.kind === 'plan' ? '，原计划 ' + spanText([v.start, v.end]) : ''
}

export function laneStyle({ lane, count }: Block) {
  return {
    left: 'calc(' + (100 * lane) / count + '% + var(--inset))',
    width: 'calc(' + 100 / count + '% - 2 * var(--inset))',
  }
}
