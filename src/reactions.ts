import { key, type Entry, type Session } from './model.ts'
import type { Store } from './sync.ts'

export const choices = [
  ['🩷', '喜欢'],
  ['👍', '赞'],
  ['👎', '不赞同'],
  ['‼️', '重要'],
  ['😂', '笑哭'],
  ['✔️', '收到'],
  ['😍', '心动'],
  ['🥰', '幸福'],
  ['🤗', '抱抱'],
  ['😘', '亲亲'],
  ['😎', '酷'],
  ['🤔', '思考'],
  ['😮', '惊讶'],
  ['🥳', '庆祝'],
  ['🤭', '偷笑'],
  ['🥹', '感动'],
  ['😭', '大哭'],
  ['😢', '难过'],
  ['😴', '晚安'],
  ['😅', '汗颜'],
  ['🙌', '太棒了'],
  ['👏', '鼓掌'],
  ['💪', '加油'],
  ['🤝', '握手'],
  ['🙏', '谢谢'],
  ['🫶', '比心'],
  ['👀', '关注'],
  ['🎉', '礼花'],
  ['🔥', '火热'],
  ['✨', '闪亮'],
  ['💯', '满分'],
  ['☕', '咖啡'],
  ['🌹', '玫瑰'],
  ['💡', '灵感'],
] as const
export type Emoji = (typeof choices)[number][0]
type Reaction = { id: string; actor: string; rev: number; emoji: Emoji | null }
export type ReactionEdit = {
  id: string
  opId: string
  base: number
  target: number
  emoji: Emoji | null
}
export type ReactionState = {
  pairId: string
  cursor: number
  rows: Record<string, Reaction>
  pending: Record<string, ReactionEdit>
  sending?: ReactionEdit[]
}
export type ReactionReply = {
  cursor: number
  reset: boolean
  changes: Reaction[]
  results: { opId: string; rev?: number; error?: string }[]
}

export function sharedEntry(entry: Entry) {
  const v = entry.value
  return v.kind === 'plan' || (v.kind === 'log' && !v.hidden)
}

export function enqueueReaction(store: Store, session: Session, entry: Entry, emoji: Emoji | null) {
  const state = store.reactions
  const row = store.cache[entry.id]
  if (
    !state ||
    state.pairId !== session.pairId ||
    !store.partner ||
    store.partner !== session.partner?.id ||
    store.partner !== entry.owner ||
    row?.owner !== entry.owner ||
    row.rev !== entry.rev ||
    !sharedEntry(entry)
  )
    throw Error('stale')
  state.pending[entry.id] = {
    id: entry.id,
    opId: key('reaction'),
    emoji,
    target: entry.rev,
    base: state.rows[entry.id]?.rev ?? 0,
  }
}

export function hasReactions(state?: ReactionState) {
  return !!state && !!(state.sending?.length || Object.keys(state.pending).length)
}

// Like calendar writes, retain the exact in-flight assignment across a crash.
// A second tap while it is in flight supersedes only the pending intent.
export function mergeReactions(
  store: Store,
  pairId: string,
  cursor: number,
  batch: ReactionEdit[],
  reply?: ReactionReply,
) {
  if (!reply) {
    delete store.reactions
    return batch.length ? '服务器暂不支持表情回应' : ''
  }
  if (store.reactions?.pairId !== pairId)
    store.reactions = { pairId, cursor: 0, rows: {}, pending: {} }
  const state = store.reactions
  // A server restored from backup may reset the cursor backwards. An older
  // poll must never roll back a reset already committed in another tab.
  if (reply.cursor >= state.cursor || (reply.reset && cursor === state.cursor)) {
    if (reply.reset) state.rows = {}
    for (const row of reply.changes) state.rows[row.id] = row
    state.cursor = reply.cursor
  }
  if (!batch.length || batch[0].opId !== state.sending?.[0]?.opId) return ''
  delete state.sending
  let notice = ''
  for (const op of batch) {
    const latest = state.pending[op.id]
    if (!latest) continue
    const result = reply.results.find((r) => r.opId === op.opId)
    if (result?.rev === undefined) {
      notice =
        result?.error === 'changed'
          ? '日程或回应已更新，请重新选择'
          : '日程已取消或不再共享，未发送回应'
      delete state.pending[op.id]
    } else if (latest.opId === op.opId) delete state.pending[op.id]
    else latest.base = result.rev
  }
  return notice
}
