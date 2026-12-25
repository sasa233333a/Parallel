// Fixed data matrix. TZ is changed for this test process only.
import assert from 'node:assert/strict'
import { iso, timeAt, offset, daily, midnight } from '../src/model.ts'
import { calendarData, movePeriod, calendarGrid, monday } from '../src/calendar.ts'
const opts = { plans: true, single: false, height: 80 },
  now = Date.UTC(2030, 0, 1)
const cat = 'tag-fdca3eda-53b3-4105-8802-b61e42708a59'
for (const zone of [
  'Asia/Shanghai',
  'Europe/London',
  'America/New_York',
  'Australia/Lord_Howe',
  'Asia/Kathmandu',
]) {
  process.env.TZ = zone
  const rows = []
  const add = (value, owner = 'me') => rows.push({ value, owner, rev: 1, id: 'e' + rows.length })
  let count = 0
  for (const y of [2023, 2024, 2025]) {
    const a = iso(new Date(y, 0, 1)),
      z = iso(new Date(y + 1, 0, 1))
    rows.length = 0
    for (let d = offset(a, -7); d < offset(z, 6); d = offset(d, 1)) {
      const start = timeAt(d, 1439) + 42345
      add({ kind: 'log', cat, title: 'midnight', ranges: [[start, start + 27000]] })
      add({ kind: 'log', cat: 'study', title: 'all', ranges: [[timeAt(d, 0), timeAt(d, 1440)]] })
      add({ kind: 'plan', cat, title: 'day', start: timeAt(d, 0), end: timeAt(d, 1440) })
      add({ kind: 'plan', cat, title: 'peer', start: timeAt(d, 300), end: timeAt(d, 315) }, 'peer')
      add(
        {
          kind: 'plan',
          cat,
          title: 'shared',
          start: timeAt(d, 370),
          end: timeAt(d, 385),
          guest: 'me',
          answer: 'accepted',
        },
        'peer',
      )
    }
    const check = (d, type, end) => {
      const cal =
        type === 'day' ? daily(rows, 'me', d, now) : calendarData(rows, 'me', d, type, now, opts)
      const expected = midnight(end) - midnight(d)
      const n = (Date.parse(end) - Date.parse(d)) / 86400000
      assert.equal(cal.actual, expected, [zone, d, type, 'actual'].join(' '))
      assert.equal(cal.planned, expected + 900000 * n, [zone, d, type, 'plan'].join(' '))
      assert.equal(
        cal.stats.reduce((s, c) => s + c.actual, 0),
        cal.actual,
      )
      assert.equal(cal.buckets.size, n)
      assert.deepEqual([...cal.buckets.keys()].sort().slice(0, 1), [d])
      assert.ok(!cal.buckets.has(end))
      if (type === 'month') {
        assert.equal(cal.byDay.size, calendarGrid(d).length)
        for (const day of calendarGrid(d)) assert.ok(cal.byDay.get(day).length >= 4)
      }
      count++
    }
    check(a, 'year', z)
    for (let d = a; d < z; d = movePeriod(d, 'month', 1)) check(d, 'month', movePeriod(d, 'month', 1))
    for (let d = monday(a); d < z; d = offset(d, 7)) check(d, 'week', offset(d, 7))
    for (let d = a; d < z; d = offset(d, 1)) {
      const dur = timeAt(d, 1440) - timeAt(d, 0)
      if (dur !== 86400000 || d.endsWith('-01') || d.endsWith('02-29') || d.endsWith('12-31'))
        check(d, 'day', offset(d, 1))
    }
  }
  console.log(zone, new Intl.DateTimeFormat('en').resolvedOptions().timeZone, count, 'passed')
}
