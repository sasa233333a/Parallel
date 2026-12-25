import { key, LOCAL, finishTimer, toggleTimer, labelId, timerTitle, unassignedTimer } from './model.ts'
import type { Entry, Row, Value, Person, Profile, Session } from './model.ts'

export type Operation = {
  id: string
  opId: string
  base: number
  value: Value | null
  reply?: boolean
  timerAction?: { action: 'start' | 'pause' | 'resume'; at: number }
}
export type Conflict = { local: Row; remote: Row | null; reason: string; reply?: boolean }
export type Store = {
  hasLabels?: boolean
  cursor: number
  partner: string
  cache: Record<string, Row>
  pending: Record<string, Operation>
  sending?: Operation[]
  conflicts: Record<string, Conflict>
  imports: Record<string, boolean>
}
export type Exchange = Profile & {
  peerLabels?: Row[]
  changes: Row[]
  cursor: number
  reset: boolean
  time: number
  waitMs?: number
  results: { opId: string; rev?: number; conflict?: string; remote?: Row | null }[]
  nudge?: { id: string; sent: number } | null
}
export type Invite = { inviteId: string; code: string; expiresAt: number }
export type SyncStatus =
  'loading' | 'local' | 'pending' | 'syncing' | 'online' | 'offline' | 'expired' | 'error' | 'storage'
export type View = {
  owner: string
  session: Session | null
  data: Store
  status: SyncStatus
  notice: string
  invite: Invite | null
  lastSync: number
  serverTime?: number
  issue?: string
}
// Never turn a lost connection on this device into an assertion about someone else.
export const presenceLifetime = 29_000
export const presenceText = {
  online: '在线',
  offline: '离线',
  unknown: '状态未知',
}
function pageVisible() {
  return typeof document === 'undefined' || document.visibilityState === 'visible'
}
function withAvatar<T extends Person>(person: T, previous: Person | null): T {
  if (
    !person.avatar &&
    person.avatarId &&
    person.id === previous?.id &&
    previous.avatarId === person.avatarId
  )
    return { ...person, avatar: previous.avatar }
  return person
}
export function partnerPresence(view: View, now: number): keyof typeof presenceText {
  const online = view.session?.partner?.online
  if (
    typeof online !== 'boolean' ||
    !view.lastSync ||
    !['online', 'pending', 'syncing'].includes(view.status) ||
    now - (view.serverTime ?? view.lastSync) >= presenceLifetime
  )
    return 'unknown'
  return online ? 'online' : 'offline'
}

export function empty(): Store {
  return { cursor: 0, partner: '', cache: {}, pending: {}, conflicts: {}, imports: {} }
}
export function viewRows(store: Store, me: string) {
  const rows = { ...store.cache }
  for (const op of Object.values(store.pending)) {
    rows[op.id] = { id: op.id, owner: rows[op.id]?.owner || me, rev: op.base, value: op.value }
  }
  const entries = Object.values(rows).filter((r) => r.value) as Entry[]
  // Timers started by older clients can still be running on either side.
  // Keep history and the original sync payload intact.
  return entries.map((row) => {
    const v = row.value
    return v.kind === 'timer' && v.title !== timerTitle && unassignedTimer(v)
      ? { ...row, value: { ...v, title: timerTitle } }
      : row
  })
}
export function edit(
  s: Store,
  me: string,
  id: string,
  value: Value | null,
  reply = false,
  base?: number,
) {
  // A timer/log linked to a shared plan must keep its tag even after unpairing.
  if (
    value &&
    value.kind !== 'journal' &&
    value.kind !== 'label' &&
    value.cat.startsWith('tag-') &&
    !reply
  ) {
    const own = labelId(me, value.cat)
    const foreign = s.cache[labelId(s.partner, value.cat)]
    if (
      !s.cache[own]?.value &&
      !s.pending[own] &&
      !s.conflicts[own] &&
      foreign?.value?.kind === 'label'
    )
      edit(s, me, own, { ...foreign.value, archived: false })
  }
  const item = s.cache[id]
  const op = s.pending[id]
  if (item && item.owner !== me && !reply) throw Error('read-only')
  if (s.conflicts[id]) throw Error('resolve')
  if (me === LOCAL) {
    if (value) s.cache[id] = { id, owner: me, value, rev: (item?.rev || 0) + 1 }
    else delete s.cache[id]
    return
  }
  s.pending[id] = {
    id,
    opId: key('op'),
    base: op?.base ?? base ?? item?.rev ?? 0,
    value,
    ...(reply ? { reply: true } : {}),
  }
}

// A request can reach the server even if its response never reaches this device.
// Persist the exact ids before sending. Later edits stay in pending while that receipt is recovered.
function reserve(state: Store) {
  if (!state.sending?.length) state.sending = Object.values(state.pending).slice(0, 50)
}

function rebase(next: Operation, sent: Operation, ack: Row | undefined) {
  // A pause/save can happen while the server is acknowledging a start.
  // Carry its canonical endpoints into later edits without losing offline segments.
  if (
    sent.value?.kind === 'timer' &&
    ack?.value?.kind === 'timer' &&
    (next.value?.kind === 'timer' || next.value?.kind === 'log')
  ) {
    const corrected = new Map<number, number>()
    sent.value.ranges.forEach(([s, e], i) => {
      const span = ack.value?.kind === 'timer' && ack.value.ranges[i]
      if (span) {
        corrected.set(s, span[0])
        corrected.set(e, span[1])
      }
    })
    if (sent.value.since && ack.value.since) corrected.set(sent.value.since, ack.value.since)
    let end = 0
    next.value.ranges = next.value.ranges.map(([s, e]) => {
      const start = Math.max(end, corrected.get(s) ?? s)
      end = Math.max(start + 1, corrected.get(e) ?? e)
      return [start, end]
    })
    if (next.value.kind === 'timer' && next.value.since)
      next.value.since = Math.max(end, corrected.get(next.value.since) ?? next.value.since)
    return
  }
  if (
    !ack?.value ||
    !next.value ||
    !sent.value ||
    ack.value.kind !== sent.value.kind ||
    next.value.kind !== sent.value.kind
  )
    return
  const before = sent.value as Record<string, unknown>
  const after = next.value as Record<string, unknown>
  const data = { ...ack.value } as Record<string, unknown>
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[field]) !== JSON.stringify(after[field])) {
      if (field in after) data[field] = after[field]
      else delete data[field]
    }
  }
  next.value = data as Value
}

export function reconcile(s: Store, me: string, batch: Operation[], res: Exchange) {
  if (batch.length) {
    if (!s.sending || batch.some((op, i) => s.sending?.[i]?.opId !== op.opId)) return
    delete s.sending
  }
  if (res.cursor < s.cursor && !res.reset && !batch.length) return
  const newer = s.cursor > res.cursor && !res.reset
  if (res.reset) s.cache = {}
  if (!newer) s.cursor = res.cursor
  s.partner = res.partner?.id || ''
  if (!newer && res.peerLabels) {
    for (const r of Object.values(s.cache))
      if (r.owner !== me && r.value?.kind === 'label') delete s.cache[r.id]
    for (const r of res.peerLabels)
      if (r.owner === s.partner && r.value?.kind === 'label') s.cache[r.id] = r
    s.hasLabels = true
  }
  for (const entry of res.changes) {
    if (newer && (s.cache[entry.id]?.rev || 0) >= entry.rev) continue
    s.cache[entry.id] = entry
    for (const c of Object.values(s.conflicts))
      if ((c.remote?.id || c.local.id) === entry.id) c.remote = entry
  }
  for (const result of res.results) {
    const sent = batch.find((op) => op.opId === result.opId)
    if (!sent) continue
    const pending = s.pending[sent.id]
    if (!pending) continue
    if (result.conflict) {
      const remote = result.remote ?? s.cache[sent.id] ?? null
      if (pending.value?.kind === 'timer' && pending.value.since)
        pending.value = toggleTimer(pending.value)
      s.conflicts[sent.id] = {
        reason: result.conflict,
        remote,
        reply: sent.reply,
        local: {
          id: sent.id,
          owner: s.cache[sent.id]?.owner || me,
          value: pending.value,
          rev: pending.base,
        },
      }
      delete s.pending[sent.id]
    } else if (pending.opId === sent.opId) {
      delete s.pending[sent.id]
    } else if (result.rev && pending.base === sent.base) {
      // The user edited again while this exact operation was in flight.
      const ack = s.cache[sent.id]
      if (ack?.rev === result.rev) rebase(pending, sent, ack)
      pending.base = result.rev
    }
  }
}

export function resolve(s: Store, me: string, id: string, choice: 'remote' | 'local' | 'copy') {
  const record = s.conflicts[id]
  if (!record) return
  const { remote, local, reply } = record
  delete s.conflicts[id]
  if (choice === 'remote') return
  if (choice === 'copy') {
    const v = local.value
    if (!v || v.kind === 'journal' || v.kind === 'label' || reply) throw Error('invalid')
    if (v.kind === 'timer') {
      edit(s, me, key(), finishTimer(v, v.title, v.cat, v.planId))
      return
    }
    const copy = { ...v }
    if (copy.kind === 'plan') {
      delete copy.guest
      delete copy.answer
    }
    edit(s, me, key(), copy)
    return
  }
  if (record.reason === 'timer' || (local.value?.kind === 'timer' && remote?.value?.kind === 'log'))
    throw Error('timer')
  edit(s, me, id, local.value, reply, remote?.rev || 0)
}

function detach(state: Store, me: string) {
  state.cursor = 0
  state.partner = ''
  for (const [id, row] of Object.entries(state.cache)) {
    if (row.owner !== me) delete state.cache[id]
    else if (row.value?.kind === 'plan') {
      delete row.value.guest
      delete row.value.answer
    }
  }
  for (const [id, op] of Object.entries(state.pending)) {
    if (op.reply) delete state.pending[id]
    else if (op.value?.kind === 'plan') {
      delete op.value.guest
      delete op.value.answer
    }
  }
  for (const [id, c] of Object.entries(state.conflicts)) {
    if (c.reply || c.local.owner !== me) delete state.conflicts[id]
    else
      for (const row of [c.local, c.remote]) {
        if (row?.value?.kind === 'plan') {
          delete row.value.guest
          delete row.value.answer
        }
      }
  }
  state.sending = state.sending?.filter(
    (op) => !op.reply && !(op.value?.kind === 'plan' && op.value.guest),
  )
}

export class Vault {
  db: Promise<IDBDatabase>
  constructor(name = 'dual-log-2') {
    this.db = new Promise((accept, reject) => {
      const r = indexedDB.open(name, 1)
      r.onupgradeneeded = () => r.result.createObjectStore('documents')
      r.onsuccess = () => accept(r.result)
      r.onerror = () => reject(Error('storage'))
      r.onblocked = () => reject(Error('storage'))
    })
  }
  async get<T>(id: string) {
    const db = await this.db
    return new Promise<T | undefined>((accept, reject) => {
      const r = db.transaction('documents').objectStore('documents').get(id)
      r.onsuccess = () => accept(r.result)
      r.onerror = () => reject(Error('storage'))
    })
  }
  async flush() {
    const db = await this.db
    // This read transaction is queued behind earlier writes to the same store.
    // An offline client only needs its local queue committed, not a network round trip.
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('documents', 'readonly')
      tx.objectStore('documents').getKey('session')
      tx.oncomplete = () => resolve()
      tx.onabort = tx.onerror = () => reject(Error('storage'))
    })
  }
  async update<T>(id: string, change: (item: T | undefined) => T) {
    const db = await this.db
    return new Promise<T>((accept, reject) => {
      const tx = db.transaction('documents', 'readwrite')
      const docs = tx.objectStore('documents')
      const r = docs.get(id)
      let updated: T
      r.onsuccess = () => {
        try {
          updated = change(r.result)
          docs.put(updated, id)
        } catch (e) {
          reject(e)
          tx.abort()
        }
      }
      tx.oncomplete = () => accept(updated)
      tx.onabort = tx.onerror = () => reject(Error('storage'))
    })
  }
}

export const messages: Record<string, string> = {
  avatar: '无法使用这张照片，请重新选择',
  avatar_large: '请选择小于 24 MB 的照片',
  avatar_changed: '头像已在其他设备上更新，请重新选择',
  avatar_support: '服务器暂不支持头像处理',
  password: '密码需要 8 到 256 个字符',
  email: '请输入有效邮箱',
  registered: '这个邮箱已注册，请登录',
  registration_closed: '本站已关闭注册，请联系部署者。',
  name: '昵称需要 1 到 24 个字',
  credentials: '邮箱或密码不正确',
  login: '登录已过期，请重新登录',
  paired: '请先解除当前配对',
  full: '对方已经配对',
  self: '不能邀请自己',
  wrongServer: '邀请来自另一台服务器，请先打开邀请中的站点再加入。',
  expired: '邀请已失效，请对方重新生成',
  recipient: '这份邀请发给了另一个邮箱',
  unpaired: '请先邀请对方加入',
  slow: '操作太频繁，请稍后再试',
  storage: '无法保存，检查设备空间或浏览器权限',
  offline: '连接中断，恢复网络后将自动同步',
  legacy: '旧版凭据不可用，可从原浏览器导入',
  resolve: '这条记录有不同版本，请先处理',
  last_label: '请至少保留一个可用标签',
  server: '服务暂时不可用，稍后会重试',
  room: '配对状态已改变，请重新连接',
  invalid: '请检查填写的内容',
  timer: '另一台设备已有计时，请先处理',
  unavailable: '这项邀请已变更或取消',
  'read-only': '只能修改自己的日程',
  empty_timer: '请先开始计时',
  transition: '这条记录已经改变',
  too_large: '数据太大，请分批导入',
  busy: '请先同步本机的修改再试',
  changed: '另一台设备也改了这条记录',
  timerBeforeLogin: '请先保存或放弃正在进行的本机计时',
  stale: '记录已更新，请关闭后重新打开',
  signedOut: '账户已切换，请重新打开页面',
}
export function errorMessage(error: unknown) {
  const code = error instanceof Error ? error.message : String(error)
  return messages[code] || '操作未完成，请稍后重试'
}
const longPollTimeout = 32_000
export async function request<T>(
  path: string,
  token = '',
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  origin = '',
  waiting?: AbortController,
): Promise<T> {
  const abort = waiting ?? new AbortController()
  const timeout = setTimeout(() => abort.abort(), waiting ? longPollTimeout : 15000)
  try {
    let response: Response
    try {
      response = await fetch(origin + '/api/' + path, {
        method,
        cache: 'no-store',
        signal: abort.signal,
        headers: {
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
          'Content-Type': 'application/json',
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      })
    } catch {
      throw Error('offline')
    }
    const result = await response.json().catch(() => null)
    if (!response.ok || !result) throw Error(result?.error || 'server')
    return result
  } finally {
    clearTimeout(timeout)
  }
}
export class Planner {
  vault: Vault
  view: View = {
    owner: LOCAL,
    data: empty(),
    status: 'loading',
    session: null,
    notice: '',
    invite: null,
    lastSync: 0,
  }
  listeners = new Set<() => void>()
  origin: string
  running = false
  retry = false
  pendingNudge = ''
  generation = 0
  scheduled: ReturnType<typeof setTimeout> | undefined
  channel?: BroadcastChannel
  auto: boolean
  resident = false
  setResident(active: boolean) {
    this.resident = active
  }
  private clockOffset = 0
  private waiting?: AbortController
  private watch?: ReturnType<typeof setTimeout>

  now() {
    return Date.now() + this.clockOffset
  }

  constructor(dbName = 'dual-log-2', origin = '', auto = true) {
    this.vault = new Vault(dbName)
    this.origin = origin
    this.auto = auto
    if (auto && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(dbName)
      this.channel.onmessage = async ({ data }) => {
        if (data === 'session') {
          const session = await this.vault.get<Session | null>('session')
          if (
            session?.sessionToken !== this.view.session?.sessionToken ||
            session?.pairId !== this.view.session?.pairId
          )
            await this.mount(session || null)
        } else if (data === this.view.owner) {
          const updated = await this.vault.get<Store>('calendar-' + data)
          if (updated && this.view.owner === data) this.publish({ data: updated })
        }
      }
    }
  }
  snapshot = () => this.view
  subscribe = (callback: () => void) => {
    this.listeners.add(callback)
    return () => {
      this.listeners.delete(callback)
    }
  }
  publish(patch: Partial<View>) {
    this.view = { ...this.view, ...patch }
    this.listeners.forEach((fn) => fn())
  }
  async init() {
    try {
      await this.mount((await this.vault.get<Session | null>('session')) || null)
    } catch {
      this.publish({ status: 'storage' })
    }
  }
  async prepareForRestart() {
    await this.vault.flush()
    if (this.view.status === 'storage' || this.view.status === 'loading') throw Error('storage')
  }
  async mount(session: Session | null) {
    const generation = ++this.generation
    clearTimeout(this.watch)
    this.waiting?.abort()
    this.clockOffset = 0
    this.pendingNudge = ''
    const owner = session?.account.id || LOCAL
    let data = (await this.vault.get<Store>('calendar-' + owner)) || empty()
    if (data.partner && data.partner !== session?.partner?.id) {
      data = await this.vault.update<Store>('calendar-' + owner, (s) => {
        const next = s || empty()
        if (next.partner && next.partner !== session?.partner?.id) detach(next, owner)
        return next
      })
    }
    const invite = await this.vault.get<Invite>('invite-' + owner)
    if (generation !== this.generation) return
    this.publish({
      owner,
      session: session
        ? { ...session, partner: session.partner ? { ...session.partner, online: false } : null }
        : null,
      data,
      status: session ? 'pending' : 'local',
      invite: !session?.partner && invite && invite.expiresAt > Date.now() ? invite : null,
      notice: '',
      lastSync: 0,
      serverTime: undefined,
    })
    if (session) this.schedule(0)
  }
  async useSession(session: Session | null) {
    await this.vault.update('session', () => session)
    this.channel?.postMessage('session')
    await this.mount(session)
  }
  async adjust(fn: (state: Store) => void, queue = true) {
    const { owner } = this.view
    const generation = this.generation
    try {
      const data = await this.vault.update<Store>('calendar-' + owner, (previous) => {
        const state = previous || empty()
        fn(state)
        return state
      })
      if (this.generation !== generation) return
      this.publish({
        data,
        ...(queue && owner !== LOCAL && !['expired', 'offline', 'storage'].includes(this.view.status)
          ? { status: 'pending' as const }
          : {}),
      })
      this.channel?.postMessage(owner)
      if (queue) this.schedule(120)
    } catch (error) {
      if (error instanceof Error && error.message === 'storage') this.publish({ status: 'storage' })
      throw error
    }
  }
  async save(id: string, value: Value | null, base?: number, reply = false, press = false) {
    const owner = this.view.owner
    const at =
      value?.kind === 'timer' ? (value.since ?? value.ranges.at(-1)?.[1] ?? this.now()) : this.now()
    return this.adjust((state) => {
      const previous = state.cache[id]?.value
      const live =
        press &&
        value?.kind === 'timer' &&
        owner !== LOCAL &&
        !state.pending[id] &&
        Date.now() - this.view.lastSync < 45000 &&
        this.view.status !== 'offline'
      edit(state, owner, id, value, reply, base)
      if (live) {
        if (!previous && value.since && !value.ranges.length)
          state.pending[id].timerAction = { action: 'start', at }
        else if (previous?.kind === 'timer' && !!previous.since !== !!value.since)
          state.pending[id].timerAction = { action: value.since ? 'resume' : 'pause', at }
      }
    })
  }
  async resolve(id: string, choice: 'local' | 'remote' | 'copy') {
    const owner = this.view.owner
    return this.adjust((state) => resolve(state, owner, id, choice))
  }
  schedule(delay = 0) {
    if (!this.auto || !this.view.session) return
    clearTimeout(this.scheduled)
    this.scheduled = setTimeout(() => void this.sync(), delay)
  }
  api<T>(path: string, body?: unknown, method?: string) {
    return request<T>(path, this.view.session?.sessionToken, body, method, this.origin)
  }
  room<T>(path: string, body: unknown = {}) {
    if (!this.view.session) throw Error('login')
    return this.api<T>('pairs/' + this.view.session.pairId + '/' + path, body)
  }
  async sync(wait = false) {
    clearTimeout(this.watch)
    if (this.running) {
      if (!wait) {
        this.retry = true
        this.waiting?.abort()
      }
      return
    }
    const { session, owner } = this.view
    if (!session || this.view.status === 'expired' || this.view.status === 'storage') return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.publish({ status: 'offline' })
      return
    }
    this.running = true
    const generation = this.generation
    try {
      let s = this.view.data
      if (s.sending?.length || Object.keys(s.pending).length) {
        s = await this.vault.update<Store>('calendar-' + owner, (previous) => {
          const state = previous || empty()
          reserve(state)
          return state
        })
        if (generation !== this.generation) return
      }
      const batch = s.sending || []
      if (batch.length || !this.view.lastSync) this.publish({ status: 'syncing' })
      const active = pageVisible() || this.resident
      const shouldWait = wait && active && !batch.length && !this.pendingNudge
      const sentAt = Date.now()
      const payload = {
        cursor: s.hasLabels ? s.cursor : 0,
        labels: true,
        avatars: [session.account, session.partner].flatMap((p) =>
          p?.avatarId && p.avatar ? [p.avatarId] : [],
        ),
        partner: s.partner,
        ...(shouldWait && session.partner ? { partnerOnline: session.partner.online } : {}),
        ...(batch.length ? { ops: batch } : {}),
        active,
        ack: this.pendingNudge,
      }
      const result = shouldWait
        ? await request<Exchange>(
            'pairs/' + session.pairId + '/changes',
            session.sessionToken,
            { ...payload, wait: true },
            'POST',
            this.origin,
            (this.waiting = new AbortController()),
          )
        : await this.room<Exchange>('changes', payload)
      this.waiting = undefined
      if (generation !== this.generation) return
      if (result.account.id !== owner) throw Error('signedOut')
      const received = Date.now()
      // A suspended tab can receive a stale reply before its timeout fires.
      // Keep the previous offset (initially zero) until a reliable sample arrives.
      const elapsed = received - sentAt
      const waited = result.waitMs ?? 0
      const trip = elapsed - waited
      if (
        Number.isSafeInteger(result.time) && result.time > 0 &&
        Number.isSafeInteger(waited) && waited >= 0 && (shouldWait || waited === 0) &&
        elapsed < longPollTimeout && trip >= 0 && trip < 3000
      )
        this.clockOffset = result.time + Math.round(trip / 2) - received
      if (
        batch.length ||
        (!s.hasLabels && result.peerLabels) ||
        result.changes.length ||
        result.cursor !== s.cursor ||
        s.partner !== (result.partner?.id || '')
      ) {
        await this.adjust((store) => {
          // Another tab may already have committed a newer reset.
          if (
            !batch.length &&
            result.reset &&
            (store.cursor !== s.cursor || store.partner !== s.partner)
          )
            return
          reconcile(store, owner, batch, result)
        }, false)
      }
      if (generation !== this.generation) return
      const next = {
        ...session,
        account: withAvatar(result.account, session.account),
        partner: result.partner && withAvatar(result.partner, session.partner),
        pairId: result.pairId,
      }
      if (JSON.stringify(next) !== JSON.stringify(session)) {
        await this.vault.update<Session | null>('session', (saved) =>
          saved?.sessionToken === session.sessionToken ? next : saved || null,
        )
      }
      if (generation !== this.generation) return
      const more = Object.keys(this.view.data.pending).length > 0
      if (next.partner && this.view.invite) await this.vault.update('invite-' + owner, () => null)
      if (generation !== this.generation) return
      this.publish({
        session: next,
        invite: next.partner ? null : this.view.invite,
        status: more ? 'pending' : 'online',
        lastSync: Date.now(),
        serverTime: this.now(),
        issue: undefined,
      })
      this.pendingNudge = ''
      // A tray connection counts as online. Only acknowledge a poke in a visible window.
      if (result.nudge && pageVisible() && next.partner) {
        this.pendingNudge = result.nudge.id
        this.publish({ notice: next.partner.displayName + ' 拍了拍你' })
      }
      if (more) this.retry = true
      else if (
        this.auto &&
        result.waitMs !== undefined &&
        (this.resident ||
          (typeof document !== 'undefined' && document.visibilityState === 'visible'))
      ) {
        if (this.resident && !pageVisible() && result.waitMs >= 1000) {
          // Reopen a completed long poll without relying on throttled background timers.
          queueMicrotask(() => {
            if (this.resident && this.generation === generation) void this.sync(true)
          })
        } else this.watch = setTimeout(() => void this.sync(true), this.pendingNudge ? 100 : 350)
      }
    } catch (error) {
      if (generation !== this.generation) return
      if (this.retry && this.waiting?.signal.aborted) return
      const code = error instanceof Error ? error.message : 'server'
      if (code === 'room') {
        try {
          const profile = await this.api<Profile>('auth/me')
          if (generation === this.generation) await this.useSession({ ...session, ...profile })
        } catch {
          this.publish({ status: 'offline' })
        }
      } else
        this.publish({
          status:
            code === 'login'
              ? 'expired'
              : code === 'offline'
                ? 'offline'
                : code === 'storage'
                  ? 'storage'
                  : 'error',
          issue: code,
        })
    } finally {
      this.waiting = undefined
      this.running = false
      if (this.retry) {
        this.retry = false
        this.schedule(200)
      }
    }
  }
  async login(email: string, password: string, displayName?: string) {
    const session = await this.api<Session>(
      'auth/' + (displayName === undefined ? 'login' : 'register'),
      { email, password, displayName },
    )
    await this.useSession(session)
  }
  async setAvatar(image: string | null, base: string) {
    const session = this.view.session
    if (!session) throw Error('login')
    const profile = await this.api<Profile>('auth/avatar', { image, base })
    if (session.sessionToken !== this.view.session?.sessionToken) throw Error('signedOut')
    await this.useSession({ ...session, ...profile })
  }
  async logout() {
    const token = this.view.session?.sessionToken
    if (token && this.view.status !== 'expired') {
      // Always release the local session, including during a network outage.
      void request('auth/logout', token, {}, 'POST', this.origin).catch(() => {})
    }
    await this.useSession(null)
  }
  async invitation(email?: string) {
    const invite = email === undefined ? null : await this.room<Invite>('invites', { email })
    if (email === undefined && this.view.invite) {
      try {
        await this.api('invites/' + this.view.invite.inviteId, undefined, 'DELETE')
      } catch (error) {
        if (!(error instanceof Error && error.message === 'expired')) throw error
      }
    }
    await this.vault.update('invite-' + this.view.owner, () => invite)
    this.publish({ invite })
  }
  async changePair(code?: string) {
    const session = this.view.session
    if (!session) throw Error('login')
    if (Object.keys(this.view.data.pending).length || Object.keys(this.view.data.conflicts).length)
      throw Error('busy')
    const profile = code
      ? await this.api<Profile>('invites/accept', { code })
      : await this.room<Profile>('leave')
    await this.vault.update('invite-' + this.view.owner, () => null)
    await this.adjust((state) => detach(state, session.account.id), false)
    await this.useSession({ ...session, ...profile })
  }
}
