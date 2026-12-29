import type { Labels } from './labels.ts'
import { useEffect, useState } from 'react'
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  ChevronRight,
  Copy,
  Mail,
  RefreshCw,
  Server,
  UsersRound,
  Share,
  UserRoundPlus,
} from 'lucide-react'
import {
  clock, dateText, duration, elapsed, iso, LOCAL, ofKind, pad, rangesOf, spanText,
  stopwatchText,
} from './model.ts'
import type { Row, Span, Timer } from './model.ts'
import { errorMessage, messages, partnerPresence, presenceText, viewRows } from './sync.ts'
import type { Conflict, Store } from './sync.ts'
import { download, useDesk } from './workspace.ts'
import { EditAvatar, Face } from './Avatar.tsx'
import { Failure, Segments, Sheet } from './Editors.tsx'
import {
  available,
  backupRows,
  includeLabels,
  importItems,
  migrationOptions,
  readBackup,
} from './legacy.ts'
import type { Pick } from './legacy.ts'
import { invitationCode } from './serverLink.ts'
import { ServerSettings } from './ServerSettings.tsx'
import { UpdateRow } from './UpdateRow.tsx'
import { desktop } from './desktop.ts'

export function Account({ incoming = '', connect = false }: { incoming?: string; connect?: boolean }) {
  const { view, close, planner, entries, me, open, notify, now } = useDesk()
  const { session, status, data } = view
  const presence = partnerPresence(view, now)
  const invite = view.invite && view.invite.expiresAt > now ? view.invite : null
  const { info, host } = desktop()
  const localOnly = info?.localOnly
  const canConnect = host && info?.serverSettings
  const [settings, setSettings] = useState(connect)
  const login = !session || status === 'expired'
  const [mode, selectMode] = useState('login')
  const [email, setEmail] = useState(session?.account.email || '')
  const [password, setPassword] = useState('')
  const [registrationCode, setRegistrationCode] = useState('')
  const [name, setName] = useState(session?.account.displayName || '')
  const [code, setCode] = useState(incoming)
  const [preview, setPreview] = useState('')
  const [recipient, setRecipient] = useState('')
  const [tab, setTab] = useState(incoming ? 'join' : 'invite')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [editing, editName] = useState(false)
  const [leave, setLeave] = useState(false)
  const [localCount, setLocal] = useState(0)
  const [copied, setCopied] = useState(false)
  const [inviteCreated, setInviteCreated] = useState(false)
  const [showLogin, setShowLogin] = useState(false)
  const url = invite ? location.origin + '/#invite=' + encodeURIComponent(invite.code) : ''
  const [showCode, setShowCode] = useState(false)
  const conflicts = Object.keys(data.conflicts).length
  const pending = Object.keys(data.pending).length + Object.keys(data.reactions?.pending ?? {}).length
  useEffect(() => {
    void planner.vault.get<Store>('calendar-' + LOCAL).then((store) => {
      if (store) setLocal(viewRows(store, LOCAL).length)
    })
  }, [planner, me])
  useEffect(() => {
    if (!incoming || incoming !== code) return
    let disposed = false
    void planner
      .api<{ inviter: string }>('invites/preview', { code: incoming })
      .then((p) => {
        if (!disposed) setPreview(p.inviter)
      })
      .catch((e) => {
        if (!disposed) setError(errorMessage(e))
      })
    return () => {
      disposed = true
    }
  }, [planner, incoming, code])
  const run = async (action: () => Promise<void>) => {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      await action()
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  const submit = async () => {
    if (login) {
      if (ofKind(entries, 'timer').some((t) => t.owner === me) && me === LOCAL)
        throw Error('timerBeforeLogin')
      await planner.login(
        email.trim(),
        password,
        mode === 'register' ? name.trim() : undefined,
        mode === 'register' ? registrationCode.trim() || undefined : undefined,
      )
      setRegistrationCode('')
      setPassword('')
      setName(planner.view.session?.account.displayName || '')
      await planner.sync()
      if (!incoming && !localCount && planner.view.session?.partner) close()
    } else if (tab === 'join') {
      const cleaned = invitationCode(code, location.origin)
      if (!preview) {
        const p = await planner.api<{ inviter: string }>('invites/preview', { code: cleaned })
        setPreview(p.inviter)
        return
      }
      await planner.changePair(cleaned)
      close()
      notify('已加入双人日程')
    } else {
      await planner.invitation(recipient.trim())
      setInviteCreated(true)
      setCopied(false)
    }
  }
  const logout = async () => {
    await planner.logout()
    close()
    notify('已退出账户')
  }
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      setShowCode(true)
      setError('请长按下方邀请链接复制')
    }
  }
  if (settings && canConnect)
    return <ServerSettings back={() => setSettings(false)} />
  const serverRow = canConnect && (
    <button type="button" className="line connection-row" disabled={busy} onClick={() => setSettings(true)}>
      {localOnly ? <UsersRound /> : <Server />}
      <span>
        {localOnly ? '双人同步' : '同步服务器'}
        <small dir={localOnly ? undefined : 'ltr'}>
          {localOnly ? '连接自建服务器或粘贴邀请链接' : location.origin}
        </small>
      </span>
      <ChevronRight />
    </button>
  )
  return (
    <Sheet title={localOnly ? '本机日历' : login ? '账户与同步' : session.partner ? '我的账户' : '邀请搭档'} close={close}>
      <div className="form-stack" data-account-editing={
        busy || editing || !!password || (login && !!email && email !== session?.account.email) ||
        (!inviteCreated && !!recipient) || (tab === 'join' && !!code) ||
        (login && mode === 'register' && !!name)
      }>
        {preview && tab === 'join' && !session?.partner && (
          <div className="invite-preview">
            <UserRoundPlus />
            <strong>{preview} 邀请你共享日程</strong>
            <p>加入后双方互看日程，共同管理全部标签。待办、复盘和个人备注仅自己可见。</p>
          </div>
        )}
        {localOnly ? serverRow || (
          <p className="muted">日程仅保存在此电脑。</p>
        ) : login ? (
          <form
            className="form-stack"
            onSubmit={(e) => {
              e.preventDefault()
              void run(submit)
            }}
          >
            {serverRow}
            {status === 'expired' ? (
              <p className="muted">登录已过期。本机的待同步内容会保留。</p>
            ) : (
              <Segments
                items={[
                  ['login', '登录'],
                  ['register', '创建账户'],
                ]}
                active={mode}
                select={(t) => {
                  selectMode(t)
                  setError('')
                }}
              />
            )}
            {mode === 'register' && (
              <input
                type="text"
                placeholder="昵称"
                aria-label="昵称"
                autoComplete="nickname"
                maxLength={24}
                value={name}
                required
                onChange={(e) => setName(e.target.value)}
              />
            )}
            <input
              type="email"
              value={email}
              autoComplete="username"
              aria-label="邮箱"
              placeholder="邮箱"
              required
              autoCapitalize="none"
              onChange={(e) => setEmail(e.target.value)}
            />
            <input
              type="password"
              minLength={8}
              maxLength={256}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              aria-label="密码"
              value={password}
              placeholder={mode === 'login' ? '密码' : '密码，至少 8 位'}
              required
              onChange={(e) => setPassword(e.target.value)}
            />
            {mode === 'register' && (
              <input
                aria-label="注册邀请码"
                placeholder="注册邀请码（按需填写）"
                value={registrationCode}
                onChange={(e) => setRegistrationCode(e.target.value)}
                autoComplete="off"
                maxLength={32}
              />
            )}
            <button className="primary" disabled={busy}>
              {busy ? '正在连接…' : mode === 'login' ? '登录' : '创建账户'}
            </button>
            {!preview && (
              <p className="muted">
                登录后可跨设备同步，也可邀请一位搭档。未登录的日程仅保存在本机。
              </p>
            )}
          </form>
        ) : (
          <>
            <div className="profile-row">
              <EditAvatar person={session.account} />
              <div className="name-stack">
                <strong>{session.account.displayName}</strong>
                <small>{session.account.email}</small>
              </div>
              <button
                type="button"
                className="text-button"
                onClick={() => {
                  editName(!editing)
                  setName(session.account.displayName)
                }}
              >
                {editing ? '取消' : '改名'}
              </button>
            </div>
            {editing && (
              <form
                className="inline-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  void run(async () => {
                    await planner.setName(name)
                    editName(false)
                  })
                }}
              >
                <input
                  aria-label="昵称"
                  value={name}
                  required
                  maxLength={24}
                  onChange={(e) => setName(e.target.value)}
                />
                <button className="primary" disabled={busy}>
                  保存
                </button>
              </form>
            )}
            {localCount > 0 && (
              <button className="line quiet" onClick={() => open({ type: 'import' })}>
                <span>查看本机的 {localCount} 条记录</span>
                <ChevronRight />
              </button>
            )}
            {session.partner ? (
              <div className="group">
                <div className="profile-row">
                  <span className="avatar partner">
                    <Face person={session.partner} />
                    {presence !== 'unknown' && <i className={presence} aria-hidden="true" />}
                  </span>
                  <div className="name-stack">
                    <strong>{session.partner.displayName}</strong>
                    <small>已配对 · {presence === 'offline' ? '设备未连接' : presenceText[presence]}</small>
                  </div>
                  <button className="text-button" onClick={() => setLeave(!leave)}>
                    {leave ? '返回' : '管理配对'}
                  </button>
                </div>
                {leave && (
                  <div className="form-stack">
                    <p>双方将停止互看，表情回应会清除。共同计划由发起人保留，实际记录和标签各自保留，后续修改互不影响。</p>
                    <button
                      className="danger-fill"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await planner.changePair()
                          close()
                          notify('已解除配对')
                        })
                      }
                    >
                      确认解除配对
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <Segments
                  items={[
                    ['invite', '邀请搭档'],
                    ['join', '接受邀请'],
                  ]}
                  active={tab}
                  select={(t) => {
                    setTab(t)
                    setError('')
                  }}
                />
                {tab === 'invite' && invite ? (
                  <div className="form-stack">
                    <p className="muted">
                      {inviteCreated ? '邀请已生成，' : ''}链接可使用一次，
                      {dateText(iso(invite.expiresAt))} {clock(invite.expiresAt)} 前有效。
                    </p>
                    <div className="form-actions">
                      {typeof navigator.share === 'function' && (
                        <button
                          className="primary"
                          onClick={() => void run(() => navigator.share({ title: 'Parallel 日历邀请', url }))}
                        >
                          <Share />
                          分享
                        </button>
                      )}
                      <button className="primary" onClick={() => void run(() => copy(url))}>
                        {copied ? <Check /> : <Copy />}
                        {copied ? '已复制' : '复制链接'}
                      </button>
                    </div>
                    <button className="text-button" onClick={() => setShowCode(!showCode)}>
                      {showCode ? '收起邀请码' : '显示邀请码'}
                    </button>
                    {showCode && (
                      <>
                        <input
                          readOnly
                          value={url}
                          aria-label="邀请链接"
                          onFocus={(e) => e.target.select()}
                        />
                        <input
                          readOnly
                          value={invite.code}
                          aria-label="邀请码"
                          onFocus={(e) => e.target.select()}
                        />
                      </>
                    )}
                    <button
                      disabled={busy}
                      className="text-button danger"
                      onClick={() => void run(() => planner.invitation())}
                    >
                      撤销邀请
                    </button>
                  </div>
                ) : (
                  <form
                    className="form-stack"
                    onSubmit={(e) => {
                      e.preventDefault()
                      void run(submit)
                    }}
                  >
                    {tab === 'invite' ? (
                      <>
                        <p className="muted">
                          邀请一人互看日程，共同管理全部标签。待办、复盘和备注只属于你。
                        </p>
                        <input
                          aria-label="限定收件邮箱"
                          value={recipient}
                          onChange={(e) => setRecipient(e.target.value)}
                          type="email"
                          placeholder="限定对方的登录邮箱（可选）"
                        />
                      </>
                    ) : (
                      (!incoming || !preview) && (
                        <input
                          aria-label="邀请码或链接"
                          placeholder="粘贴链接或邀请码"
                          value={code}
                          onChange={(e) => {
                            setCode(e.target.value)
                            setPreview('')
                          }}
                          required
                        />
                      )
                    )}
                    <button className="primary" disabled={busy}>
                      {tab === 'invite' ? (
                        <>
                          <Mail />
                          生成邀请链接
                        </>
                      ) : preview ? (
                        '确认加入'
                      ) : (
                        '查看邀请'
                      )}
                    </button>
                  </form>
                )}
              </>
            )}
            <div className="group">
              {serverRow}
              <button className="line" disabled={busy} onClick={() => void run(() => planner.sync())}>
                <span>
                  <RefreshCw />
                  立即同步
                </span>
                <small>
                  {status === 'offline'
                    ? pending
                      ? '离线 · ' + pending + ' 项待同步'
                      : '离线'
                    : status === 'error'
                      ? messages[view.issue || ''] || '连接异常'
                      : pending
                        ? pending + ' 项未同步'
                        : view.lastSync
                          ? '上次 ' + clock(view.lastSync)
                          : '等待同步'}
                </small>
              </button>
              {conflicts > 0 && (
                <button className="line" onClick={() => open({ type: 'conflicts' })}>
                  {conflicts} 处修改需确认
                  <ChevronRight />
                </button>
              )}
            </div>
          </>
        )}
        <Failure message={error} />
        <div className="group">
          <button className="line" onClick={() => open({ type: 'import' })}>
            <span>
              <ArrowUpFromLine />
              导入日程
            </span>
            <ChevronRight />
          </button>
          <button
            className="line"
            onClick={() => download({ schema: 2, entries: backupRows(entries, me) }, 'Parallel-' + iso())}
          >
            <span>
              <ArrowDownToLine />
              导出我的数据
            </span>
          </button>
          <UpdateRow />
        </div>
        {session &&
          (showLogin ? (
            <div className="form-stack">
              <p className="muted">未同步的修改会保留在此设备。再次登录相同账号后继续同步。</p>
              <div className="form-actions">
                <button className="secondary" onClick={() => setShowLogin(false)}>
                  取消
                </button>
                <button className="danger-fill" disabled={busy} onClick={() => void run(logout)}>
                  退出账户
                </button>
              </div>
            </div>
          ) : (
            <button className="text-button danger center" onClick={() => setShowLogin(true)}>
              退出登录
            </button>
          ))}
      </div>
    </Sheet>
  )
}

export function ImportPanel() {
  const { view, me, planner, close, notify } = useDesk()
  const [list, setList] = useState<Pick[]>([])
  const [checked, check] = useState(new Set<string>())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    void migrationOptions(planner)
      .then(setList)
      .catch((e) => setError(errorMessage(e)))
  }, [planner])
  const choices = list.filter((item) => available(view.data, me, item))
  const chosen = includeLabels(choices, checked)
  const dependent = new Set(
    includeLabels(
      choices,
      new Set(choices.filter((v) => v.data.kind !== 'label' && checked.has(v.from)).map((v) => v.from)),
    )
      .filter((v) => v.data.kind === 'label')
      .map((v) => v.from),
  )
  async function apply() {
    if (busy) return
    setBusy(true)
    try {
      const count = await importItems(planner, chosen)
      close()
      notify('已导入 ' + count + ' 条')
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet title="导入日程" close={close}>
      <div className="form-stack">
        <div className="form-actions">
          <label className="secondary file-select">
            选择备份
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file)
                  void file
                    .text()
                    .then((raw) => {
                      setList(readBackup(raw))
                      check(new Set())
                      setError('')
                    })
                    .catch(() => setError('请选择 Parallel 导出的 JSON 文件'))
              }}
            />
          </label>
        </div>
        <p className="muted">
          {choices.length
            ? '只勾选属于自己的内容。旧版时间可能有误，导入后可编辑。'
            : '当前浏览器没有待导入的旧日程。'}
        </p>
        <Failure message={error} />
        {choices.length > 0 && (
          <>
            <div className="group choices">
              {choices.map((item) => (
                <label className="line" key={item.from}>
                  <span>
                    {item.data.kind === 'journal' ? item.data.note : item.data.title}
                    <small>
                      {item.partner ? '原对方栏 · ' : ''}
                      {item.name}
                      {dependent.has(item.from) ? ' · 随日程导入' : ''}
                    </small>
                  </span>
                  <input
                    type="checkbox"
                    checked={checked.has(item.from) || dependent.has(item.from)}
                    disabled={dependent.has(item.from)}
                    onChange={(e) => {
                      const next = new Set(checked)
                      if (e.target.checked) next.add(item.from)
                      else next.delete(item.from)
                      check(next)
                    }}
                  />
                </label>
              ))}
            </div>
            <button className="primary" disabled={busy || !checked.size} onClick={() => void apply()}>
              导入所选 {chosen.length} 条
            </button>
          </>
        )}
      </div>
    </Sheet>
  )
}

function version(row: Row | null, labels: Labels) {
  const v = row?.value
  if (!v) return '已删除或不可用'
  if (v.kind === 'label') return ['标签', v.title, v.color, v.archived ? '已归档' : '使用中'].join(' · ')
  if (v.kind === 'journal') return dateText(v.day) + ' · ' + v.note
  const info =
    v.kind === 'plan'
      ? [
          dateText(iso(v.start), true) + ' ' + spanText([v.start, v.end]),
          v.skipped ? '已跳过' : '',
          v.guest
            ? v.answer === 'accepted'
              ? '已约好'
              : v.answer === 'declined'
                ? '已婉拒'
                : '待确认'
            : '个人计划',
        ]
      : v.kind === 'task'
        ? ['待办', v.duration + ' 分钟']
        : [
            v.kind === 'log' ? (v.hidden ? '仅复盘' : '实际记录') : v.since ? '计时中' : '已暂停',
            duration(elapsed(rangesOf(v))),
            ...rangesOf(v).map((r) => dateText(iso(r[0])) + ' ' + spanText(r)),
          ]
  return [v.title, labels.get(v.cat, row?.owner).title, ...info, v.note].filter(Boolean).join(' · ')
}

function preciseTime(t: number) {
  return clock(t) + ':' + pad(new Date(t).getSeconds())
}

function comparison(side: string, row: Row | null, labels: Labels, at?: number) {
  const v = row?.value
  if (at === undefined || !v || (v.kind !== 'timer' && v.kind !== 'log'))
    return (
      <p>
        <small>{side}</small>
        {version(row, labels)}
      </p>
    )

  const since = v.kind === 'timer' ? v.since : null
  const state = v.kind === 'log' ? (v.hidden ? '仅复盘' : '实际记录') : since ? '计时中' : '已暂停'
  const total = elapsed(rangesOf(v, at))
  const year = new Date(at).getFullYear()
  const stamp = (t: number) =>
    dateText(iso(t), new Date(t).getFullYear() !== year) + ' ' + preciseTime(t)
  const part = ([start, end]: Span) => (
    <span key={start} className="conflict-span">
      <span>{stamp(start)}</span> –{' '}
      <span>{iso(start) === iso(end) ? preciseTime(end) : stamp(end)}</span>
    </span>
  )
  const count = v.ranges.length + (since ? 1 : 0)
  const earlier = count > 2 ? count - 1 : 0
  return (
    <section className="conflict-version" aria-label={side}>
      <span className="conflict-clock">
        <strong>{side} · {state}</strong>
        {total > 0 && (
          <span>累计 <b>{total < 1000 ? '不足 1 秒' : stopwatchText(total)}</b></span>
        )}
      </span>
      <span>{v.title} · {labels.get(v.cat, row.owner).title}</span>
      {v.ranges.slice(earlier).map(part)}
      {since && <span className="conflict-span">{stamp(since)} 至今</span>}
      {!count && <span className="conflict-span">暂无计时片段</span>}
      {earlier > 0 && (
        <details>
          <summary>此前 {earlier} 段计时</summary>
          {v.ranges.slice(0, earlier).map(part)}
        </details>
      )}
      {v.note && <span>{v.note}</span>}
    </section>
  )
}

function versions({ local, remote, reason }: Conflict, labels: Labels, now: number) {
  const at = local.value?.kind === 'timer' || remote?.value?.kind === 'timer' ? now : undefined
  return (
    <>
      <h3>
        {at !== undefined && reason === 'changed'
          ? '计时有两个版本，请核对后选择'
          : messages[reason] || '需要选择保留的内容'}
      </h3>
      {comparison('本机', local, labels, at)}
      {comparison('已同步', remote, labels, at)}
    </>
  )
}

export function Conflicts() {
  const { labels, view, planner, close, notify } = useDesk()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const items = Object.entries(view.data.conflicts)
  const [at, setAt] = useState(() => planner.now())
  useEffect(() => {
    const running = Object.values(view.data.conflicts)
      .flatMap((c) => [c.local.value, c.remote?.value])
      .filter((v): v is Timer => v?.kind === 'timer' && !!v.since)
    if (!running.length) return
    // Compare both sides at one instant and tick with the stopwatch, even after sleep.
    let id: number
    const tick = () => {
      window.clearTimeout(id)
      if (document.visibilityState === 'hidden') return
      const t = planner.now()
      setAt(t)
      const next = Math.min(...running.map((v) => 1000 - (elapsed(rangesOf(v, t)) % 1000)))
      id = window.setTimeout(tick, next + 5)
    }
    tick()
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearTimeout(id)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [view.data.conflicts, planner, view.lastSync])
  async function choose(id: string, action: 'local' | 'remote' | 'copy') {
    if (busy) return
    setBusy(true)
    try {
      await planner.resolve(id, action)
      if (items.length <= 1) {
        close()
        notify('已处理这处修改')
      }
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Sheet title="确认修改" close={close}>
      <div className="form-stack">
        {!items.length && <p>所有修改都已处理。</p>}
        {items.map(([id, c]) => (
          <div className="group conflict" key={id}>
            {versions(c, labels, at)}
            <div className="form-actions">
              <button className="secondary" disabled={busy} onClick={() => void choose(id, 'remote')}>
                {c.remote?.value ? '保留同步版' : '放弃本机修改'}
              </button>
              {c.reason === 'changed' &&
                (!c.reply || c.remote?.value?.kind === 'plan') &&
                !(c.local.value?.kind === 'timer' && c.remote?.value?.kind === 'log') && (
                  <button className="primary" disabled={busy} onClick={() => void choose(id, 'local')}>
                    用本机版
                  </button>
                )}
            </div>
            {c.local.value &&
              !c.reply &&
              !['journal', 'timer', 'label'].includes(c.local.value.kind) && (
                <button className="text-button" onClick={() => void choose(id, 'copy')}>
                  本机版另存一份
                </button>
              )}
            {c.local.value?.kind === 'timer' && c.local.value.ranges.length > 0 && (
              <button className="text-button" disabled={busy} onClick={() => void choose(id, 'copy')}>
                把本机计时另存为实际记录
              </button>
            )}
          </div>
        ))}
        <Failure message={error} />
      </div>
    </Sheet>
  )
}
