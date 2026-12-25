import { useEffect, useState } from 'react'
import { ChevronLeft, Globe, Link2, Monitor } from 'lucide-react'
import { Failure, Sheet } from './Editors.tsx'
import { desktop } from './desktop.ts'
import { ofKind } from './model.ts'
import { serverTarget, type ServerTarget } from './serverLink.ts'
import { useDesk } from './workspace.ts'

const problems: Record<string, string> = {
  invalid: '请检查服务器地址，只能填写站点根地址。',
  unreachable: '无法连接。请检查网络、服务器地址和 HTTPS 证书后重试。',
  incompatible: '没有检测到 Parallel 日历，请检查网页和同步服务是否部署在同一地址。',
  save: '无法记住服务器地址，请检查本机的存储空间和写入权限。',
  timeout: '连接超时，请稍后重试。',
  storage: '本机内容尚未保存，请稍后重试。',
  timer: '请先结束当前计时，再切换日历。',
}

export function ServerSettings({ back }: { back: () => void }) {
  const { close, planner, view, me, entries } = useDesk()
  const { info, host } = desktop()
  const local = !!info?.localOnly
  const [text, setText] = useState('')
  const [target, setTarget] = useState<ServerTarget>()
  const [id, setId] = useState('')
  const [error, setError] = useState('')
  const hasTimer = ofKind(entries, 'timer').some((t) => t.owner === me)
  const pending = Object.keys(view.data.pending).length + Object.keys(view.data.conflicts).length

  // The local page asks the desktop to check the origin without sending
  // the invitation. Only a still-open dialog may complete the switch.
  useEffect(() => {
    if (!id || !host) return
    let active = true
    const fail = (reason: string) => {
      if (!active) return
      setError(problems[reason] || problems.unreachable)
      setId('')
    }
    const open = async () => {
      try {
        await planner.prepareForRestart()
        if (!active) return
        if (hasTimer) return fail('timer')
        host.postMessage(local ? 'server:open|' + id + '|' + target?.code : 'server:local|' + id)
      } catch {
        fail('storage')
      }
    }
    const receive = (e: MessageEvent) => {
      if (typeof e.data !== 'string') return
      const [command, key, reason] = e.data.split('|')
      if (key !== id) return
      if (command === 'server:error') fail(reason)
      if (command === 'server:ready' && local && target) void open()
    }
    const timeout = window.setTimeout(() => fail('timeout'), 16000)
    host.addEventListener('message', receive)
    if (hasTimer) fail('timer')
    else if (local && target) host.postMessage('server:check|' + id + '|' + target.origin)
    else if (!local) void open()
    return () => {
      active = false
      window.clearTimeout(timeout)
      host.removeEventListener('message', receive)
    }
  }, [id, host, local, target, planner, hasTimer])

  const edit = () => {
    setError('')
    if (target) setTarget(undefined)
    else back()
  }
  return (
    <Sheet title={!local ? '同步服务器' : target ? '确认服务器' : '双人同步'} close={close}>
      <form
        className="form-stack server-settings"
        data-account-editing="true"
        onSubmit={(e) => {
          e.preventDefault()
          if (id) return
          setError('')
          if (local && !target) {
            try {
              setTarget(serverTarget(text))
            } catch (e) {
              if (e instanceof Error) setError(e.message)
            }
          } else if (hasTimer) setError(problems.timer)
          else setId(crypto.randomUUID())
        }}
      >
        {local && !target ? (
          <label className="field">
            <h3>服务器地址或邀请链接</h3>
            <input
              aria-label="服务器地址或邀请链接"
              autoComplete="off"
              spellCheck={false}
              autoCapitalize="none"
              placeholder="https://calendar.example.org"
              value={text}
              onChange={(e) => {
                setText(e.target.value)
                setError('')
              }}
            />
            <span className="muted">
              粘贴搭档发来的完整链接，或输入自建日历的网址。
            </span>
          </label>
        ) : (
          <>
            <div className="server-origin">
              {target?.code ? <Link2 /> : <Globe />}
              <div>
                <small>{!local ? '当前服务器' : target?.code ? '邀请来自' : '即将连接'}</small>
                <strong dir="ltr">{local ? target?.origin : location.origin}</strong>
              </div>
            </div>
            {local ? (
              <p className="muted">
                {target?.code
                  ? '请先与搭档核对地址，登录后再确认加入。'
                  : '请确认这是你信任的 Parallel 站点。'}
                <br />本机日程会保留，不会自动上传。
              </p>
            ) : (
              <p className="muted">
                切回本机不会退出账户或解除配对。要更换服务器，请从本机日历重新连接。
                {pending > 0 && '还有 ' + pending + ' 项修改待处理，重新连接此站点后可继续同步。'}
              </p>
            )}
          </>
        )}
        {info?.serverEnv && <p className="muted">启动地址由环境变量指定，本次切换仅在退出前有效。</p>}
        <Failure message={error} />
        <div className="form-actions">
          <button type="button" className="secondary" disabled={!!id} onClick={edit}>
            <ChevronLeft />
            {target ? '修改地址' : '返回'}
          </button>
          <button type="submit" className="primary" disabled={!!id || (local && !text.trim())}>
            {id ? (
              local ? (
                '正在连接…'
              ) : (
                '正在切换…'
              )
            ) : !local ? (
              <>
                <Monitor />
                切回本机
              </>
            ) : target ? (
              '确认连接'
            ) : (
              '下一步'
            )}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
