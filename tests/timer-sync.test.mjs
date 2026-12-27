import assert from 'node:assert/strict'
import test from 'node:test'
import 'fake-indexeddb/auto'
import {
  blocksFor,
  elapsed,
  finishTimer,
  iso,
  key,
  startTimer,
  stopwatchText,
  summarize,
  toggleTimer,
} from '../src/model.ts'
import { Planner, reconcile, viewRows } from '../src/sync.ts'

const origin = process.env.QA_ORIGIN
const runId = (p) => 'run-' + p.view.owner
const rows = (p) => viewRows(p.view.data, p.view.owner)
const timer = (p) => rows(p).find((row) => row.id === runId(p))

async function device(name, db = key('device')) {
  const p = new Planner(db, origin, false)
  await p.init()
  if (name) {
    await p.login(name + '@example.test', 'test-calendar-only', name)
    await p.sync()
    assert.equal(p.view.status, 'online')
  }
  return p
}

function press(p, at) {
  const row = timer(p)
  return p.save(
    runId(p),
    row ? toggleTimer(row.value, at) : startTimer(undefined, at),
    row?.rev,
    false,
    true,
  )
}

// Queue a real save behind the receipt transaction, while the rendered row
// still has the previous revision. No sleeps or changes to server replies.
async function duringReceipt(p, click) {
  const write = p.vault.write
  let saving
  p.vault.write = function (id, change, calendar) {
    return write.call(
      this,
      id,
      (...args) => {
        const result = change(...args)
        if (calendar && result.data) saving = click()
        return result
      },
      calendar,
    )
  }
  try {
    await p.sync()
    assert.ok(saving)
    await saving
  } finally {
    p.vault.write = write
  }
}

async function synced(p) {
  await p.sync()
  assert.equal(p.view.status, 'online', p.view.issue)
  assert.deepEqual(p.view.data.conflicts, {})
  assert.deepEqual(p.view.data.pending, {})
  assert.deepEqual(await p.vault.get('calendar-' + p.view.owner), p.view.data)
}

test('pause, resume and finish queued behind their own receipt use the confirmed revision', async () => {
  const p = await device('timer-receipts')
  const t = Math.floor(p.now() / 1000) * 1000 - 4100
  await press(p, t)
  await duringReceipt(p, () => press(p, t + 101))
  await synced(p)
  assert.deepEqual(timer(p).value.ranges, [[t, t + 101]])
  await press(p, t + 300)
  await duringReceipt(p, () => press(p, t + 1199))
  await duringReceipt(p, () => press(p, t + 1500))
  await duringReceipt(p, () => press(p, t + 2501))
  await duringReceipt(p, () => {
    const row = timer(p)
    return p.save(row.id, finishTimer(row.value, '阅读', 'study'), row.rev)
  })
  await synced(p)
  assert.equal(timer(p).value.kind, 'log')
  assert.deepEqual(timer(p).value.ranges, [
    [t, t + 101],
    [t + 300, t + 1199],
    [t + 1500, t + 2501],
  ])
  assert.equal(stopwatchText(elapsed(timer(p).value.ranges)), '00:00:02')
})

test('an in-flight start corrected by the server survives a second click during its receipt', async () => {
  const p = await device('timer-correction')
  const t = p.now() + 5000
  const send = p.room.bind(p)
  let canonical
  p.room = async (...args) => {
    const reply = await send(...args)
    canonical = reply.changes.find((r) => r.id === runId(p)).value.since
    await press(p, t + 100)
    return reply
  }
  await press(p, t)
  await duringReceipt(p, () => press(p, t + 200))
  p.room = send
  assert.ok(canonical < t)
  assert.deepEqual(timer(p).value.ranges, [[canonical, t + 100]])
  assert.equal(timer(p).value.since, t + 200)
  await synced(p)
  assert.deepEqual(timer(p).value.ranges, [[canonical, t + 100]])
})

test('rapid toggles preserve each interval, one linked log and exact review totals after restart', async () => {
  const db = key('device')
  const p = await device('timer-burst', db)
  const id = runId(p)
  const t = new Date(2026, 11, 20, 9, 0, 0, 999).getTime()
  const value = { kind: 'plan', title: '阅读', cat: 'study', start: t, end: t + 3600000 }
  const plan = { id: 'plan-' + p.view.owner, value }
  await p.save(plan.id, value)
  await synced(p)
  await p.save(id, startTimer(plan, t), undefined, false, true)
  const expected = [[t, t + 1]]
  const calls = []
  const send = p.room.bind(p)
  p.room = async (path, body) => {
    const reply = await send(path, body)
    if (body.ops) calls.push([body.ops, reply])
    if (calls.length === 1) {
      await press(p, t)
      for (let i = 1; i <= 24; i++) {
        const start = t + i * 5000
        await press(p, start)
        await press(p, start + 3001)
        expected.push([start, start + 3001])
      }
    }
    return reply
  }
  await p.sync()
  assert.deepEqual(timer(p).value.ranges, expected)
  assert.equal(timer(p).value.since, null)
  await synced(p)
  const row = timer(p)
  await p.save(id, finishTimer(row.value, value.title, value.cat, plan.id), row.rev)
  await synced(p)
  assert.equal(calls.length, 3)
  assert.equal(new Set(calls.flatMap(([ops]) => ops.map((op) => op.opId))).size, 3)
  const restored = await device(null, db)
  const before = structuredClone(restored.view.data)
  for (const [ops, response] of calls.reverse())
    reconcile(restored.view.data, restored.view.owner, ops, response)
  assert.deepEqual(restored.view.data, before)
  await synced(restored)
  const entries = rows(restored)
  assert.equal(entries.length, 2)
  assert.equal(timer(restored).value.kind, 'log')
  assert.equal(timer(restored).value.planId, plan.id)
  assert.deepEqual(timer(restored).value.ranges, expected)
  const end = value.end
  const blocks = blocksFor(entries, p.view.owner, iso(t), end, true, 80)
  assert.deepEqual(
    blocks.filter((b) => b.entry.id === id).map((b) => [b.start, b.end]),
    expected,
  )
  const report = summarize(entries, p.view.owner, t, end, end)
  assert.equal(report.actual, 72025)
  assert.equal(report.overlap, 0)
  assert.equal(report.unplanned, 0)
})

test('a lost receipt retries the original operation after offline toggles and discard stays discarded', async () => {
  const db = key('device')
  const p = await device('timer-retry', db)
  const t = p.now() - 5000
  await press(p, t)
  const send = p.room.bind(p)
  let original
  p.room = async (path, body) => {
    original = await send(path, body)
    throw Error('offline')
  }
  await p.sync()
  assert.equal(p.view.status, 'offline')
  for (const ms of [950, 999, 1001, 1800, 2800]) await press(p, t + ms)
  const again = await device(null, db)
  const expected = [
    [t, t + 950],
    [t + 999, t + 1001],
    [t + 1800, t + 2800],
  ]
  assert.deepEqual(timer(again).value.ranges, expected)
  assert.equal(again.view.data.sending[0].opId, original.results[0].opId)
  await again.sync()
  assert.equal(timer(again).rev, original.results[0].rev)
  await synced(again)
  assert.deepEqual(timer(again).value.ranges, expected)
  assert.equal(timer(again).value.since, null)
  await press(again, t + 3100)
  await duringReceipt(again, () => again.save(runId(again), null, timer(again).rev))
  await synced(again)
  const restored = await device(null, db)
  await synced(restored)
  assert.deepEqual(rows(restored), [])
  assert.equal(summarize(rows(restored), restored.view.owner, t, t + 5000, t + 5000).actual, 0)
})

test('another device editing the same timer invalidates the old receipt even with a stale tab', async () => {
  const db = key('device')
  const p = await device('timer-other', db)
  const phone = await device()
  await phone.login('timer-other@example.test', 'test-calendar-only')
  const t = p.now() - 5000
  await press(p, t)
  const stale = await device(null, db)
  await synced(p)
  await synced(phone)
  await press(phone, t + 2200)
  await synced(phone)
  await synced(p)
  await press(stale, t + 1200)
  await stale.sync()
  const conflict = stale.view.data.conflicts[runId(p)]
  assert.equal(conflict.reason, 'changed')
  assert.deepEqual(conflict.local.value.ranges, [[t, t + 1200]])
  assert.deepEqual(conflict.remote, timer(phone))
  assert.deepEqual(timer(stale), timer(phone))
  await synced(phone)
  assert.deepEqual(timer(phone).value.ranges, [[t, t + 2200]])
})

test('a delayed long poll cannot restart a timer paused by a newer write', async (ctx) => {
  const db = key('device')
  const p = await device('timer-poll', db)
  const t = p.now() - 5000
  await press(p, t)
  await press(p, t + 900)
  await synced(p)
  const tab = await device(null, db)
  const started = Promise.withResolvers()
  const resume = Promise.withResolvers()
  const received = Promise.withResolvers()
  const release = Promise.withResolvers()
  const request = globalThis.fetch
  ctx.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!JSON.parse(init.body).wait) return request(url, init)
    started.resolve()
    // The service also wakes on unrelated writes from parallel test files.
    await resume.promise
    const poll = await request(url, init)
    received.resolve(await poll.clone().json())
    await release.promise
    return poll
  })
  const polling = tab.sync(true)
  try {
    await started.promise
    await press(p, t + 1100)
    await synced(p)
    resume.resolve()
    const earlier = await received.promise
    assert.equal(earlier.changes.find((r) => r.id === runId(p)).value.since, t + 1100)
    await press(p, t + 2500)
    await synced(p)
  } finally {
    resume.resolve()
    release.resolve()
    await polling
  }
  assert.deepEqual(timer(tab), timer(p))
  assert.deepEqual(timer(tab).value.ranges, [
    [t, t + 900],
    [t + 1100, t + 2500],
  ])
  assert.equal(timer(tab).value.since, null)
  await synced(tab)
})
