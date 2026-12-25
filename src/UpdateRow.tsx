import { useEffect, useState } from 'react'
import { ChevronRight, CircleArrowDown, List, RotateCw } from 'lucide-react'
import { Switch } from './Switch.tsx'
import { desktop } from './desktop.ts'
import { latestPage, pageVersion } from './releasePage.ts'
import { useDesk } from './workspace.ts'

// The desktop loads a hosted calendar. A new JS or CSS bundle may be
// published without changing either the installer or the web version.
function assets(doc: Document) {
  return Array.from(doc.querySelectorAll('script[type="module"][src],link[rel="stylesheet"]'))
    .map((el) => el.getAttribute('src') || el.getAttribute('href') || '')
    .filter((path) => path.startsWith('/assets/'))
    .sort()
    .join('|')
}

async function checkPage(signal: AbortSignal) {
  const current = pageVersion(document)
  if (!current) return 'unavailable'
  const doc = await latestPage(signal)
  if (!doc) return 'unavailable'
  const latest = pageVersion(doc)
  if (!latest || !/^\d+\.\d+\.\d+$/.test(latest)) return 'unavailable'
  const local = assets(document)
  const remote = assets(doc)
  if (local && !remote) return 'unavailable'
  if (latest.localeCompare(current, 'en', { numeric: true }) > 0) return latest
  return latest === current && local && remote && local !== remote ? latest : 'current'
}

export function UpdateRow() {
  const { host, info } = desktop()
  const { updates, showNotes } = useDesk()
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState('')
  const [reload, setReload] = useState('')
  const version = host ? info?.version : pageVersion(document)
  const release = updates?.ready || reload || pageVersion(document) || version
  const notes = release && (
    <button type="button" className="line release-row" onClick={() => showNotes(release)}>
      <span>
        <List />
        更新日志
      </span>
      <span>
        <small>{release}</small>
        <ChevronRight />
      </span>
    </button>
  )
  useEffect(() => {
    if (!checking) return
    let active = true
    const controller = new AbortController()
    let native: string | undefined = host ? undefined : ''
    let page: Awaited<ReturnType<typeof checkPage>> | undefined
    const finish = (message: string) => {
      if (!active) return
      active = false
      setResult(message)
      setChecking(false)
    }
    const report = () => {
      if (!active || native === undefined || !page) return
      if (page !== 'unavailable' && page !== 'current') {
        setReload(page)
        const extra = native && native !== '已是最新版本。' ? native : ''
        finish('日历界面有更新，刷新后生效。' + extra)
      } else if (page === 'unavailable') {
        finish(
          native === '已是最新版本。'
            ? '客户端已是最新版本，暂时无法检查日历界面。'
            : native || '无法检查更新，请检查网络后重试。',
        )
      } else finish(native || '已是最新版本。')
    }
    const receive = (e: MessageEvent) => {
      const prefix = 'updates:result:'
      if (typeof e.data === 'string' && e.data.startsWith(prefix)) {
        native = e.data.slice(prefix.length)
        report()
      }
    }
    const webTimeout = window.setTimeout(() => controller.abort(), 12000)
    const timeout = window.setTimeout(() => {
      native = '客户端检查超时，请稍后再试。'
      report()
    }, 90000)
    void checkPage(controller.signal)
      .catch(() => 'unavailable' as const)
      .then((status) => {
        page = status
        report()
      })
    if (host) {
      host.addEventListener('message', receive)
      try {
        host.postMessage('updates:check')
      } catch {
        native = '无法连接客户端，请重新打开 Parallel。'
        report()
      }
    }
    return () => {
      active = false
      controller.abort()
      window.clearTimeout(webTimeout)
      window.clearTimeout(timeout)
      host?.removeEventListener('message', receive)
    }
  }, [checking, host])
  if (host && info && !info.installed)
    return (
      <>
        <div className="line">
          <span>Windows 便携版</span>
          <small>当前版本 {version}</small>
        </div>
        {notes}
      </>
    )
  return (
    <>
      <button
        type="button"
        className="line update-row"
        disabled={updates?.restarting || (checking && !updates?.restart)}
        aria-busy={updates?.restarting || checking}
        onClick={() => {
          if (updates?.restart) return updates.restart()
          if (reload) return window.location.reload()
          if (host && !info) {
            setResult('请按 Alt + 空格，在窗口菜单里查看版本并选择「检查更新」。')
            return
          }
          setResult('')
          setChecking(true)
        }}
      >
        {updates?.restart ? (
          <span className="restart-label">
            <RotateCw />
            {updates.restarting ? '正在重启…' : '重启并更新'}
          </span>
        ) : (
          <span>
            <CircleArrowDown />
            {checking ? '正在检查…' : reload ? '刷新以更新' : '检查更新'}
          </span>
        )}
        <small>{host ? (version ? '当前版本 ' + version : 'Windows') : '网页版 ' + version}</small>
      </button>
      {notes}
      {updates && (
        <label className="line">
          <span>
            自动更新<small>后台下载，退出后安装</small>
          </span>
          <Switch
            aria-label="自动更新"
            checked={updates.automatic}
            disabled={updates.restarting}
            onChange={() => host?.postMessage('updates:toggle')}
          />
        </label>
      )}
      {updates?.restartError && !checking ? (
        <p className="problem" role="alert">
          {updates.restartError}
        </p>
      ) : updates?.ready ? (
        <p className="muted" role="status">
          Parallel {updates.ready} 已下载。
          {!updates.restart && '右键托盘图标选择「退出 Parallel」，安装完成后重新打开。'}
        </p>
      ) : (
        result && (
          <p className="muted" role="status">
            {result}
          </p>
        )
      )}
    </>
  )
}
