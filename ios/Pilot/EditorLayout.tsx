import type { ComponentProps, PropsWithChildren } from 'react'

export function TimeRow({ children }: PropsWithChildren) {
  return <div className="pilot-time-row">{children}</div>
}

export function TimeInput(props: ComponentProps<'input'>) {
  // Already in local calendar time. Avoid Date.parse, UTC conversion, and the
  // host locale's variable date order or AM/PM suffix. The real input remains
  // the only accessible control and covers the full touch and focus target.
  const local = String(props.value ?? '')
  return (
    <label className="pilot-field">
      <span className="pilot-value" aria-hidden="true">
        {props.type === 'date' ? local.replaceAll('-', '/') : local}
      </span>
      <input
        {...props}
        onClick={(event) => {
          if (!document.documentElement.hasAttribute('data-mac')) return
          // On desktop some engines open a picker only from the small icon.
          // Leave the default click untouched where showPicker isn't supported.
          try { event.currentTarget.showPicker?.() } catch { /* native fallback */ }
        }}
      />
    </label>
  )
}
