import test from 'node:test'
import assert from 'node:assert/strict'
import { Planner } from './planner.ts'
import { startTimer, toggleTimer, finishTimer } from '../../src/model.ts'

function device(initial = null) {
  const writes = []
  let raw = initial
  let fail = false
  const port = {
    async postMessage(message) {
      if (message.op === 'read') return raw
      assert.equal(message.op, 'write')
      if (fail) throw Error('disk full')
      await new Promise(resolve => setTimeout(resolve, 2))
      raw = message.value
      writes.push(JSON.parse(raw))
      return true
    },
  }
  return {
    writes,
    block(value) { fail = value },
    async boot() {
      const session = new Planner(port)
      await session.init()
      return session
    },
  }
}

test('first boot seeds only example data and a deliberately empty calendar stays empty', async () => {
  const host = device()
  const app = await host.boot()
  assert.equal(app.view.status, 'local')
  assert.equal(app.view.session, null)
  assert.equal(host.writes.length, 1)
  assert.equal(host.writes[0].rows.length, 4)
  for (const row of host.writes[0].rows) {
    assert.equal(row.owner, 'local')
    await app.save(row.id, null, row.rev)
  }
  const reopened = await host.boot()
  assert.deepEqual(reopened.view.data.cache, {})
  assert.equal(host.writes.length, 5)
})

test('unknown snapshots and read failures are never overwritten by examples or later edits', async () => {
  for (const raw of ['{', '{"version":2,"rows":[]}', '{"version":1,"rows":[{"owner":"other"}]}']) {
    const host = device(raw)
    const app = await host.boot()
    assert.equal(app.view.status, 'storage')
    await assert.rejects(app.save('demo', startTimer()), /storage/)
    assert.equal(host.writes.length, 0)
  }
  const app = new Planner({ postMessage() { throw Error('cannot open') } })
  await app.init()
  assert.equal(app.view.status, 'storage')
  await assert.rejects(app.save('demo', startTimer()), /storage/)
})

test('atomic write acknowledgement precedes publication and a failed save can be retried', async () => {
  const host = device()
  const app = await host.boot()
  const task = { kind:'task', cat:'life', title:'Read', duration:15 }
  host.block(true)
  await assert.rejects(app.save('demo', task), /storage/)
  assert.equal(app.view.data.cache.demo, undefined)
  host.block(false)
  const saved = app.save('demo', task)
  assert.equal(app.view.data.cache.demo, undefined)
  await saved
  assert.equal(app.view.status, 'local')
  await assert.rejects(app.save('demo', { ...task, title:'stale' }, 99), /stale/)
  assert.equal((await host.boot()).view.data.cache.demo.value.title, 'Read')
})

test('rapid review edits serialize with a paused timer, then resume with two ranges', async () => {
  const host = device()
  const app = await host.boot()
  const first = startTimer(undefined, 1_000)
  await app.save('clock', first)
  await assert.rejects(app.save('duplicate', first), /timer/)
  const paused = toggleTimer(first, 3_000)
  await Promise.all([
    app.save('clock', paused, 1),
    ...['A','AB','ABC'].map(note => app.save('review', { kind:'journal', day:'2026-03-01', note })),
  ])
  const reopened = await host.boot()
  assert.equal(reopened.view.data.cache.review.value.note, 'ABC')
  const clock = reopened.view.data.cache.clock
  assert.deepEqual(clock.value, paused)
  const resumed = toggleTimer(clock.value, 7_000)
  await reopened.save('clock', resumed, clock.rev)
  const log = finishTimer(resumed, 'Focus', 'work', undefined, false, 10_000)
  await reopened.save('clock', log, clock.rev + 1)
  const result = (await host.boot()).view.data.cache.clock.value
  assert.deepEqual(result.ranges, [[1000,3000],[7000,10000]])
  assert.equal(result.kind, 'log')
})
