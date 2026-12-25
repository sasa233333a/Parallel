import { Planner, viewRows } from '../../src/sync.ts'
import { MINUTE, startTimer, toggleTimer, finishTimer, elapsed } from '../../src/model.ts'

const check = (value, note) => {
  if (!value) throw Error(note)
}
async function device(name) {
  const client = new Planner(name, '', false)
  await client.init()
  return client
}
async function exchange(...clients) {
  for (const client of clients) {
    await client.sync()
    check(client.view.status === 'online', 'sync-' + client.view.issue)
  }
}
const get = (client, id) => viewRows(client.view.data, client.view.owner).find((r) => r.id === id)
const title = (client) => get(client, 'plan1').value.title

async function run() {
  check(location.hostname === '127.0.0.1', 'test origin')
  const [a, b, phone] = await Promise.all(['desktop', 'partner', 'other'].map(device))
  const mail = 'desk@example.test'
  const password = 'test-only-123'
  if (!localStorage.getItem('second')) {
    await a.login(mail, password, '甲')
    await b.login('partner@example.test', password, '乙')
    await a.invitation('')
    await b.changePair(a.view.invite.code)
    await phone.login(mail, password)
    // The WebView2 controller is hidden, just like the resident tray window.
    a.setResident(true)
    await exchange(a, b, phone)
    check(a.view.session.partner.id === b.view.owner, 'pair')
    check(b.view.session.partner.online, 'tray-presence')
    const photo = document.createElement('canvas')
    photo.width = photo.height = 256
    photo.getContext('2d').fillRect(0, 0, 256, 256)
    await a.setAvatar(photo.toDataURL('image/jpeg').split(',')[1], '')
    await exchange(a, b, phone)
    const saved = a.view.session.account.avatar
    check(saved.startsWith('data:image/webp;base64,'), 'photo-format')
    check(b.view.session.partner.avatar === saved && phone.view.session.account.avatar === saved, 'photo-sync')
    const t = Date.now() - 80 * MINUTE
    const plan = { kind: 'plan', cat: 'study', title: '晨读', start: t, end: t + 60 * MINUTE }
    await a.save('plan1', plan)
    await exchange(a, phone, b)
    check(title(b) === '晨读', 'partner')
    let readOnly = false
    try {
      await b.save('plan1', null)
    } catch (e) {
      readOnly = e.message === 'read-only'
    }
    check(readOnly, 'read-only')
    // Automatic sync is intentionally off. The desktop exits with unsubmitted changes.
    await a.save('plan1', { ...plan, title: '电脑修改' })
    const timer = toggleTimer(startTimer(get(a, 'plan1'), t), t + 15 * MINUTE)
    await a.save('active', toggleTimer(timer, t + 20 * MINUTE))
    await phone.save('plan1', { ...plan, title: '手机修改' })
    await exchange(phone)
    localStorage.setItem('second', '1')
    return 'pass-one'
  }
  check(a.view.session.partner.id === b.view.owner, 'restore session')
  check(a.view.session.account.avatar && b.view.session.partner.avatar === a.view.session.account.avatar, 'photo-restart')
  check(Object.keys(a.view.data.pending).length === 2, 'restore queue')
  const active = get(a, 'active').value
  const log = finishTimer(active, '精读', 'study', 'plan1', false, active.since + 35 * MINUTE)
  check(elapsed(log.ranges) === 50 * MINUTE, 'timer gaps')
  await a.save('active', null)
  await a.save('reading', log)
  await exchange(a)
  const conflict = a.view.data.conflicts.plan1
  check(conflict.remote.value.title === '手机修改' && conflict.local.value.title === '电脑修改', 'conflict')
  await a.resolve('plan1', 'local')
  await exchange(a, phone, b)
  check(title(b) === '电脑修改' && title(phone) === '电脑修改', 'propagation')
  check(elapsed(get(b, 'reading').value.ranges) === 50 * MINUTE, 'partner timer')
  check(!Object.keys(a.view.data.pending).length && !Object.keys(a.view.data.conflicts).length, 'drain')
  await a.setAvatar(null, a.view.session.account.avatarId)
  await exchange(a, b, phone)
  check(!b.view.session.partner.avatar && !phone.view.session.account.avatar, 'photo-clear')
  await b.logout()
  check(!b.view.session && !get(b, 'plan1'), 'logout')
  return 'pass-two'
}
run().then(
  (result) => window.chrome.webview.postMessage(result),
  (e) => window.chrome.webview.postMessage('failed-' + e.message),
)
