import { useState, useEffect, useRef, type ReactNode, type FormEvent } from 'react'
import {
  Activity,
  Users,
  Ticket,
  ScrollText,
  RefreshCw,
  LogOut,
  Sun,
  Moon,
  Monitor,
  Copy,
  Plus,
  CheckCircle2,
  Cloud,
  Database,
  HardDrive,
  Clock3,
  ChevronRight,
  ArrowUpCircle,
  ArrowDownCircle,
  AlertCircle,
} from 'lucide-react'
import '../index.css'
import './admin.css'

const pages = ['服务总览', '账号与配对', '注册与邀请', '活动与日志']
const icons = [Activity, Users, Ticket, ScrollText]
const policies = { open: '开放注册', invite: '仅限邀请码', closed: '关闭注册' }
const events = { push: '上传变更', pull: '拉取更新', exception: '服务异常', storage: '存储错误' }
const levels = { info: '正常', warn: '警告', error: '错误' }
type User = {
  id: string
  email: string
  name: string
  created: number | null
  seen: number
  synced: number | null
  partner: string | null
  partnerId: string | null
  sessions: { id: string; expires: number }[]
}
type Code = {
  code: string
  note: string
  quota: number
  expires: number
  revoked: number
  uses: { email: string; at: number }[]
}
type Entry = {
  at: number
  level: keyof typeof levels
  event: keyof typeof events
  status: number
  ms: number
  email: string | null
}
type State = {
  remaining: number
  users: User[]
  codes: Code[]
  policy: keyof typeof policies
  logs: Entry[]
  version: string
  time: number
  uptime: number
  size: number
  free: number
  writable: boolean
  records: { plans: number; total: number }
}
type Action = { route: string; title: string; detail: string; body?: Record<string, unknown> }
type Confirm = (a: Action) => void
const date = (t?: number | null) =>
  t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '未记录'
const bytes = (v: number) =>
  v >= 2 ** 30 ? (v / 2 ** 30).toFixed(1) + ' GB' : (v / 2 ** 20).toFixed(2) + ' MB'
const last = (u: User) => Math.max(u.seen, u.synced || 0)

async function api(path: string, body?: object) {
  const r = await fetch(
    '/api/admin/' + path,
    body
      ? {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      : { cache: 'no-store' },
  )
  if (!r.ok) throw Error(String(r.status))
  return r.json()
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <div className="adm-box">{children}</div>
    </section>
  )
}
function Overview({ data: d }: { data: State }) {
  const metrics = [
    ['账号', d.users.length],
    ['已配对', d.users.filter((u) => u.partner).length / 2 + ' 对'],
    ['活跃会话', d.users.reduce((n, u) => n + u.sessions.length, 0)],
    ['日程 / 总记录', d.records.plans + ' / ' + d.records.total],
  ]
  const hours = Math.floor(d.uptime / 3600)
  const latest = d.users.reduce((t, u) => Math.max(t, u.synced || 0), 0)
  return (
    <>
      <div className="adm-summary">
        <Cloud />
        <div>
          <strong>{d.writable ? '同步服务运行中' : '请检查存储权限'}</strong>
          <small>Parallel {d.version}</small>
        </div>
      </div>
      <div className="adm-metrics">
        {metrics.map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <b>{v}</b>
          </div>
        ))}
      </div>
      <Group title="运行状态">
        <div>
          <Clock3 />
          运行时长
          <span>
            {Math.floor(hours / 24)} 天 {hours % 24} 小时 {Math.floor(d.uptime / 60) % 60} 分{' '}
            {d.uptime % 60} 秒
          </span>
        </div>
        <div>
          <Monitor />
          服务器时间<span>{date(d.time)}</span>
        </div>
        <div>
          <RefreshCw />
          最近同步<span>{latest ? date(latest) : '暂无同步'}</span>
        </div>
      </Group>
      <Group title="存储与健康">
        <div>
          <Database />
          SQLite 数据库<span>{bytes(d.size)}</span>
        </div>
        <div>
          <HardDrive />
          磁盘可用空间<span>{bytes(d.free)}</span>
        </div>
        <div>
          <CheckCircle2 />
          数据库读取<span className="adm-good">正常</span>
        </div>
        <div>
          <CheckCircle2 />
          数据目录
          <span className={d.writable ? 'adm-good' : 'adm-red'}>
            {d.writable ? '可写' : '只读'}
          </span>
        </div>
      </Group>
    </>
  )
}
function Accounts({ data, confirm }: { data: State; confirm: Confirm }) {
  const [q, query] = useState('')
  const users = data.users.filter((u) =>
    [u.email, u.name, u.partner].join(' ').toLowerCase().includes(q.trim().toLowerCase()),
  )
  return (
    <>
      <input
        type="search"
        placeholder="搜索邮箱、昵称或配对对象"
        aria-label="搜索账号"
        value={q}
        onChange={(e) => query(e.target.value)}
      />
      <Group title={'账号 · ' + users.length}>
        {users.map((u) => {
          const act = (route: string, title: string, detail: string, session?: string) =>
            confirm({
              route,
              title,
              detail: u.email + ' · ' + detail,
              body: { id: u.id, partnerId: u.partnerId, session },
            })
          return (
            <details key={u.id}>
              <summary>
                <b className="adm-avatar">{Array.from(u.name)[0]}</b>
                <div className="adm-grow">
                  <strong>{u.name}</strong>
                  <small>{u.email}</small>
                </div>
                <div className="adm-meta">
                  {u.sessions.length} 个会话
                  <small>{u.partner ? '已配对 · ' + u.partner : '未配对'}</small>
                </div>
                <ChevronRight />
              </summary>
              <div className="adm-detail">
                <small>
                  <span>创建时间　{date(u.created)}</span>
                  <span>最近活跃　{date(last(u))}</span>
                  <span>最近同步　{date(u.synced)}</span>
                </small>
                {u.sessions.map((s) => (
                  <div className="adm-flex" key={s.id}>
                    <div>
                      会话 {s.id.slice(0, 6)}
                      <small>{date(s.expires)} 到期</small>
                    </div>
                    <button
                      onClick={() =>
                        act(
                          'kick',
                          '结束会话',
                          '仅结束会话 ' + s.id.slice(0, 6) + '，该设备需要重新登录。',
                          s.id,
                        )
                      }
                    >
                      下线
                    </button>
                  </div>
                ))}
                <div className="adm-actions">
                  <button
                    onClick={() =>
                      act('reset', '重置密码', '保存后所有设备都需要使用新密码重新登录。')
                    }
                  >
                    重置密码
                  </button>
                  {!!u.sessions.length && (
                    <button
                      className="adm-red"
                      onClick={() => act('all', '全部下线', '立即结束此账号的所有会话。')}
                    >
                      全部下线
                    </button>
                  )}
                  {u.partner && (
                    <button
                      className="adm-red"
                      onClick={() =>
                        act(
                          'unpair',
                          '解除配对',
                          '解除与 ' + u.partner + ' 的配对。双方保留各自日程，共享和互动将结束。',
                        )
                      }
                    >
                      解除配对
                    </button>
                  )}
                </div>
              </div>
            </details>
          )
        })}
        {!users.length && <div>没有匹配的账号</div>}
      </Group>
    </>
  )
}
function Invitations({ data, confirm }: { data: State; confirm: Confirm }) {
  const [copied, setCopied] = useState('')
  return (
    <>
      <Group title="注册策略">
        {Object.entries(policies).map(([key, name]) => (
          <button
            key={key}
            className="adm-option"
            aria-pressed={key === data.policy}
            disabled={key === data.policy}
            onClick={() =>
              confirm({
                route: 'policy',
                title: '更改注册策略',
                detail: '切换至「' + name + '」。现有账号仍可正常登录和同步。',
                body: { policy: key },
              })
            }
          >
            {name}
            {key === data.policy && <CheckCircle2 />}
          </button>
        ))}
      </Group>
      <div className="adm-flex adm-heading">
        <h2>注册邀请码 · {data.codes.length}</h2>
        <button
          className="adm-primary"
          onClick={() =>
            confirm({
              route: 'create',
              title: '创建邀请码',
              detail: '仅用于新账号注册，不影响用户配对。',
            })
          }
        >
          <Plus />
          创建邀请码
        </button>
      </div>
      <div className="adm-box">
        {data.codes.map((c) => {
          const status = c.revoked
            ? '已停用'
            : c.expires <= data.time
              ? '已过期'
              : c.uses.length >= c.quota
                ? '已用完'
                : '可使用'
          return (
            <article key={c.code}>
              <div className="adm-flex">
                <div>
                  <strong>{c.note || '未命名'}</strong>
                  <small>{c.code}</small>
                </div>
                {status === '可使用' ? (
                  <div className="adm-actions">
                    <button
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(c.code)
                          setCopied(c.code)
                        } catch {
                          setCopied('!' + c.code)
                        }
                      }}
                    >
                      <Copy />
                      {copied === c.code
                        ? '已复制'
                        : copied === '!' + c.code
                          ? '请手动复制'
                          : '复制'}
                    </button>
                    <button
                      className="adm-red"
                      onClick={() =>
                        confirm({
                          route: 'revoke',
                          title: '停用邀请码',
                          detail: c.code + ' 将立即失效，已注册账号不受影响。',
                          body: { code: c.code },
                        })
                      }
                    >
                      停用
                    </button>
                  </div>
                ) : (
                  <small>{status}</small>
                )}
              </div>
              <small>
                已用 {c.uses.length} / {c.quota} 次　{date(c.expires)} 到期
              </small>
              {!!c.uses.length && (
                <details>
                  <summary>
                    使用记录
                    <ChevronRight />
                  </summary>
                  {c.uses.map((r) => (
                    <small key={r.email}>
                      {r.email}　{date(r.at)}
                    </small>
                  ))}
                </details>
              )}
            </article>
          )
        })}
        {!data.codes.length && <div>暂无邀请码</div>}
      </div>
    </>
  )
}
function Logs({ logs }: { logs: Entry[] }) {
  const [level, setLevel] = useState(''),
    [q, query] = useState('')
  const matches = logs.filter(
    (l) =>
      (!level || l.level === level) &&
      [l.email, l.event, events[l.event], l.status, levels[l.level]]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  )
  const [count, more] = useState(50)
  return (
    <>
      <div className="adm-flex">
        <input
          type="search"
          aria-label="搜索日志"
          placeholder="搜索账号、事件或状态码"
          value={q}
          onChange={(e) => query(e.target.value)}
        />
        <select aria-label="日志级别" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">全部级别</option>
          {Object.entries(levels).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <Group title={'近期记录 · ' + matches.length}>
        {matches.slice(0, count).map((l, i) => (
          <div key={i}>
            {l.level !== 'info' ? (
              <AlertCircle className="adm-red" />
            ) : l.event === 'push' ? (
              <ArrowUpCircle />
            ) : (
              <ArrowDownCircle />
            )}
            <div className="adm-grow">
              <strong>{events[l.event]}</strong>
              <small>{l.email || '系统服务'}</small>
            </div>
            <div className="adm-meta">
              <b className={l.level === 'info' ? 'adm-good' : 'adm-red'}>
                {levels[l.level]} {l.status}
              </b>{' '}
              · {l.ms} ms<small>{date(l.at)}</small>
            </div>
          </div>
        ))}
        {!matches.length && <div>暂无匹配的记录</div>}
        {count < matches.length && <button onClick={() => more(count + 50)}>显示更多</button>}
      </Group>
    </>
  )
}

export function Panel() {
  const [data, set] = useState<State | null>(null),
    [ready, loaded] = useState(false),
    [busy, working] = useState(false),
    [error, fail] = useState('')
  const [page, select] = useState(0),
    [action, confirm] = useState<Action | null>(null)
  const [theme, apply] = useState(localStorage.getItem('admin-theme') || 'auto')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('admin-theme', theme)
  }, [theme])
  useEffect(() => {
    if (action) dialog.current?.showModal()
  }, [action])
  async function request(route = 'state', body?: object) {
    working(true)
    fail('')
    try {
      if (route !== 'state') await api(route, body)
      confirm(null)
      if (route === 'logout') {
        set(null)
        select(0)
      } else set(await api('state'))
    } catch (e) {
      const code = (e as Error).message
      if (code === '401') {
        set(null)
        confirm(null)
        select(0)
        if (route === 'login') fail('管理员令牌不正确。')
        else if (ready) fail('会话已过期，请重新登录。')
      } else
        fail(
          code === '429'
            ? '尝试次数过多，请稍后再试。'
            : code === '409'
              ? '数据已经变化，请刷新后重试。'
              : '操作失败，请检查输入和服务连接。',
        )
    } finally {
      working(false)
      loaded(true)
    }
  }
  useEffect(() => {
    void api('state')
      .then(set)
      .catch((e) => {
        if (e.message !== '401') fail('无法读取服务状态，请刷新。')
      })
      .finally(() => loaded(true))
  }, [])
  useEffect(() => {
    if (!data) return
    const timer = setTimeout(() => {
      set(null)
      confirm(null)
      fail('请重新登录。')
    }, data.remaining)
    const check = () => {
      if (!document.hidden)
        void api('state').catch((e) => {
          if (e.message === '401') {
            set(null)
            confirm(null)
          }
        })
    }
    document.addEventListener('visibilitychange', check)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [data])
  const next = theme === 'auto' ? 'light' : theme === 'light' ? 'dark' : 'auto'
  const Theme = theme === 'auto' ? Monitor : theme === 'light' ? Sun : Moon
  const toggle = (
    <button title="切换外观" aria-label="切换外观" onClick={() => apply(next)}>
      <Theme />
      {theme === 'auto' ? '跟随系统' : theme === 'light' ? '浅色' : '深色'}
    </button>
  )
  const brand = (
    <div className="adm-brand">
      <img src="/favicon.svg" alt="" />
      Parallel
    </div>
  )
  const warning = error && (
    <p role="alert" className="adm-red">
      {error}
    </p>
  )
  if (!ready) return null
  if (!data)
    return (
      <main className="adm-login">
        {toggle}
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void request('login', { token: new FormData(e.currentTarget).get('token') })
          }}
        >
          {brand}
          <h1>同步管理</h1>
          <p>使用管理员令牌登录此服务器</p>
          <input
            name="token"
            type="password"
            required
            autoComplete="current-password"
            placeholder="管理员令牌"
            aria-label="管理员令牌"
          />
          {warning}
          <button className="adm-primary" disabled={busy}>
            登录
          </button>
        </form>
      </main>
    )
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!action) return
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    void request(action.route, {
      ...action.body,
      ...fields,
      ...(action.route === 'create'
        ? { days: Number(fields.days), count: Number(fields.count) }
        : {}),
    })
  }
  return (
    <div className="adm-shell">
      <aside>
        {brand}
        <nav>
          {pages.map((label, i) => {
            const Icon = icons[i]
            return (
              <button
                key={label}
                aria-current={i === page ? 'page' : undefined}
                onClick={() => {
                  select(i)
                  fail('')
                }}
              >
                <Icon />
                {label}
              </button>
            )
          })}
        </nav>
        <footer>
          {toggle}
          <button disabled={busy} onClick={() => void request('logout', {})}>
            <LogOut />
            退出
          </button>
        </footer>
      </aside>
      <main key={page}>
        <header>
          <h1>{pages[page]}</h1>
          <button disabled={busy} onClick={() => void request()}>
            <RefreshCw />
            刷新
          </button>
        </header>
        {!action && warning}
        {page === 0 ? (
          <Overview data={data} />
        ) : page === 1 ? (
          <Accounts data={data} confirm={confirm} />
        ) : page === 2 ? (
          <Invitations data={data} confirm={confirm} />
        ) : (
          <Logs logs={data.logs} />
        )}
      </main>
      {action && (
        <dialog
          ref={dialog}
          aria-labelledby="adm-title"
          onCancel={(e) => {
            if (busy) e.preventDefault()
            else {
              confirm(null)
              fail('')
            }
          }}
        >
          <form onSubmit={submit}>
            <h1 id="adm-title">{action.title}</h1>
            <p>{action.detail}</p>
            {action.route === 'reset' && (
              <label>
                新密码
                <input
                  required
                  name="password"
                  type="password"
                  minLength={8}
                  maxLength={256}
                  autoComplete="new-password"
                  placeholder="至少 8 位"
                />
              </label>
            )}
            {action.route === 'create' && (
              <>
                <label>
                  备注
                  <input name="note" maxLength={80} placeholder="选填" />
                </label>
                <div className="adm-flex">
                  <label>
                    可用次数
                    <input
                      name="count"
                      required
                      type="number"
                      min={1}
                      max={10000}
                      defaultValue={1}
                    />
                  </label>
                  <label>
                    有效天数
                    <input name="days" required type="number" min={1} max={3650} defaultValue={7} />
                  </label>
                </div>
              </>
            )}
            {warning}
            <div className="adm-flex">
              <button
                disabled={busy}
                type="button"
                onClick={() => {
                  confirm(null)
                  fail('')
                }}
              >
                取消
              </button>
              <button
                className={
                  ['policy', 'create'].includes(action.route) ? 'adm-primary' : 'adm-destructive'
                }
                disabled={busy}
              >
                确认{action.title}
              </button>
            </div>
          </form>
        </dialog>
      )}
    </div>
  )
}
