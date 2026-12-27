import test from 'node:test'
import assert from 'node:assert/strict'
import 'fake-indexeddb/auto'
import {
  startTimer,
  unassignedTimer,
  dayMinutes,
  timerBox,
  toggleTimer,
  finishTimer,
  elapsed,
  activityDuration,
  stopwatchText,
  timerText,
  daily,
  iso,
  clock,
  offset,
  slotDraft,
  timeAt,
  blocksFor,
  blockIds,
  blockDuration,
  displayBlocks,
  laneEnd,
  MINUTE,
  HOUR,
  key,
  suggestedPlans,
  holes,
} from '../src/model.ts'
import { serverTarget, invitationCode } from '../src/serverLink.ts'
import { Planner, partnerPresence, viewRows } from '../src/sync.ts'
const day = '2026-12-23',
  user = 'me',
  origin = process.env.QA_ORIGIN
const at = (t) => timeAt(day, t)
const plan = { kind: 'plan', title: '晨读', cat: 'study', start: at('09:00'), end: at('10:00') }
const row = (value, id = 'base', owner = user) => ({ id, owner, rev: 0, value })
const entry = row(plan)
const m = MINUTE

function projected(items, now, date = day, who = user) {
  return displayBlocks(blocksFor(items, who, date, now, true, 80), 80)
}

test('a linked timer occupies one lane up to the plan end, but bills only real time', () => {
  const evening = row({ ...plan, start: at('22:45'), end: at(1440) })
  const live = row(startTimer(evening, at('22:51')), 'live')
  const now = at('22:57')
  const rows = [evening, live]
  const [card, extra] = projected(rows, now)
  assert.equal(extra, undefined)
  assert.equal(card.count, 1)
  assert.equal(card.end, now)
  assert.equal(laneEnd(card), at(1440))
  assert.equal(card.timerPlan.entry, evening)
  assert.equal(card.timerPlan.start, at('22:45'))
  assert.equal(blockDuration(card), 6 * m)
  assert.equal(daily(rows, user, day, now).actual, 6 * m)
  assert.equal(daily(rows, user, day, now).planned, 75 * m)
  assert.deepEqual(blockIds([card]).sort(), ['base-0', 'live-0'])
  const other = row({ ...plan, start: at('23:15'), end: at('23:40') }, 'another')
  assert.deepEqual(projected([...rows, other], now).map((c) => c.count), [2, 2])
})

test('an early start connects exactly at the scheduled boundary and detaches on unlink', () => {
  const timer = row(startTimer(entry, at('08:45')), 'clock')
  const rows = [timer, entry]
  assert.equal(projected(rows, at('08:55')).length, 2)
  for (const t of [at('09:00'), at('09:25'), at('10:00'), at('10:09')]) {
    const cards = projected(rows, t)
    assert.equal(cards.length, 1)
    assert.equal(cards[0].end, t)
    assert.equal(laneEnd(cards[0]), Math.max(t, plan.end))
  }
  for (const value of [{ ...timer.value, planId: undefined }, { ...timer.value, planId: 'other' }]) {
    assert.equal(projected([entry, row(value, 'timer')], at('09:20')).length, 2)
  }
  const saved = finishTimer(timer.value, plan.title, plan.cat, entry.id, false, at('09:20'))
  const logs = [entry, row(saved, 'saved')]
  assert.equal(projected(logs, at('09:21')).length, 2)
  assert.equal(blocksFor(logs, user, day, at('09:21'), false, 80).length, 1)
})

test('a saved near-match folds the original plan without extending or rewriting the actual ranges', () => {
  const target = row({ ...plan, title: '修回', start: at('09:20'), end: at('12:05') })
  const ranges = [[at('09:18'), at('10:03')], [at('10:05'), at('12:01')]]
  const paused = { ...startTimer(target, ranges[0][0]), ranges, since: null }
  const log = row(finishTimer(paused, '修回', plan.cat, target.id), 'saved')
  const rows = [target, log], snapshot = structuredClone(rows), now = at('12:03')
  for (const height of [60, 80, 108]) {
    const cards = displayBlocks(blocksFor(rows, user, day, now, true, height), height)
    assert.equal(cards.length, 1)
    const card = cards[0]
    assert.equal(card.entry.id, log.id)
    assert.equal(card.comparisonPlan.entry.id, target.id)
    assert.equal(card.timerPlan, undefined)
    assert.equal(card.count, 1)
    assert.equal(card.start, at('09:18'))
    assert.equal(laneEnd(card), at('12:01'))
    assert.equal(blockDuration(card), 161 * m)
    assert.deepEqual(card.parts.map((p) => [p.start, p.end]), ranges)
    const hidden = displayBlocks(blocksFor(rows, user, day, now, false, height), height)
    assert.equal(hidden.length, 1)
    assert.equal(hidden[0].comparisonPlan, undefined)
  }
  const report = daily(rows, user, day, now)
  assert.equal(report.actual, 161 * m)
  assert.equal(report.planned, 165 * m)
  assert.equal(report.unplanned, 0)
  assert.deepEqual(rows, snapshot)
})

test('comparison uses only visible explicitly linked, non-overlapping work by one person', () => {
  const log = (id, start, end, owner = user) => row({
    kind: 'log', planId: entry.id, title: plan.title, cat: plan.cat, ranges: [[at(start), at(end)]],
  }, id, owner)
  const first = log('first', '09:00', '09:30')
  const separate = log('separate', '09:35', '09:53')
  const now = at('12:00')
  const cards = projected([entry, first, separate], now)
  assert.deepEqual(cards.map((b) => b.entry.id), ['first', 'separate'])
  assert.ok(cards.every((b) => b.comparisonPlan?.entry.id === entry.id))
  const overlapping = log('dup', '09:05', '09:35')
  assert.equal(projected([first, entry, overlapping], now).length, 3)
  const full = log('full', '09:00', '10:00')
  for (const planId of [undefined, 'other'])
    assert.equal(projected([entry, row({ ...full.value, planId }, 'other-log')], now).length, 2)
  assert.equal(projected([row({ ...plan, skipped: true }), full], now).length, 2)
  assert.equal(projected([entry, log('detached', '08:00', '09:00')], now).length, 2)
  const hidden = row({ ...full.value, hidden: true }, 'hidden')
  assert.equal(projected([entry, hidden], now)[0].entry.id, entry.id)
  const shared = row({ ...plan, guest: 'peer', answer: 'accepted' })
  const peer = log('peer-log', '09:30', '10:00', 'peer')
  assert.equal(projected([shared, full, peer], now, day, 'peer').length, 2)
  const list = calendarData([shared, first, peer], user, day, 'day', now, display).byDay.get(day)
  assert.equal(agendaItems(list).length, 3)
})

test('coverage is local to each day and a resumed timer keeps its own live remainder', () => {
  const next = offset(day, 1), now = timeAt(next, 120)
  const night = row({ ...plan, start: at(1380), end: timeAt(next, 60) })
  const actual = row({ kind: 'log', planId: night.id, title: plan.title, cat: plan.cat,
    ranges: [[at(1382), timeAt(next, 4)]] }, 'saved')
  assert.equal(projected([night, actual], now).length, 1)
  assert.equal(projected([night, actual], now, next).length, 2)
  const live = row(startTimer(night, at(1435)), 'new')
  const ended = row({ ...actual.value, ranges: [[at(1382), at(1434)]] }, 'previous')
  const cards = projected([night, live, ended], at(1437))
  assert.equal(cards.length, 2)
  assert.equal(cards[0].comparisonPlan, undefined)
  assert.equal(cards[1].timerPlan.entry.id, night.id)
})

test('pause, long resume and midnight preserve the original segments and only one tail', () => {
  const paused = toggleTimer(startTimer(entry, at('09:00')), at('09:10'))
  const pausedRow = row(paused, 'paused')
  assert.equal(projected([entry, pausedRow], at('09:22'))[0].end, at('09:10'))
  const live = row(toggleTimer(paused, at('09:35')), 'live')
  const spans = projected([entry, live], at('09:40'))
  assert.equal(spans.length, 2)
  assert.equal(spans[0].timerPlan, undefined)
  assert.equal(spans[1].timerPlan.entry.id, entry.id)
  assert.equal(daily([entry, live], user, day, at('09:40')).actual, 15 * m)
  const tomorrow = offset(day, 1)
  const night = row({ ...plan, start: at(1390), end: timeAt(tomorrow, 70) })
  const overnight = row(startTimer(night, at(1410)), 'night')
  const next = timeAt(tomorrow, 12)
  const after = projected([night, overnight], next, tomorrow)
  assert.equal(laneEnd(projected([night, overnight], next)[0]), at(1440))
  assert.equal(after.length, 1)
  assert.equal(blockDuration(after[0]), 12 * m)
  assert.equal(laneEnd(after[0]), night.value.end)
})

test('timer captions never extend past now, including at midnight and after a pause', () => {
  for (const px of [60, 80, 108]) {
    const unit = px / 60
    for (const [now, length] of [
      [at('00:00') + 1000, 1000],
      [at('00:01'), 16 * m],
      [at('10:16'), 16 * m],
      [at('10:35'), 35 * m],
      [at('23:59') + 59000, 83 * m],
    ]) {
      const live = startTimer(undefined, now - length)
      for (const value of [live, toggleTimer(live, now)]) {
        const rows = [row(value)]
        const blocks = blocksFor(rows, user, day, now, true, px)
        const { style, running } = timerBox(blocks[0], blocks, day, now, unit)
        const line = dayMinutes(now, day) * unit
        assert.equal(running, value === live)
        assert.ok(style.top >= 0 && style.height >= 0)
        assert.ok(Math.abs(style.top + style.height - Math.max(0, line - 1)) < 0.001)
        assert.equal(daily(rows, user, day, now).actual, Math.min(length, now - at('00:00')))
      }
    }
  }
})

test('a short timer leaves both adjacent events in place', () => {
  for (const now of [plan.end + 2000, plan.end + 16 * m]) {
    const next = row({ ...plan, start: now, end: now + HOUR }, 'next')
    const current = row(startTimer(undefined, plan.end), 'current')
    const blocks = blocksFor([entry, current, next], user, day, now, true, 60)
    const { top, height } = timerBox(blocks[1], blocks, day, now, 1).style
    // The previous card ends 2px before its boundary. During the first
    // second there may be no drawable space between that gap and the line.
    assert.ok(top >= dayMinutes(plan.end, day) - 2)
    if (now === plan.end + 2000) assert.equal(height, 0)
    assert.ok(top + height < dayMinutes(next.value.start, day))
    assert.deepEqual(blocks.map((b) => b.count), [1, 1, 1])
  }
})

test('the personal stopwatch and minute-only readouts never round up or wrap at midnight', () => {
  for (const [ms, dial, calendar] of [
    [0, '00:00:00', '00:00'],
    [59999, '00:00:59', '00:00'],
    [60000, '00:01:00', '00:01'],
    [25 * HOUR + 8 * m + 3042, '25:08:03', '25:08'],
  ]) {
    assert.equal(stopwatchText(ms), dial)
    assert.equal(timerText(ms), calendar)
  }
})

test('avatar durations label completed seconds, minutes and unbounded hours', () => {
  for (const [ms, text] of [
    [0, '0秒'],
    [42999, '42秒'],
    [59999, '59秒'],
    [60000, '1分00秒'],
    [3 * m + 42000, '3分42秒'],
    [HOUR - 1, '59分59秒'],
    [HOUR, '1小时00分00秒'],
    [3 * HOUR + 42 * m + 5099, '3小时42分05秒'],
    [123 * HOUR + 2 * m + 9999, '123小时02分09秒'],
  ]) assert.equal(activityDuration(ms), text)
})

test('free timing uses real time even while viewing tomorrow, no planned minutes', () => {
  const start = at('20:00'),
    stop = start + 10 * m
  const timer = startTimer(undefined, start)
  for (const hidden of [true, false]) {
    const log = finishTimer(timer, '阅读', 'study', undefined, hidden, stop)
    assert.deepEqual(log.ranges, [[start, stop]])
    assert.equal(clock(log.ranges[0][0]), '20:00')
    const report = daily([row(log)], user, day, stop)
    assert.equal(report.actual, 10 * m)
    assert.equal(report.planned, 0)
    assert.equal(report.unplanned, 10 * m)
    assert.equal(daily([row(log)], user, offset(day, 1), stop).actual, 0)
    assert.equal(blocksFor([row(log)], user, day, stop, true, 72).length, hidden ? 0 : 1)
  }
})
test('linked 10 + 5 equals 15 minutes, unchanged original plan', () => {
  const first = finishTimer(
    startTimer(entry, at('20:00')),
    '晨读',
    'study',
    entry.id,
    false,
    at('20:10'),
  )
  const second = finishTimer(
    startTimer(entry, at('21:00')),
    '晨读',
    'study',
    entry.id,
    false,
    at('21:05'),
  )
  const report = daily([entry, row(first, 'one'), row(second, 'two')], user, day, at('22:00'))
  assert.equal(report.actual, 15 * m)
  assert.equal(report.planned, HOUR)
  assert.equal(report.unplanned, 0)
  assert.equal(clock(first.ranges[0][0]), '20:00')
  assert.equal(clock(plan.start), '09:00')
})
test('pause, restart after midnight, gaps and overlaps', () => {
  const t = at('23:50')
  const a = toggleTimer(startTimer(entry, t), t + 5 * m)
  const b = toggleTimer(a, t + 8 * m)
  const log = finishTimer(b, '晨读', 'study', entry.id, false, t + 18 * m)
  assert.equal(elapsed(log.ranges), 15 * m)
  assert.equal(daily([row(log)], user, day, t + 18 * m).actual, 7 * m)
  assert.equal(daily([row(log)], user, iso(t + 18 * m), t + 18 * m).actual, 8 * m)
  const report = daily([row(log), row(log, 'two')], user, day, t + 18 * m)
  assert.equal(report.overlap, 7 * m)
  assert.equal(report.actual, 7 * m)
  assert.deepEqual(holes(log.ranges, t, t + 18 * m, 1), [[t + 5 * m, t + 8 * m]])
  assert.equal(suggestedPlans([entry], user, log.ranges)[0].id, entry.id)
})
test('collision layout and free slots intersect both schedules', () => {
  const other = row({ ...plan, start: at('10:00'), end: at('11:00') }, 'b', 'b')
  const overlap = row({ ...plan, start: at('09:30') }, 'local2')
  const mine = blocksFor([entry, other, overlap], user, day, at('08:00'), true, 72)
  assert.equal(mine.length, 2)
  assert.deepEqual(
    mine.map((b) => b.lane),
    [0, 1],
  )
  const free = daily([entry, other, overlap], user, day, at('08:10')).free
  assert.deepEqual(free, [
    [at('08:15'), at('09:00')],
    [at('11:00'), at('23:00')],
  ])
})
const client = async (name = key('device')) => {
  const p = new Planner(name, origin, false)
  await p.init()
  return p
}
const all = (p) => viewRows(p.view.data, p.view.owner)
const get = (p, id) => all(p).find((r) => r.id === id)
test('restart waits for local timer writes and never renames linked plans or stored data', async () => {
  const name = key('device')
  const p = await client(name)
  const legacy = { ...startTimer(undefined, at('12:00')), title: '自由计时' }
  const write = p.save('timer1', legacy)
  await p.prepareForRestart()
  const again = await client(name)
  await write
  assert.equal(get(again, 'timer1').value.title, '计时')
  assert.deepEqual(again.view.data.cache.timer1.value, legacy)
  assert.equal(unassignedTimer({ ...legacy, planId: 'myplan' }), false)
  assert.equal(unassignedTimer({ ...legacy, title: '晨读' }), false)
  p.publish({ status: 'storage' })
  await assert.rejects(p.prepareForRestart(), /storage/)
})
const signup = async (p, name) => p.login(name + '@example.test', 'test-calendar-only', name)
const sync = async (p) => {
  await p.sync()
  assert.equal(p.view.status, 'online', p.view.issue)
}
const pairedSession = {
  account: { id: user, displayName: 'Me' },
  partner: { id: 'peer', displayName: 'Peer', online: false },
  pairId: 'pair', sessionToken: 'token',
}
const peerPhoto = { ...pairedSession.partner, avatarId: 'photo-one', avatar: 'data:image/webp;base64,AQ==' }
function exchangeWith(partner) {
  return Response.json({
    ...pairedSession, partner, changes: [], cursor: 1, results: [], reset: false,
    time: Date.now(), waitMs: 0,
  })
}
test('a delayed avatar save cannot erase a partner photo received by a long poll', async (t) => {
  const db = key('device')
  const p = await client(db)
  await p.useSession(pairedSession)
  const upload = Promise.withResolvers()
  const own = { ...pairedSession.account, avatarId: 'photo-me', avatar: 'data:image/webp;base64,Ag==' }
  t.mock.method(globalThis, 'fetch', async (url) =>
    url.endsWith('/auth/avatar') ? upload.promise : exchangeWith(peerPhoto),
  )
  const saving = p.setAvatar('jpeg', '')
  await p.sync(true)
  assert.equal(p.view.session.partner.avatar, peerPhoto.avatar)
  upload.resolve(Response.json({ ...pairedSession, account: own }))
  await saving
  assert.deepEqual(p.view.session.account, own)
  assert.equal(p.view.session.partner.avatar, peerPhoto.avatar)
  assert.equal((await client(db)).view.session.partner.avatar, peerPhoto.avatar)
})
test('an older tab cannot persist a stale partner photo over a newer one', async (t) => {
  const db = key('device')
  const first = await client(db)
  await first.useSession(pairedSession)
  const second = await client(db)
  const delayed = Promise.withResolvers()
  let count = 0
  t.mock.method(globalThis, 'fetch', async () => ++count === 1 ? delayed.promise : exchangeWith(peerPhoto))
  const poll = first.sync(true)
  await sync(second)
  delayed.resolve(exchangeWith({ ...pairedSession.partner, online: true }))
  await poll
  assert.equal((await client(db)).view.session.partner.avatar, peerPhoto.avatar)
  assert.equal(first.view.session.partner.avatar, peerPhoto.avatar)
})
test('a delayed rename cannot restore a removed photo, and cached replies retain the image', async (t) => {
  const db = key('device')
  const p = await client(db)
  const initial = { ...pairedSession, partner: peerPhoto }
  await p.useSession(initial)
  const rename = Promise.withResolvers()
  let removed = false
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.endsWith('/auth/name')) return rename.promise
    assert.deepEqual(JSON.parse(options.body).avatars, [peerPhoto.avatarId])
    return exchangeWith(removed ? pairedSession.partner : { ...pairedSession.partner, avatarId: peerPhoto.avatarId })
  })
  await sync(p)
  assert.equal(p.view.session.partner.avatar, peerPhoto.avatar)
  const saving = p.setName('New')
  removed = true
  await sync(p)
  assert.equal(p.view.session.partner.avatarId, undefined)
  rename.resolve(Response.json({ ...initial, account: { ...initial.account, displayName: 'New' } }))
  await saving
  assert.equal(p.view.session.account.displayName, 'New')
  assert.equal(p.view.session.partner.avatar, undefined)
  assert.equal((await client(db)).view.session.partner.avatarId, undefined)
})
// auto=false leaves the tabs sharing only IndexedDB, without BroadcastChannel.
async function profileTabs(t, session = pairedSession) {
  const db = key('device')
  const a = await client(db)
  await a.useSession(session)
  const b = await client(db)
  const responses = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!responses.length) throw Error('offline')
    const response = responses.shift()
    const profile = await (typeof response === 'function' ? response(url, JSON.parse(options.body)) : response)
    return Response.json({
      changes: [], cursor: 1, results: [], reset: false, time: Date.now(), waitMs: 0,
      ...profile,
    })
  })
  return { a, b, responses, reopen: () => client(db) }
}
const bothPhotos = {
  ...pairedSession,
  account: { ...pairedSession.account, avatarId: 'photo-me', avatar: 'data:image/webp;base64,Ag==' },
  partner: peerPhoto,
}
test('a deletion seen only as a newer empty snapshot defeats an older photo offline', { timeout: 3000 }, async (t) => {
  const { a, b, responses, reopen } = await profileTabs(t, { ...pairedSession, profileRev: 1 })
  const old = Promise.withResolvers()
  const started = Promise.withResolvers()
  responses.push((url, body) => {
    started.resolve({ url, body })
    return old.promise
  }, { ...pairedSession, profileRev: 3 })
  const pending = a.sync(true)
  const { url, body } = await started.promise
  assert.match(url, /\/changes$/)
  assert.equal(body.profileRev, 1)
  assert.deepEqual(body.avatars, [])
  await sync(b)
  t.mock.getter(globalThis, 'navigator', () => ({ onLine: false }))
  old.resolve({ ...pairedSession, partner: peerPhoto, profileRev: 2 })
  await pending
  for (const tab of [a, b, await reopen()]) {
    assert.equal(tab.view.session.partner.avatar, undefined)
    assert.equal(tab.view.session.profileRev, 3)
  }
})
test('a newer rename receipt supersedes an intervening poll and confirms partner deletion offline', { timeout: 3000 }, async (t) => {
  const { a, b, responses, reopen } = await profileTabs(t, { ...pairedSession, profileRev: 1 })
  const poll = Promise.withResolvers()
  const rename = Promise.withResolvers()
  const polling = Promise.withResolvers()
  const renaming = Promise.withResolvers()
  responses.push((url) => {
    polling.resolve(url)
    return poll.promise
  }, (url, body) => {
    renaming.resolve({ url, body })
    return rename.promise
  })
  const pending = a.sync(true)
  assert.match(await polling.promise, /\/changes$/)
  const saving = b.setName('C')
  const { url, body } = await renaming.promise
  assert.match(url, /\/auth\/name$/)
  assert.deepEqual(body, { name: 'C' })
  poll.resolve({ ...pairedSession, account: { ...pairedSession.account, displayName: 'B' },
    partner: peerPhoto, profileRev: 2 })
  await pending
  assert.equal(a.view.session.account.displayName, 'B')
  assert.equal(a.view.session.partner.avatarId, peerPhoto.avatarId)
  t.mock.getter(globalThis, 'navigator', () => ({ onLine: false }))
  rename.resolve({ ...pairedSession, account: { ...pairedSession.account, displayName: 'C' }, profileRev: 3 })
  await saving
  await a.sync()
  for (const tab of [a, b, await reopen()]) {
    assert.equal(tab.view.session.account.displayName, 'C')
    assert.equal(tab.view.session.partner.avatarId, undefined)
    assert.equal(tab.view.session.profileRev, 3)
  }
})
test('an obsolete or unversioned edit must not report success over a newer server snapshot', async (t) => {
  const { a, b, responses, reopen } = await profileTabs(t, { ...pairedSession, profileRev: 1 })
  const late = Promise.withResolvers()
  responses.push(late.promise, { ...pairedSession, profileRev: 3 }, bothPhotos)
  const saving = a.setName('B')
  await sync(b)
  late.resolve({ ...pairedSession, account: { ...pairedSession.account, displayName: 'B' }, profileRev: 2 })
  await assert.rejects(saving, /profile_changed/)
  await assert.rejects(a.setAvatar('jpeg', ''), /avatar_changed/)
  assert.equal(a.view.session.account.displayName, 'Me')
  assert.equal((await reopen()).view.session.account.avatar, undefined)
})
test('a rename superseded before local publication reports the conflict', { timeout: 3000 }, async (t) => {
  const { a, b, responses, reopen } = await profileTabs(t, { ...pairedSession, profileRev: 1 })
  const committed = Promise.withResolvers()
  const release = Promise.withResolvers()
  const write = a.vault.write.bind(a.vault)
  t.mock.method(a.vault, 'write', async (...args) => {
    const result = await write(...args)
    committed.resolve()
    await release.promise
    return result
  })
  const named = (displayName, profileRev) => ({
    ...pairedSession, account: { ...pairedSession.account, displayName }, profileRev,
  })
  responses.push(named('B', 2), named('C', 3))
  const saving = a.setName('B')
  await committed.promise
  await sync(b)
  release.resolve()
  await assert.rejects(saving, /profile_changed/)
  assert.equal(a.view.session.account.displayName, 'C')
  assert.equal((await reopen()).view.session.account.displayName, 'C')
})
test('an offline tab refreshes fields from a 1.1.1 session broadcast even without a new revision', { timeout: 3000 }, async (t) => {
  t.mock.getter(globalThis, 'navigator', () => ({ onLine: false }))
  for (const [profileRev, updatedRev] of [[undefined, undefined], [7, 7], [7, 8]]) {
    const db = key('device')
    const p = new Planner(db)
    t.after(() => p.channel.close())
    p.auto = false
    await p.useSession({ ...bothPhotos, profileRev })
    const old = await client(db)
    const channel = new BroadcastChannel(db)
    t.after(() => channel.close())
    const received = Promise.withResolvers()
    const unsubscribe = p.subscribe(() => received.resolve())
    // v1.1.1 spreads the avatar receipt over its session, then broadcasts.
    await old.vault.update('session', () => ({
      ...old.view.session,
      account: { ...pairedSession.account, displayName: 'Old tab' },
      ...(updatedRev === undefined ? {} : { profileRev: updatedRev }),
    }))
    channel.postMessage('session')
    await received.promise
    unsubscribe()
    assert.equal(p.view.session.account.avatarId, undefined)
    assert.equal(p.view.session.account.avatar, undefined)
    assert.equal(p.view.session.partner.avatar, peerPhoto.avatar)
    assert.equal(p.view.session.account.displayName, 'Old tab')
    assert.equal(p.view.session.profileRev, updatedRev)
    assert.equal((await client(db)).view.session.account.avatar, undefined)
  }
})
test('a legacy tab writing a lower profile revision cannot undo deletion or unlink', async (t) => {
  const solo = { ...pairedSession, partner: null, pairId: 'solo', profileRev: 4 }
  const { a, b, reopen } = await profileTabs(t, solo)
  await b.useSession({ ...bothPhotos, profileRev: 2 })
  t.mock.getter(globalThis, 'navigator', () => ({ onLine: false }))
  await a.sync()
  assert.deepEqual(a.view.session, solo)
  assert.deepEqual((await reopen()).view.session, solo)
})
test('a cached photo is resolved against the request even if another tab changed the cache', async (t) => {
  const { a, b, responses, reopen } = await profileTabs(t, { ...bothPhotos, profileRev: 1 })
  const late = Promise.withResolvers()
  responses.push(late.promise, { ...bothPhotos, partner: { ...peerPhoto, displayName: 'Other' }, profileRev: 2 })
  const pending = a.sync(true)
  await sync(b)
  late.resolve({
    ...pairedSession, profileRev: 3,
    account: { ...pairedSession.account, avatarId: bothPhotos.account.avatarId },
    partner: { ...pairedSession.partner, avatarId: peerPhoto.avatarId, displayName: 'Newest' },
  })
  await pending
  const { session } = (await reopen()).view
  assert.equal(session.account.avatar, bothPhotos.account.avatar)
  assert.equal(session.partner.avatar, peerPhoto.avatar)
  assert.equal(session.partner.displayName, 'Newest')
})
for (const source of ['poll', 'upload']) {
  test('empty → photo → empty survives a late ' + source + ' and offline restart', async (t) => {
    const { a, b, responses, reopen } = await profileTabs(t)
    const late = Promise.withResolvers()
    responses.push(late.promise, bothPhotos, pairedSession)
    const pending = source === 'poll' ? a.sync(true) : a.setAvatar('jpeg', '')
    await sync(b)
    assert.equal(b.view.session.partner.avatarId, peerPhoto.avatarId)
    await sync(b)
    late.resolve(bothPhotos)
    if (source === 'upload') await assert.rejects(pending, /avatar_changed/)
    else await pending
    for (const tab of [a, b, await reopen()]) {
      await tab.sync()
      assert.equal(tab.view.status, 'offline')
      assert.equal(tab.view.session.partner.avatar, undefined)
      assert.equal(tab.view.session.account.avatarId, undefined)
    }
  })
}
test('a late poll keeps a concurrent rename but applies a new partner photo', async (t) => {
  const { a, b, responses, reopen } = await profileTabs(t)
  const late = Promise.withResolvers()
  responses.push(late.promise, { ...pairedSession, account: { ...pairedSession.account, displayName: 'New' } })
  const pending = a.sync(true)
  await b.setName('New')
  late.resolve({ ...pairedSession, partner: peerPhoto })
  await pending
  for (const tab of [a, await reopen()]) {
    assert.equal(tab.view.session.account.displayName, 'New')
    assert.equal(tab.view.session.partner.avatar, peerPhoto.avatar)
  }
})
test('explicit removal wins even if the upload was never observed locally', async (t) => {
  const { a, b, responses, reopen } = await profileTabs(t)
  const late = Promise.withResolvers()
  responses.push(late.promise, pairedSession)
  const pending = a.setAvatar('jpeg', '')
  await b.setAvatar(null, bothPhotos.account.avatarId)
  late.resolve({ ...pairedSession, account: bothPhotos.account })
  await assert.rejects(pending, /avatar_changed/)
  assert.equal(a.view.session.account.avatarId, undefined)
  assert.equal((await reopen()).view.session.account.avatar, undefined)
})
test('an unchanged tab still repairs a stale persisted snapshot', async (t) => {
  const { a, responses, reopen } = await profileTabs(t)
  await a.vault.update('session', () => bothPhotos)
  responses.push(pairedSession)
  await sync(a)
  const saved = (await reopen()).view.session
  assert.equal(saved.account.avatar, undefined)
  assert.equal(saved.partner.avatarId, undefined)
})
test('offline tabs pick up local deletions and unlink without BroadcastChannel', async (t) => {
  const { a, b, responses } = await profileTabs(t, bothPhotos)
  responses.push(pairedSession, { ...pairedSession, pairId: 'solo', partner: null })
  await b.setAvatar(null, bothPhotos.account.avatarId)
  t.mock.getter(globalThis, 'navigator', () => ({ onLine: false }))
  await a.sync()
  assert.equal(a.view.status, 'offline')
  assert.equal(a.view.session.partner.avatar, undefined)
  assert.equal(a.view.session.account.avatar, undefined)
  await b.changePair()
  await a.sync()
  assert.equal(a.view.session.partner, null)
  assert.equal(a.view.session.pairId, 'solo')
})
test('a rename response can confirm both photos removed before going offline', async (t) => {
  const { a, responses, reopen } = await profileTabs(t, bothPhotos)
  responses.push({ ...pairedSession, account: { ...pairedSession.account, displayName: 'New' } })
  await a.setName('New')
  await a.sync()
  assert.equal(a.view.status, 'offline')
  for (const tab of [a, await reopen()]) {
    assert.equal(tab.view.session.account.avatar, undefined)
    assert.equal(tab.view.session.partner.avatarId, undefined)
  }
})
for (const source of ['rename', 'leave']) {
  test('unlink via ' + source + ' survives an old poll without BroadcastChannel', async (t) => {
    const initial = { ...bothPhotos, profileRev: 2 }
    const { a, b, responses, reopen } = await profileTabs(t, initial)
    const former = { owner: 'peer', id: 'shared', rev: 1, value: plan }
    responses.push({ ...initial, changes: [former] })
    await sync(b)
    const late = Promise.withResolvers()
    responses.push(late.promise, { ...pairedSession, pairId: 'solo', partner: null, profileRev: 3 })
    const pending = a.sync(true)
    if (source === 'leave') await b.changePair()
    else await b.setName('Me')
    assert.equal(b.view.session.partner, null)
    assert.equal(get(b, 'shared'), undefined)
    late.resolve({ ...initial, cursor: 2, changes: [{ ...former, rev: 2 }] })
    await pending
    for (const tab of [a, b, await reopen()]) {
      await tab.sync()
      assert.equal(tab.view.status, 'offline')
      assert.equal(tab.view.session.pairId, 'solo')
      assert.equal(tab.view.session.partner, null)
      assert.equal(tab.view.data.partner, '')
      assert.equal(get(tab, 'shared'), undefined)
    }
  })
}
test('a hidden tray stays online, a hidden browser does not, and pokes wait for a visible window', async () => {
  const a = await client(),
    b = await client()
  await signup(a, 'trayonline')
  await signup(b, 'peeronline')
  await a.invitation('')
  await b.changePair(a.view.invite.code)
  const page = { visibilityState: 'hidden' }
  globalThis.document = page
  try {
    await sync(a)
    await sync(b)
    assert.equal(partnerPresence(b.view, b.now()), 'offline')
    a.setResident(true)
    await sync(a)
    await sync(b)
    assert.equal(partnerPresence(b.view, b.now()), 'online')
    assert.equal(partnerPresence(b.view, b.now() + 30000), 'unknown')
    assert.equal(partnerPresence({ ...b.view, status: 'offline' }, b.now()), 'unknown')
    await b.room('poke')
    await sync(a)
    assert.equal(a.view.notice, '')
    assert.equal(a.pendingNudge, '')
    page.visibilityState = 'visible'
    await sync(a)
    assert.match(a.view.notice, /拍了拍你/)
    assert.notEqual(a.pendingNudge, '')
    await sync(a)
    assert.equal(a.pendingNudge, '')
  } finally {
    delete globalThis.document
  }
})
test('two accounts and a second device can sync independently, retry and resolve', async () => {
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/)
  const a = await client('desktop'),
    b = await client('partner')
  await signup(a, 'one')
  await signup(b, 'two')
  await a.invitation('')
  const code = a.view.invite.code
  const preview = await b.api('invites/preview', { code })
  assert.equal(preview.inviter, 'one')
  await b.changePair(code)
  await sync(a)
  await sync(b)
  assert.equal(a.view.session.partner.id, b.view.owner)
  assert.equal(b.view.session.partner.id, a.view.owner)
  await a.save('p01', plan)
  await sync(a)
  await sync(b)
  assert.equal(get(b, 'p01').owner, a.view.owner)
  await assert.rejects(b.save('p01', null), /read-only/)
  await a.save('p01', { ...plan, start: at('08:45') })
  await sync(a)
  await sync(b)
  assert.equal(get(b, 'p01').value.start, at('08:45'))
  assert.deepEqual(b.view.data.conflicts, {})
  await a.save('p02', plan)
  await a.save('p02', { ...plan, title: '离线修改' })
  await a.save('p03', plan)
  const timer = startTimer(entry, at('20:00'))
  await a.save('active', timer)
  const reloaded = await client('desktop')
  assert.equal(
    elapsed(
      finishTimer(get(reloaded, 'active').value, '阅读', 'study', undefined, false, at('20:10')).ranges,
    ),
    600000,
  )
  assert.equal(Object.keys(reloaded.view.data.pending).length, 3)
  await b.save('b01', plan)
  await sync(b)
  await sync(reloaded)
  await sync(b)
  assert.equal(get(b, 'p02').value.title, '离线修改')
  assert.equal(get(reloaded, 'b01').owner, b.view.owner)
  assert.ok(get(b, 'p03'))
  const phone = await client('phone')
  await phone.login('one@example.test', 'test-calendar-only')
  await sync(phone)
  await reloaded.save('p03', { ...plan, title: '桌面版' })
  await phone.save('p03', { ...plan, title: '手机版' })
  await sync(reloaded)
  await sync(phone)
  assert.equal(phone.view.data.conflicts.p03.remote.value.title, '桌面版')
  assert.equal(phone.view.data.conflicts.p03.local.value.title, '手机版')
  await phone.resolve('p03', 'local')
  await sync(phone)
  await sync(reloaded)
  assert.equal(get(reloaded, 'p03').value.title, '手机版')
  await reloaded.save('p03', null)
  await sync(reloaded)
  await sync(phone)
  await sync(b)
  assert.equal(get(b, 'p03'), undefined)
  const journalId = 'journal-' + phone.view.owner + '-' + day
  await phone.save(journalId, { kind: 'journal', day, note: 'private' })
  await sync(phone)
  await sync(b)
  assert.equal(get(b, journalId), undefined)
  const both = { ...plan, guest: b.view.owner, answer: 'pending' }
  await phone.save('joint', both)
  await sync(phone)
  await sync(b)
  await b.save('joint', { ...both, answer: 'accepted' }, get(b, 'joint').rev, true)
  await sync(b)
  await sync(phone)
  assert.equal(get(phone, 'joint').value.answer, 'accepted')
  await phone.room('poke', {})
  await sync(b)
  assert.match(b.view.notice, /one/)
  await b.logout()
  assert.equal(all(b).length, 0)
  await b.login('two@example.test', 'test-calendar-only')
  await sync(b)
  assert.equal(get(b, 'p02').owner, phone.view.owner)
})
test('reactions survive a lost receipt, a later edit, reload and concurrent changes', async () => {
  const slot = key('reaction-client')
  const a = await client(), b = await client(slot), phone = await client()
  await signup(a, 'event-owner')
  await signup(b, 'event-reader')
  await a.invitation('')
  await b.changePair(a.view.invite.code)
  await a.save('react-to-me', plan)
  await sync(a)
  await sync(b)
  await phone.login('event-reader@example.test', 'test-calendar-only')
  await sync(phone)
  const event = get(b, 'react-to-me')
  const read = (p) => p.view.data.reactions?.rows[event.id]
  const before = structuredClone(get(a, event.id))
  await assert.rejects(a.react(before, '👍'), /stale/)
  await b.react(event, '🩷')
  const send = b.room.bind(b)
  b.room = async (...args) => {
    await send(...args)
    await b.react(event, '✔️')
    throw Error('offline')
  }
  await b.sync()
  assert.equal(b.view.status, 'offline')
  await sync(a)
  assert.equal(read(a).emoji, '🩷')
  const reload = await client(slot)
  assert.equal(reload.view.data.reactions.sending[0].emoji, '🩷')
  assert.equal(reload.view.data.reactions.pending[event.id].emoji, '✔️')
  await reload.sync()
  assert.equal(reload.view.status, 'pending')
  await sync(reload)
  await sync(a)
  assert.equal(read(a).emoji, '✔️')
  assert.equal(read(a).actor, b.view.owner)
  assert.equal(read(a).rev, 2)
  assert.deepEqual(get(a, event.id), before)
  assert.deepEqual(get(reload, event.id), event)
  await phone.react(get(phone, event.id), '😂')
  await sync(phone)
  assert.match(phone.view.notice, /已更新/)
  assert.equal(read(phone).emoji, '✔️')
  assert.deepEqual(phone.view.data.conflicts, {})
  await phone.react(get(phone, event.id), null)
  await sync(phone)
  await sync(a)
  assert.equal(read(a).emoji, null)
  // Both edits queued offline, then another tap while the next RSVP is in flight.
  const joint = { ...plan, guest: phone.view.owner, answer: 'pending' }
  await a.save('react-invite', joint)
  await sync(a)
  await sync(phone)
  const invite = get(phone, 'react-invite')
  await phone.react(invite, '🤝')
  await phone.save(invite.id, { ...joint, answer: 'accepted' }, invite.rev, true)
  await sync(phone)
  await sync(a)
  assert.equal(get(a, invite.id).value.answer, 'accepted')
  assert.equal(a.view.data.reactions.rows[invite.id].emoji, '🤝')
  const accepted = get(phone, invite.id)
  await phone.save(invite.id, { ...joint, answer: 'declined' }, accepted.rev, true)
  const submit = phone.room.bind(phone)
  phone.room = async (...args) => {
    const result = await submit(...args)
    await phone.react(accepted, '😢')
    return result
  }
  await phone.sync()
  phone.room = submit
  await sync(phone)
  await sync(a)
  assert.equal(get(a, invite.id).value.answer, 'declined')
  assert.equal(a.view.data.reactions.rows[invite.id].emoji, '😢')
  await phone.react(event, '👍')
  await a.changePair()
  await phone.sync()
  assert.equal(phone.view.session.partner, null)
  assert.equal(phone.view.data.reactions, undefined)
  assert.equal(get(phone, event.id), undefined)
  await sync(phone)
  assert.deepEqual(phone.view.data.reactions.pending, {})
})

test('lost acknowledgement, edit while offline and reload preserve both changes', async () => {
  const slot = key('lost')
  const primary = await client(slot),
    phone = await client()
  await signup(primary, 'laptop')
  await phone.login('laptop@example.test', 'test-calendar-only')
  await primary.save('plan-lost', plan)
  const send = primary.room.bind(primary)
  primary.room = async (...args) => {
    await send(...args)
    throw Error('offline')
  }
  await primary.sync()
  assert.equal(primary.view.status, 'offline')
  await sync(phone)
  assert.equal(get(phone, 'plan-lost').value.title, '晨读')
  await phone.save('plan-lost', { ...plan, cat: 'work' })
  await sync(phone)
  await primary.save('plan-lost', { ...plan, title: '英语精读' })
  await primary.save('plan-offline', plan)
  const afterReload = await client(slot)
  assert.equal(afterReload.view.data.sending.length, 1)
  afterReload.origin = 'http://127.0.0.1:1'
  await afterReload.sync()
  assert.equal(afterReload.view.status, 'offline')
  afterReload.origin = origin
  await afterReload.sync()
  assert.equal(afterReload.view.status, 'pending')
  await sync(afterReload)
  await sync(phone)
  assert.deepEqual(afterReload.view.data.pending, {})
  assert.deepEqual(afterReload.view.data.conflicts, {})
  assert.deepEqual(get(phone, 'plan-lost').value, { ...plan, title: '英语精读', cat: 'work' })
  assert.equal(all(phone).length, 2)
})
test('edits during a field merge preserve the other device’s change', async () => {
  const a = await client(),
    b = await client()
  await signup(a, 'merge')
  await b.login('merge@example.test', 'test-calendar-only')
  await a.save('shared-id', plan)
  await sync(a)
  await sync(b)
  await b.save('shared-id', { ...plan, cat: 'rest' })
  await sync(b)
  await a.save('shared-id', { ...plan, title: '新的标题' })
  const post = a.room.bind(a)
  a.room = async (...args) => {
    const result = await post(...args)
    await a.save('shared-id', { ...plan, title: '再次编辑' })
    return result
  }
  await a.sync()
  a.room = post
  await sync(a)
  await sync(b)
  assert.deepEqual(get(b, 'shared-id').value, { ...plan, cat: 'rest', title: '再次编辑' })
})
test('independent offline timers recover as one active timer and one saved interval', async () => {
  const a = await client(),
    b = await client()
  await signup(a, 'timers')
  await b.login('timers@example.test', 'test-calendar-only')
  const live = startTimer(entry, at('09:00'))
  const paused = toggleTimer(startTimer(entry, at('11:00')), at('11:15'))
  await a.save('running-first', live)
  await b.save('running-next', paused)
  await sync(a)
  await sync(b)
  assert.equal(b.view.data.conflicts['running-next'].reason, 'timer')
  await b.resolve('running-next', 'copy')
  await sync(b)
  await sync(a)
  assert.equal(all(a).length, 2)
  assert.deepEqual(get(a, 'running-first').value, live)
  const saved = all(a).find((row) => row.value.kind === 'log')
  assert.deepEqual(saved.value.ranges, paused.ranges)
  assert.deepEqual(b.view.data.conflicts, {})
})
test('unlink purges a former partner from cache and preserves each personal calendar', async () => {
  const a = await client(),
    b = await client()
  await signup(a, 'solo-a')
  await signup(b, 'solo-b')
  await a.invitation('')
  await b.changePair(a.view.invite.code)
  await sync(a)
  await sync(b)
  await a.save('personal-a', plan)
  await b.save('personal-b', plan)
  await sync(a)
  await sync(b)
  await sync(a)
  assert.equal(all(a).length, 2)
  await b.changePair()
  await a.sync()
  await sync(a)
  await sync(b)
  assert.equal(a.view.invite, null)
  assert.equal(a.view.session.partner, null)
  assert.equal(b.view.session.partner, null)
  assert.deepEqual(
    all(a).map((r) => r.id),
    ['personal-a'],
  )
  assert.deepEqual(
    all(b).map((r) => r.id),
    ['personal-b'],
  )
})
test('selected plan remains available on a different day, including a timer across midnight', () => {
  const t = timeAt(offset(day, 2), '21:20')
  assert.deepEqual(suggestedPlans([entry], user, [[t, t + m]], entry.id), [entry])
  assert.equal(timeAt(day, '10:59:35') - at('10:59'), 35000)
})
import { convert, importItems, readBackup, backupRows, migrationOptions } from '../src/legacy.ts'
import { compactLanes, extractCode, laneWidthBucket } from '../src/model.ts'
test('legacy migration separates actual, planned, tasks and journal and never duplicates a second import', async () => {
  const p = await client(),
    day = '2026-12-24'
  const old = {
    events: [
      {
        id: 'p1',
        title: '听力',
        start: '11:00',
        end: '12:00',
        date: day,
        actualStart: '11:10',
        actualSeconds: 600,
        status: 'logged',
        cat: 'study',
      },
      { id: 'p2', title: '散步', owner: 'partner', start: '10:00', end: '10:30', date: day },
    ],
    activeDate: day,
    dailyJournal: '复习完毕',
    inbox: [{ title: '复习', dur: 15 }],
  }
  const choices = convert(old)
  assert.equal(choices.length, 5)
  const selected = choices.filter((x) => !x.partner)
  assert.equal(await importItems(p, selected), 4)
  assert.equal(await importItems(p, selected), 0)
  assert.equal(daily(all(p), p.view.owner, day, timeAt(day, 1020)).unplanned, 0)
  await signup(p, 'import')
  const migrate = await migrationOptions(p)
  assert.equal(migrate.length, 4)
  await importItems(p, migrate)
  await sync(p)
  assert.equal(await importItems(p, selected), 0)
  assert.equal(all(p).length, 4)
  const report = daily(all(p), p.view.owner, day, timeAt(day, 1020))
  assert.deepEqual([report.planned, report.actual, report.unplanned], [60 * m, 10 * m, 0])
  const picks = readBackup(JSON.stringify({ schema: 2, entries: backupRows(all(p), p.view.owner) }))
  assert.equal(await importItems(p, picks), 0)
  const other = await client()
  assert.equal(await importItems(other, picks), 4)
  assert.equal(daily(all(other), other.view.owner, day, timeAt(day, 1020)).actual, 10 * m)
  assert.deepEqual(other.view.data.pending, {})
})
test('crowded phone lanes preserve every event and wide views retain direct drag targets', () => {
  const entries = Array.from({ length: 4 }, (_, i) => row({ ...plan, title: '课题' + i }, 'plan-' + i))
  const cards = blocksFor(entries, user, day, at('11:00'), true, 80)
  const small = compactLanes(cards, 80, 145),
    wide = compactLanes(cards, 80, 480)
  assert.equal(small.length, 1)
  assert.equal(small[0].members.length, 4)
  assert.deepEqual(wide, cards)
})
test('resize buckets preserve grouping on both sides of every lane breakpoint', () => {
  for (let lanes = 2; lanes <= 12; lanes++) {
    const entries = Array.from({ length: lanes }, (_, i) => row(plan, 'plan-' + i))
    const cards = blocksFor(entries, user, day, at('11:00'), true, 80)
    const threshold = lanes * 93
    assert.equal(laneWidthBucket(threshold), laneWidthBucket(threshold + 92))
    for (const width of [0, 1, 92, threshold - 1, threshold, threshold + 1, threshold - 1]) {
      const result = compactLanes(cards, 80, laneWidthBucket(width))
      if (width < threshold) {
        assert.equal(result.length, 1)
        assert.deepEqual(result[0].members, cards)
      } else assert.deepEqual(result, cards)
    }
  }
})
test('invitation code, link fragment and expiry use the same acceptance path', async () => {
  const a = await client(),
    b = await client()
  await signup(a, 'invite-a')
  await signup(b, 'invite-b')
  await a.invitation('invite-b@example.test')
  const link = 'https://example.test/#invite=' + encodeURIComponent(a.view.invite.code)
  assert.equal(extractCode(' ' + link + ' '), a.view.invite.code)
  assert.equal(extractCode(a.view.invite.code), a.view.invite.code)
  await a.invitation()
  await assert.rejects(b.changePair(extractCode(link)), /expired/)
  await a.invitation('invite-b@example.test')
  const code = a.view.invite.code
  await b.changePair(extractCode(code))
  await sync(a)
  await sync(b)
  assert.equal(a.view.session.partner.id, b.view.owner)
  assert.equal(a.view.invite, null)
  await assert.rejects(b.api('invites/preview', { code }), /expired/)
})
import {
  agendaItems,
  calendarGrid,
  calendarData,
  periodStart,
  movePeriod,
  titleFor,
  retime,
  dragSpan,
} from '../src/calendar.ts'
import { labelId, isCategory } from '../src/model.ts'
import { makeLabels } from '../src/labels.ts'
import { includeLabels } from '../src/legacy.ts'
const display = { plans: true, single: false, height: 80 }
test('calendar navigation includes leap days, four and six rows, Jan rollover and a week across years', () => {
  assert.equal(movePeriod('2024-01-31', 'month', 1), '2024-02-29')
  assert.equal(movePeriod('2024-02-29', 'month', 1, 31), '2024-03-31')
  assert.equal(movePeriod('2024-02-29', 'year', 1), '2025-02-28')
  assert.equal(movePeriod('2026-01-31', 'month', -1), '2025-12-31')
  assert.equal(periodStart('2027-01-01', 'week'), '2026-12-28')
  assert.equal(titleFor('2027-01-01', 'week'), '12月28–1月3日')
  assert.equal(calendarGrid('2021-02-01').length, 28)
  assert.equal(calendarGrid('2026-08-31').length, 42)
  assert.equal(calendarGrid('2026-12-23')[0], '2026-11-30')
  assert.equal(calendarGrid('2026-12-23').at(-1), '2027-01-03')
})
test('calendar range index matches day, splits at midnight, counts a shared plan once, and scopes totals', () => {
  const rows = [
    row({ ...plan, guest: user, answer: 'accepted' }, 'shared', 'other'),
    row({ ...plan, title: '对方安排' }, 'peer', 'other'),
    row({ kind: 'task', title: '待办', cat: 'study', duration: 60 }, 'private'),
    row(
      {
        kind: 'log',
        title: '跨年',
        cat: 'work',
        ranges: [[timeAt('2026-12-31', 1430), timeAt('2027-01-01', 20)]],
      },
      'newyear',
    ),
    row(
      {
        kind: 'log',
        title: '同一时段',
        hidden: true,
        cat: 'work',
        ranges: [[timeAt('2026-12-31', 1425), timeAt('2026-12-31', 1438)]],
      },
      'hidden',
    ),
  ]
  const now = timeAt('2027-01-02', 0)
  for (const span of ['day', 'week', 'month', 'year']) {
    const r = calendarData(rows, user, periodStart(day, span), span, now, display)
    assert.equal(r.byDay.get(day).length, 2)
    assert.equal(r.planned, HOUR)
    assert.equal(r.actual, ['month', 'year'].includes(span) ? 15 * m : 0)
    const mine = calendarData(rows, user, r.first, span, now, { ...display, single: true })
    assert.equal(mine.byDay.get(day).length, 1)
  }
  const grid = calendarData(rows, user, '2026-12-01', 'month', now, display)
  assert.equal(grid.byDay.get('2026-12-31').length, 1)
  assert.equal(grid.byDay.get('2027-01-01')[0].end, timeAt('2027-01-01', 20))
  assert.equal(calendarData(rows, user, '2027-01-01', 'year', now, display).actual, 20 * m)
  assert.equal(calendarData(rows, user, '2026-12-28', 'week', now, display).actual, 35 * m)
})
test('weekly drag updates date, preserves seconds and duration, and resets a shared RSVP', () => {
  const block = blocksFor(
    [row({ ...plan, guest: 'peer', answer: 'accepted' })],
    user,
    day,
    at(720),
    true,
    80,
  )[0]
  const tomorrow = offset(day, 1)
  const moved = retime(block, tomorrow, 630, 690, 'move')
  assert.equal(moved.value.start, timeAt(tomorrow, 630))
  assert.equal(moved.value.end, timeAt(tomorrow, 690))
  assert.equal(moved.value.answer, 'pending')
  const recorded = row({
    kind: 'log',
    title: '计时',
    cat: 'study',
    ranges: [[at(15) + 5212, at(30) + 340]],
  })
  const log = blocksFor([recorded], user, day, at(720), true, 80)[0]
  const earlier = retime(log, offset(day, -1), 30, 45, 'move', at(720))
  assert.equal(earlier.value.ranges[0][0], timeAt(offset(day, -1), 30) + 5212)
  assert.equal(elapsed(earlier.value.ranges), elapsed(recorded.value.ranges))
  assert.match(retime(log, tomorrow, 30, 45, 'move', at(720)).error, /晚于现在/)
})
test('new tags survive backup, selective import, archive, rename, and per-label totals', async () => {
  const tag = key('tag'),
    p = await client(),
    me = p.view.owner
  assert.equal(isCategory(tag), true)
  assert.equal(isCategory('toString'), false)
  assert.equal(isCategory('tag-bad'), false)
  const v = { kind: 'label', cat: tag, title: '论文精读', color: '#c71b7e', archived: false }
  await p.save(labelId(me, tag), v)
  await p.save('my-plan', { ...plan, cat: tag })
  await p.save('my-log', { kind: 'log', title: '实际记录', cat: tag, ranges: [[at(540), at(585)]] })
  const backup = backupRows(all(p), me)
  const parsed = readBackup(JSON.stringify({ schema: 2, entries: backup }))
  const selected = includeLabels(parsed, new Set(['my-log']))
  assert.equal(selected.length, 2)
  const copy = await client()
  assert.equal(await importItems(copy, selected), 2)
  assert.equal(makeLabels(all(copy), me).get(tag).title, '论文精读')
  await p.save(labelId(me, tag), { ...v, archived: true, title: '精读' })
  const library = makeLabels(all(p), me)
  assert.equal(library.active.length, 6)
  assert.equal(library.get(tag).title, '精读')
  assert.deepEqual(daily(all(p), me, day, at(720)).stats, [{ cat: tag, plan: 60 * m, actual: 45 * m }])
  await signup(p, 'localtags')
  const options = await migrationOptions(p)
  assert.equal(await importItems(p, options), 3)
  await sync(p)
  assert.equal(makeLabels(all(p), p.view.owner).get(tag).title, '精读')
  assert.equal(makeLabels(all(p), p.view.owner).get(tag).archived, true)
})
test('both partners can edit shared labels without seeing personal tasks or editing peer records', async () => {
  const a = await client(),
    b = await client(),
    device = await client('tags-mobile')
  await signup(a, 'tagalice')
  await signup(b, 'tagbob')
  await a.invitation('')
  await b.changePair(a.view.invite.code)
  await device.login('tagalice@example.test', 'test-calendar-only')
  const me = a.view.owner,
    tag = key('tag'),
    id = labelId(me, tag)
  const v = { kind: 'label', cat: tag, title: '法语听力', color: '#c71b7e', archived: false }
  await a.save(id, v)
  await a.save('only-task', { kind: 'task', title: '测试私有标签', cat: tag, duration: 30 })
  await sync(a)
  await sync(b)
  await sync(device)
  assert.equal(get(b, id), undefined)
  const otherId = labelId(b.view.owner, tag)
  assert.deepEqual(get(b, otherId).value, v)
  assert.equal(get(b, 'only-task'), undefined)
  assert.equal(get(device, id).value.title, v.title)
  await a.save('custom-plan', { ...plan, cat: tag })
  await sync(a)
  await sync(b)
  await sync(device)
  assert.equal(get(b, id).value.color, v.color)
  assert.equal(makeLabels(all(b), b.view.owner).active.length, 7)
  await assert.rejects(b.save(id, null), /read-only/)
  await device.save(id, { ...v, title: '阅读' })
  await b.save(otherId, { ...v, title: '听力' })
  await sync(b)
  await sync(a)
  const reloaded = await client('tags-mobile')
  await sync(reloaded)
  assert.equal(reloaded.view.data.conflicts[id].local.value.title, '阅读')
  await reloaded.resolve(id, 'local')
  await sync(reloaded)
  await sync(b)
  assert.equal(get(b, id).value.title, '阅读')
  await b.save('my-timer', startTimer(get(b, 'custom-plan'), at(600)))
  await sync(b)
  assert.equal(get(b, labelId(b.view.owner, tag)).value.title, '阅读')
  await a.save('custom-plan', null)
  await sync(a)
  await sync(b)
  assert.equal(get(b, id), undefined)
  assert.equal(makeLabels(all(b), b.view.owner).get(tag).title, '阅读')
  assert.equal(get(b, 'my-timer').value.cat, tag)
  await b.save(otherId, { ...get(b, otherId).value, archived: true, color: '#123456' })
  await sync(b)
  await sync(a)
  assert.deepEqual(get(a, id).value, get(b, otherId).value)
  assert.equal(makeLabels(all(a), me).active.length, 6)
  await a.save(id, { ...get(a, id).value, archived: false })
  await sync(a)
  await sync(b)
  assert.equal(get(b, otherId).value.archived, false)
  await a.changePair()
  await sync(a)
  await b.sync() // Receive the room change before refreshing the personal room.
  await sync(b)
  await b.save(otherId, { ...get(b, otherId).value, title: '单独修改' })
  await sync(b)
  await sync(a)
  assert.equal(get(a, id).value.title, '阅读')
  assert.equal(get(b, otherId).value.title, '单独修改')
})
import { labelView } from '../src/labels.ts'
import { spanText } from '../src/model.ts'
test('label filtering respects account overrides and private entries without changing totals', () => {
  const peerLabel = row(
    { kind: 'label', cat: 'study', title: '翻译', color: '#327abc', archived: false },
    labelId('other', 'study'),
    'other',
  )
  const ownLabel = row({ ...peerLabel.value, title: '精读', archived: true }, labelId(user, 'study'))
  const rows = [
    entry,
    peerLabel,
    ownLabel,
    row({ ...plan, cat: 'health' }, 'activity'),
    row(plan, 'other-plan', 'other'),
    row(
      { kind: 'log', title: '私人阅读', cat: 'study', hidden: true, ranges: [[at(10), at(55)]] },
      'secret',
    ),
  ]
  const catalog = makeLabels(rows, user)
  const view = labelView(rows, catalog, user, false, peerLabel.id)
  assert.deepEqual(
    view.rows.map((r) => r.id),
    ['other-plan'],
  )
  assert.equal(view.active.title, '翻译')
  assert.equal(labelView(rows, catalog, user, true, peerLabel.id).active, undefined)
  const mine = labelView(rows, catalog, user, false, ownLabel.id)
  assert.deepEqual(
    mine.rows.map((r) => r.id),
    ['base'],
  )
  assert.equal(mine.active.archived, true)
  const indexed = calendarData(
    view.rows,
    user,
    periodStart(day, 'month'),
    'month',
    at(720),
    display,
    rows,
  )
  assert.equal(indexed.actual, 45 * m)
  assert.equal(indexed.planned, 2 * HOUR)
  assert.equal(indexed.byDay.get(day).length, 1)
  assert.equal(indexed.stats.find((x) => x.cat === 'study').actual, 45 * m)
})
test('cross-midnight labels, split seconds and category reports match local date boundaries', () => {
  const start = at('23:59:34'),
    end = at(1440) + 8 * 1000
  const rows = [row({ kind: 'log', cat: 'work', title: '跨日阅读', ranges: [[start, end]] })]
  assert.equal(spanText([start, end]), '23:59 – 12月24日 00:00')
  assert.equal(spanText([start, at(1440)]), '23:59 – 24:00')
  assert.equal(spanText([at('23:30'), at(1440)]), '23:30 – 24:00')
  for (const unit of ['week', 'month', 'year']) {
    const data = calendarData(rows, user, periodStart(day, unit), unit, end, display)
    assert.equal(data.actual, 34000)
    assert.equal(data.stats[0].actual, 34000)
    assert.equal(data.buckets.get(day).actual, 26000)
    assert.equal(data.buckets.get(offset(day, 1)).actual, 8000)
  }
})
test('edge drags use five-minute changes, respect short blocks, midnight and a linked timer', () => {
  const now = at(550)
  const b = projected([entry], now)[0]
  const adjust = (mode, delta, seam) => dragSpan(b, day, mode, delta, now, seam)
  assert.deepEqual(adjust('start', -7), { start: 535, end: 600 })
  assert.deepEqual(adjust('end', 7), { start: 540, end: 605 })
  assert.deepEqual(adjust('move', 7), { start: 540, end: 600 })
  assert.deepEqual(adjust('start', -700), { start: 0, end: 600 })
  assert.deepEqual(adjust('end', 900), { start: 540, end: 1440 })
  assert.deepEqual(adjust('end', -900, now), { start: 540, end: 555 })
  const short = projected([row({ ...plan, end: at(555) })], now)[0]
  assert.deepEqual(dragSpan(short, day, 'start', 30, now), { start: 550, end: 555 })
  assert.deepEqual(dragSpan(short, day, 'end', -30, now), { start: 540, end: 545 })
})

test('resizing the outside of a multi-part log keeps pauses, seconds and neighbouring ranges', () => {
  const now = at(720)
  const ranges = [
    [at(440), at(480) + 2000],
    [at(500) + 1234, at(536) + 1234],
    [at(538) + 117, at(579) + 123],
    [at(600), at(646)],
  ]
  const b = projected([row({ kind: 'log', cat: 'work', title: '写作', ranges })], now)[1]
  assert.equal(b.parts.length, 2)
  assert.deepEqual(dragSpan(b, day, 'start', -90, now), { start: 481, end: 579 })
  assert.deepEqual(dragSpan(b, day, 'end', 60, now), { start: 500, end: 600 })
  const earlier = retime(b, day, 485, 579, 'start', now).value.ranges
  assert.deepEqual(earlier, [ranges[0], [at(485), ranges[1][1]], ranges[2], ranges[3]])
  const later = retime(b, day, 500, 594, 'end', now).value.ranges
  assert.deepEqual(later, [ranges[0], ranges[1], [ranges[2][0], at(594)], ranges[3]])
  assert.deepEqual(retime(b, day, 500, 579, 'end', now), {})
  assert.deepEqual(retime(b, day, 500, 579, 'start', now), {})
  assert.match(retime(b, day, 480, 579, 'start', now).error, /重叠/)
  assert.match(retime(b, day, 500, 601, 'end', now).error, /重叠/)
  const last = projected([row({ kind: 'log', cat: 'work', title: '写作', ranges })], now)[2]
  assert.equal(dragSpan(last, day, 'end', 95, now).end, 720)
})

test('resizing preserves seconds of an existing recording and rejects collisions', () => {
  const start = at('08:19:35')
  const sample = row({
    kind: 'log',
    cat: 'life',
    title: '早餐',
    ranges: [
      [start, at('08:41:00')],
      [at('09:10'), at('10:00')],
    ],
  })
  const b = blocksFor([sample], user, day, at(720), true, 80)[0]
  assert.equal(retime(b, day, 499, 540, 'end', at(720)).value.ranges[0][0], start)
  assert.match(retime(b, day, 499, 555, 'end', at(720)).error, /重叠/)
})
import {
  dailySun,
  daylight,
  themeAt,
  citySearch,
  locateSun,
  transitions,
  readAppearance,
} from '../src/solar.ts'
import { bindAppearance, requestPosition } from '../src/theme.ts'

test('offline city search handles Chinese names and transliteration without storing precise location', () => {
  const all = citySearch('')
  assert.ok(all.length >= 450)
  assert.equal(new Set(all.map((x) => x.name)).size, all.length)
  for (const place of all) {
    assert.ok(Math.abs(place.lat) <= 90 && Math.abs(place.lon) <= 180)
    assert.doesNotThrow(() => new Intl.DateTimeFormat('en-GB', { timeZone: place.zone }))
    assert.equal(locateSun(place.name).zone, place.zone)
  }
  for (const [query, name] of [
    [' 上海市 ', '上海'],
    ['Shang hai', '上海'],
    ['XI’AN', '西安'],
    ['New York', '纽约'],
    ['台北市', '台北'],
    ['南京', '南京'],
  ])
    assert.equal(citySearch(query)[0].name, name)
  assert.equal(citySearch('不存在的城市').length, 0)
  const coords = { lat: 31.234567, lon: 121.499991, accuracy: 3.1 }
  assert.deepEqual(readAppearance('sun', coords), { theme: 'sun', sunPlace: { lat: 31.2, lon: 121.5 } })
  assert.equal(readAppearance('sun', '上海').sunPlace, '上海')
  for (const broken of [
    null,
    1,
    'no data',
    {},
    { lat: 360, lon: 0 },
    { lat: 0, lon: -197 },
    { lat: NaN, lon: 4 },
  ]) {
    assert.equal(readAppearance('sun', broken).theme, 'auto')
  }
  assert.equal(readAppearance('light', coords).sunPlace, undefined)
  assert.equal(readAppearance('auto', '上海').sunPlace, undefined)
})

test('solar dawn and dusk switch at the horizon, including time zones, DST and polar days', () => {
  // Shanghai, 24 Dec 2026. timeanddate.com/sun/china/shanghai?month=12&year=2026.
  const here = locateSun('上海')
  const noon = Date.parse('2026-12-24T04:00:00Z')
  const list = transitions(here, noon - 12 * 3600000, noon + 12 * 3600000)
  assert.deepEqual(
    list.map((s) => s.light),
    [true, false],
  )
  assert.ok(Math.abs(list[0].at - Date.parse('2026-12-23T22:49Z')) < 120000)
  assert.ok(Math.abs(list[1].at - Date.parse('2026-12-24T08:57Z')) < 120000)
  for (const event of list) {
    assert.equal(daylight(event.at - 1000, here), !event.light)
    assert.equal(daylight(event.at + 1000, here), event.light)
    assert.equal(themeAt('sun', '上海', event.at - 1000, !event.light), event.light ? 'dark' : 'light')
    assert.equal(themeAt('sun', '上海', event.at + 1000, event.light), event.light ? 'light' : 'dark')
  }
  assert.equal(themeAt('sun', '纽约', noon, false), 'dark')
  assert.equal(themeAt('sun', '上海', noon, true), 'light')
  assert.equal(themeAt('auto', '上海', noon, true), 'dark')
  assert.equal(themeAt('dark', '上海', noon, false), 'dark')
  assert.equal(themeAt('light', '纽约', noon, true), 'light')
  assert.equal(themeAt('sun', undefined, noon, false), 'light')
  const city = locateSun('纽约')
  const before = dailySun(city, Date.parse('2026-03-07T16:00Z'))
  const after = dailySun(city, Date.parse('2026-03-08T16:00Z'))
  assert.equal(before.rise.slice(0, 2), '06')
  assert.equal(after.rise.slice(0, 2), '07')
  assert.deepEqual(dailySun(locateSun('特罗姆瑟'), noon), { light: false })
  assert.deepEqual(dailySun(locateSun('特罗姆瑟'), Date.parse('2026-06-21T20:00Z')), { light: true })
  const leap = Date.parse('2024-02-29T23:50:00+08:00')
  assert.match(dailySun(here, leap).rise, /^06:/)
  assert.notEqual(dailySun(here, noon).rise, dailySun(here, Date.parse('2026-06-21T04:00Z')).rise)
})

test('appearance clock handles a sunrise, sunset, page suspension, system changes and cleanup', () => {
  const city = locateSun('上海')
  const noon = Date.parse('2026-12-24T04:00Z')
  const events = transitions(city, noon - 12 * 3600000, noon + 12 * 3600000)
  const host = new EventTarget()
  const media = Object.assign(new EventTarget(), { matches: true })
  const metas = [{}, {}]
  const page = Object.assign(new EventTarget(), {
    hidden: false,
    querySelectorAll: () => metas,
    documentElement: { dataset: {} },
  })
  const root = page.documentElement.dataset
  const stack = new Map()
  let id = 0,
    t = events[0].at - 30000
  host.matchMedia = () => media
  host.clearTimeout = (key) => stack.delete(key)
  host.setTimeout = (fn, delay) => {
    stack.set(++id, { fn, delay })
    return id
  }
  const bind = (mode) => bindAppearance(mode, '上海', host, page, () => t)
  function wake() {
    assert.equal(stack.size, 1)
    const { delay, fn } = stack.values().next().value
    assert.ok(delay > 29000 && delay < 31000, delay)
    t += delay
    fn()
  }
  const cleanup = bind('sun')
  assert.equal(root.theme, 'dark')
  assert.equal(metas[0].content, '#18181a')
  wake()
  assert.equal(root.theme, 'light')
  assert.equal(metas[1].content, '#ffffff')
  page.hidden = true
  page.dispatchEvent(new Event('visibilitychange'))
  assert.equal(stack.size, 0)
  t = events[1].at - 30000
  page.hidden = false
  page.dispatchEvent(new Event('visibilitychange'))
  wake()
  assert.equal(root.theme, 'dark')
  t = noon
  host.dispatchEvent(new Event('pageshow'))
  assert.equal(root.theme, 'light')
  media.dispatchEvent(new Event('change'))
  assert.equal(root.theme, 'light')
  cleanup()
  assert.equal(stack.size, 0)
  const off = bind('auto')
  assert.equal(root.theme, 'dark')
  media.matches = false
  media.dispatchEvent(new Event('change'))
  assert.equal(root.theme, 'light')
  host.dispatchEvent(new Event('focus'))
  assert.equal(stack.size, 0)
  off()
  const fixed = bind('dark')
  media.dispatchEvent(new Event('change'))
  assert.equal(root.theme, 'dark')
  fixed()
})
test('one-shot geolocation minimizes precision and handles denial or timeout without guessing a city', async () => {
  let called = 0
  const position = await requestPosition({
    geolocation: {
      getCurrentPosition(resolve, reject, options) {
        ++called
        assert.equal(options.enableHighAccuracy, false)
        assert.ok(options.timeout <= 10000)
        resolve({ coords: { latitude: 31.225434, longitude: 121.52339, altitude: 123 } })
      },
    },
  })
  assert.equal(called, 1)
  assert.deepEqual(position, { lat: 31.2, lon: 121.5 })
  await assert.rejects(requestPosition({}), /unavailable/)
  for (const code of [1, 2, 3]) {
    await assert.rejects(
      requestPosition({
        geolocation: {
          getCurrentPosition(_, fail) {
            fail({ code })
          },
        },
      }),
      code === 1 ? /denied/ : /unavailable/,
    )
  }
  await assert.rejects(
    requestPosition({
      geolocation: {
        getCurrentPosition(done) {
          done({ coords: { latitude: NaN, longitude: 111 } })
        },
      },
    }),
    /unavailable/,
  )
  await assert.rejects(
    requestPosition({
      get geolocation() {
        throw Error('unsupported')
      },
    }),
    /unavailable/,
  )
})

async function simulatedClock(t) {
  const planner = await client()
  const session = { account: { id: user }, partner: null, pairId: 'test', sessionToken: 'test' }
  await planner.useSession(session)
  let local = at('06:43')
  let response
  t.mock.method(Date, 'now', () => local)
  t.mock.method(globalThis, 'fetch', async () => {
    local += response.elapsed
    return Response.json({
      ...session, changes: [], cursor: 0, results: [], reset: false,
      time: response.server, waitMs: response.waitMs,
    })
  })
  const sample = async (elapsed, server, waitMs = 0, poll = false) => {
    response = { elapsed, server, waitMs }
    await planner.sync(poll)
    assert.equal(planner.view.status, 'online')
    assert.equal(planner.view.lastSync, local)
    return planner.now() - local
  }
  return { planner, sample }
}
test('an eight-hour delay on the first sync cannot backdate new calendar slots', async (t) => {
  const { planner, sample } = await simulatedClock(t)
  assert.equal(await sample(8 * HOUR, at('06:43')), 0)
  assert.equal(planner.now(), at('14:43'))
  for (const [start, duration] of [[600, 30], [630, 90], [720, 60]])
    assert.equal(slotDraft(day, start, planner.now(), duration).kind, 'log')
  assert.equal(await sample(200, Date.now() + 1100), 1000)
})
test('clock samples reject slow or inconsistent trips and account for legitimate long polls', async (t) => {
  const { sample } = await simulatedClock(t)
  assert.equal(await sample(3000, Date.now()), 0)
  assert.equal(await sample(100, Date.now() + 2050), 2000)
  assert.equal(await sample(5000, Date.now()), 2000)
  assert.equal(await sample(-100, Date.now()), 2000)
  assert.equal(await sample(100, Date.now(), 150, true), 2000)
  assert.equal(await sample(100, Date.now(), -50, true), 2000)
  assert.equal(await sample(8 * HOUR, Date.now(), 8 * HOUR, true), 2000)
  assert.equal(await sample(17_200, Date.now() + 18_100, 17_000, true), 1000)
})
test('live clock follows the server, wakes another device and never sends duration ticks', async () => {
  const phone = await client(),
    pc = await client()
  await signup(pc, 'live-clock')
  await phone.login('live-clock@example.test', 'test-calendar-only')
  await sync(pc)
  await sync(phone)
  const original = Date.now
  try {
    Date.now = () => original() + 7 * MINUTE
    await sync(pc)
    // The laptop running the test may itself be skewed. Compare against
    // the server independently, using a separate request and its midpoint.
    const before = pc.now()
    const { time } = await pc.api('health')
    const after = pc.now()
    assert.ok(Math.abs((before + after) / 2 - time) < 500)
    assert.ok(Math.abs(after - Date.now()) > 6 * MINUTE)
  } finally {
    Date.now = original
  }
  await sync(pc)
  const pending = phone.sync(true)
  await new Promise((r) => setTimeout(r, 140))
  const run = startTimer(undefined, pc.now() - 2200)
  await pc.save('live-clock', run, undefined, false, true)
  assert.equal(pc.view.data.pending['live-clock'].timerAction.action, 'start')
  await sync(pc)
  await pending
  assert.equal(phone.view.status, 'online')
  const remote = get(phone, 'live-clock')
  assert.equal(remote.value.since, run.since)
  assert.equal(remote.rev, get(pc, 'live-clock').rev)
  await sync(pc)
  assert.equal(get(pc, 'live-clock').rev, remote.rev)
  const stop = toggleTimer(remote.value, phone.now() - 1000)
  await phone.save(remote.id, stop, remote.rev, false, true)
  await sync(phone)
  await sync(pc)
  assert.deepEqual(get(pc, 'live-clock').value.ranges, stop.ranges)
  assert.equal(get(pc, 'live-clock').value.since, null)
  const replay = toggleTimer(stop, pc.now() - 500)
  await pc.save(remote.id, replay, undefined, false, true)
  const send = pc.room.bind(pc)
  pc.room = async (...args) => {
    const response = await send(...args)
    await pc.save(remote.id, toggleTimer(replay, pc.now()), undefined, false, true)
    return response
  }
  await pc.sync()
  assert.equal(pc.view.status, 'pending')
  pc.room = send
  await sync(pc)
  await sync(phone)
  assert.equal(get(phone, remote.id).value.ranges.length, 2)
  assert.equal(get(phone, remote.id).value.since, null)
  assert.deepEqual(get(phone, remote.id).value, get(pc, remote.id).value)
  assert.deepEqual(pc.view.data.conflicts, {})
})

test('desktop settings separate the trusted origin from the private invitation', () => {
  const code = 'A0_a-0123456789abcdefg'
  const origin = 'https://calendar.example.org'
  const link = origin + '/#invite=' + code
  assert.deepEqual(serverTarget(' Calendar.EXAMPLE.org:443/ '), { origin, code: '' })
  assert.deepEqual(serverTarget(link), { origin, code })
  for (const local of ['127.0.0.1', 'localhost', '[::1]']) {
    const url = 'http://' + local + ':8127'
    assert.deepEqual(serverTarget(url + '/'), { origin: url, code: '' })
  }
  assert.equal(invitationCode(link, origin), code)
  assert.equal(invitationCode(code, origin), code)
  assert.throws(() => invitationCode(link, 'https://other.example.org'), /wrongServer/)
  assert.throws(() => invitationCode(link, origin + ':8443'), /wrongServer/)
  assert.throws(() => invitationCode(origin, origin), /expired/)
})

test('reject unsafe origins and malformed invitations before a connection', () => {
  for (const url of [
    'http://calendar.example.org', 'file:///tmp', 'https://name:password@example.org/',
    'https://calendar.example.org/../', 'https://example.org?invite=hi', 'https://parallel.invalid',
    'https://example.org/#invite=hi', 'https://example.org:0', 'https://example.org:65536',
    'https://example.org/#invite=0123456789012345678901&next=x', 'https://example.org\\@other.org',
    'https://example.org/%23invite', 'https://example.org/#new', '', 'javascript:alert(1)',
  ]) assert.throws(() => serverTarget(url), undefined, url)
})
