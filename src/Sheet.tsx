import { useId, useRef, useLayoutEffect } from 'react'
import type { ReactNode } from 'react'
import { X } from 'lucide-react'

export function Sheet({
  title,
  children,
  close,
  wide = false,
  focusTitle = false,
}: {
  title: string
  children: ReactNode
  close: () => void
  wide?: boolean
  focusTitle?: boolean
}) {
  const heading = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    const vp = window.visualViewport
    const resize = () => {
      el.style.setProperty(
        '--keyboard',
        Math.max(0, window.innerHeight - (vp?.height || window.innerHeight) - (vp?.offsetTop || 0)) +
          'px',
      )
      el.style.setProperty('--viewport', (vp?.height || window.innerHeight) + 'px')
    }
    resize()
    vp?.addEventListener('resize', resize)
    vp?.addEventListener('scroll', resize)
    return () => {
      vp?.removeEventListener('resize', resize)
      vp?.removeEventListener('scroll', resize)
      el.close()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      className={'sheet' + (wide ? ' wide' : '')}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.stopPropagation()
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="sheet-wrap">
        <div className="sheet-head">
          <h2 id={heading} tabIndex={focusTitle ? -1 : undefined}>{title}</h2>
          <button type="button" aria-label="关闭" className="icon light" onClick={close}>
            <X />
          </button>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </dialog>
  )
}
