import { Sheet } from '../../src/Sheet.tsx'
import { useDesk } from '../../src/workspace.ts'

export function Account() {
  const { close, view } = useDesk()
  return (
    <Sheet title="Parallel" close={close}>
      <div className="form-stack">
        <div className="group setting-group">
          <div className="setting-row">日程与计时<span>仅存本机</span></div>
          <div className="setting-row">同步与在线更新<span>未启用</span></div>
        </div>
        <p className="muted">首次打开已加入示例计划和待办，可点开编辑或删除。移除 App 会同时移除本机日程。</p>
        {view.status === 'storage' && (
          <>
            <p role="alert">无法读写本机日程，请检查可用空间。重新载入会放弃未保存的输入。</p>
            <button className="secondary" onClick={() => location.reload()}>重新载入</button>
          </>
        )}
      </div>
    </Sheet>
  )
}

// No server-originated conflicts, import or release screens in this build.
export { Account as Conflicts, Account as ImportPanel }
export function ReleaseNotes() { return null }
export function pageVersion() { return '' }
export function desktop() { return { info: { localOnly: true } } }
export function useDesktopUpdates() { return undefined }
