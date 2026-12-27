import { iso, LOCAL, timeAt } from '../../src/model.ts'
import type { Value } from '../../src/model.ts'
import { edit, empty } from '../../src/sync.ts'
import type { Store, View } from '../../src/sync.ts'
export { edit, errorMessage, partnerPresence, presenceLifetime, presenceText, viewRows } from '../../src/sync.ts'

type Command = { op: 'read' } | { op: 'write'; value: string }
export type StoragePort = { postMessage(message: Command): Promise<unknown> }

// Only an explicitly requested local preview can use browser storage.
// A missing or broken native bridge must never produce a second calendar.
function storage(): StoragePort {
  const host = window as Window & { webkit?: { messageHandlers?: { storage?: StoragePort } } }
  const port = host.webkit?.messageHandlers?.storage
  if (port) return port
  if (location.protocol === 'file:' && location.hash === '#preview') {
    const key = 'parallel-ios-preview-1'
    return {
      async postMessage(message) {
        if (message.op === 'read') return localStorage.getItem(key)
        localStorage.setItem(key, message.value)
        return true
      },
    }
  }
  throw Error('storage')
}

function examples() {
  const state = empty()
  const day = iso()
  const hour = Math.max(1, Math.min(21, new Date().getHours()))
  const at = (minutes: number) => timeAt(day, hour * 60 + minutes)
  const add = (id: string, value: Value) => edit(state, LOCAL, 'sample-' + id, value)
  add('read', { kind: 'plan', title: '阅读笔记', cat: 'study', start: at(-45), end: at(0) })
  add('draft', { kind: 'plan', title: '整理本周计划', cat: 'work', start: at(15), end: at(75) })
  add('walk', { kind: 'plan', title: '去公园散步', cat: 'health', start: at(90), end: at(135) })
  add('book', { kind: 'task', title: '归还图书', cat: 'life', duration: 30 })
  return state
}

function decode(raw: unknown) {
  if (typeof raw !== 'string') throw Error('storage')
  const { version, rows } = JSON.parse(raw)
  if (version !== 1 || !Array.isArray(rows)) throw Error('storage')
  const state = empty()
  for (const row of rows) {
    if (row.owner !== LOCAL || typeof row.id !== 'string' || Object.hasOwn(state.cache, row.id) ||
        !Number.isSafeInteger(row.rev) || !row.value ||
        !['plan', 'task', 'timer', 'log', 'journal', 'label'].includes(row.value.kind))
      throw Error('storage')
    state.cache[row.id] = row
  }
  return state
}

// Shared React UI and local edit semantics, with no accounts, URLs, outbox or sync engine.
export class Planner {
  view: View = {
    owner: LOCAL, session: null, status: 'loading', data: empty(),
    notice: '', invite: null, lastSync: 0,
  }
  private listeners = new Set<() => void>()
  private tail = Promise.resolve()
  private port?: StoragePort
  private loaded = false
  constructor(port?: StoragePort) { this.port = port }
  snapshot = () => this.view
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  publish(patch: Partial<View>) {
    this.view = { ...this.view, ...patch }
    this.listeners.forEach(listener => listener())
  }
  now() { return Date.now() }
  sync() { /* Visibility changes only refresh the clock. */ }

  async init() {
    try {
      this.port ??= storage()
      const raw = await this.port.postMessage({ op: 'read' })
      const data = raw === null ? examples() : decode(raw)
      if (raw === null) await this.write(data)
      this.loaded = true
      this.publish({ data, status: 'local' })
    } catch {
      this.publish({ status: 'storage' })
    }
  }

  private async write(data: Store) {
    const value = JSON.stringify({ version: 1, rows: Object.values(data.cache) })
    if (await this.port!.postMessage({ op: 'write', value }) !== true) throw Error('storage')
  }

  // Acknowledge each save only after the native atomic write. Queue successive
  // journal keystrokes against the last committed snapshot, including after a failure.
  adjust(change: (state: Store) => void) {
    const result = this.tail.then(async () => {
      if (!this.loaded) throw Error('storage')
      const data = structuredClone(this.view.data)
      change(data)
      try {
        await this.write(data)
      } catch {
        this.publish({ status: 'storage' })
        throw Error('storage')
      }
      this.publish({ data, status: 'local' })
    })
    this.tail = result.catch(() => {})
    return result
  }
  save(id: string, value: Value | null, base?: number) {
    return this.adjust(state => {
      const old = state.cache[id]
      if (value?.kind !== 'journal' && (old?.rev ?? 0) !== (base ?? 0)) throw Error('stale')
      if (value?.kind === 'timer' && Object.values(state.cache).some(
        row => row.id !== id && row.value?.kind === 'timer',
      )) throw Error('timer')
      edit(state, LOCAL, id, value)
    })
  }
}
