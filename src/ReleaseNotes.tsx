import { useEffect, useState } from 'react'
import { Sheet } from './Sheet.tsx'
import type { UpdateState } from './desktop.ts'
import { latestPage } from './releasePage.ts'

function changes(doc: Document, version: string) {
  return Array.from(doc.querySelectorAll<HTMLMetaElement>('meta[name="parallel-change"]'))
    .filter((item) => item.dataset.version === version)
    .map((item) => item.content.trim())
    .filter(Boolean)
}

export function ReleaseNotes({
  version,
  pending,
  updates,
  close,
}: {
  version: string
  pending: boolean
  updates?: UpdateState
  close: () => void
}) {
  const [lines, setLines] = useState(() => changes(document, version))
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (lines.length || failed) return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 10000)
    let active = true
    // An already open calendar may predate the downloaded installer.
    void latestPage(controller.signal)
      .then((doc) => doc && changes(doc, version))
      .catch(() => undefined)
      .then((items) => {
        window.clearTimeout(timeout)
        if (!active) return
        if (items?.length) setLines(items)
        else setFailed(true)
      })
    return () => {
      active = false
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [failed, lines, version])
  return (
    <Sheet title="更新日志" close={close}>
      <div className="form-stack release-notes">
        <h3>Parallel {version}</h3>
        {lines.length ? (
          <ul>
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        ) : failed ? (
          <>
            <p role="status" className="muted">
              暂时无法读取这个版本的更新日志。
            </p>
            <button className="secondary" onClick={() => setFailed(false)}>
              重试
            </button>
          </>
        ) : (
          <p role="status" className="muted">
            正在读取更新日志…
          </p>
        )}
        {updates?.restartError && (
          <p className="problem" role="alert">
            {updates.restartError}
          </p>
        )}
        {pending &&
          (updates?.restart ? (
            <button
              className="primary full"
              disabled={updates.restarting}
              onClick={updates.restart}
            >
              {updates.restarting ? '正在重启…' : '重启并更新'}
            </button>
          ) : (
            <p className="muted">
              已下载。右键托盘图标选择「退出 Parallel」即可安装，安装完成后重新打开。
            </p>
          ))}
      </div>
    </Sheet>
  )
}
