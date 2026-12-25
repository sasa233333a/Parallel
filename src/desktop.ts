import { useEffect, useState } from 'react'
import type { Planner } from './sync.ts'

export type WebView = {
  postMessage(message: string): void
  addEventListener(type: 'message', fn: (e: MessageEvent) => void): void
  removeEventListener(type: 'message', fn: (e: MessageEvent) => void): void
}

export function desktop() {
  const w = window as Window & {
    chrome?: { webview?: WebView }
    parallelDesktop?: { version: string; installed: boolean; localOnly?: boolean; serverSettings?: boolean; serverEnv?: boolean; restartUpdate?: boolean }
  }
  return { host: w.chrome?.webview, info: w.parallelDesktop }
}

export type UpdateState = {
  automatic: boolean
  ready: string
  upgraded?: string
  restart?: () => void
  restarting?: boolean
  restartError?: string
}

export function useDesktopUpdates(showNotes: (version: string) => void, planner: Planner) {
  const { host, info } = desktop()
  const [state, setState] = useState<UpdateState>()
  const [requested, request] = useState('')
  const [error, setError] = useState('')
  const [upgraded] = useState(() => {
    if (!host || !info?.installed) return
    try {
      const previous = localStorage.getItem('parallel-desktop-version')
      if (previous ? previous !== info.version : localStorage.getItem('duallog-view-2'))
        return info.version
    } catch {
      // The account still offers the release notes when storage is disabled.
    }
  })
  useEffect(() => {
    if (!host || !info?.installed) return
    try {
      localStorage.setItem('parallel-desktop-version', info.version)
    } catch {
      /* version reminders are optional */
    }
    const receive = (e: MessageEvent) => {
      if (typeof e.data !== 'string') return
      const notes = /^updates:notes:(\d+\.\d+\.\d+)$/.exec(e.data)
      if (notes) return showNotes(notes[1])
      const prefix = 'updates:restart-error:'
      if (e.data.startsWith(prefix)) {
        request('')
        setError(e.data.slice(prefix.length))
        return
      }
      const match = /^updates:state:(on|off)\|(\d+\.\d+\.\d+)?$/.exec(e.data)
      if (match) {
        setState({ automatic: match[1] === 'on', ready: match[2] || '', upgraded })
        setError('')
      }
    }
    host.addEventListener('message', receive)
    host.postMessage('updates:read')
    return () => host.removeEventListener('message', receive)
  }, [host, info, showNotes, upgraded])
  const ready = state?.ready
  useEffect(() => {
    if (!requested || !host || !info?.installed || !info.restartUpdate) return
    let active = true
    const fail = (message: string) => {
      if (active) {
        request('')
        setError(message)
      }
    }
    const timeout = window.setTimeout(() => fail('客户端未响应，请重试。'), 10000)
    void planner.prepareForRestart().then(
      () => {
        if (!active) return
        if (requested !== ready) return fail('更新版本已变化，请重新检查。')
        // A tray notification can open release notes over an unfinished editor.
        for (const dialog of document.querySelectorAll('dialog[open]')) {
          if (!dialog.querySelector('.release-notes, [data-account-editing="false"]'))
            return fail('请先保存或关闭正在编辑的内容。')
        }
        try {
          host.postMessage('updates:restart:' + requested)
        } catch {
          fail('无法连接客户端，请重试。')
        }
      },
      () => fail('本机保存尚未完成，请稍后重试。'),
    )
    return () => {
      active = false
      window.clearTimeout(timeout)
    }
  }, [requested, ready, planner, host, info])
  if (!state) return
  return {
    ...state,
    restarting: !!requested,
    restartError: error,
    restart:
      ready && info?.installed && info.restartUpdate
        ? () => {
            setError('')
            request(ready)
          }
        : undefined,
  }
}
