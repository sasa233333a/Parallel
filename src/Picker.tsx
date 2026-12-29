import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronsUpDown } from 'lucide-react'
import './Picker.css'

type Option = { value: string; text: string; icon?: ReactNode; detail?: string; summary?: string }
type Props = {
  label: string
  value: string
  options: Option[]
  onPick: (value: string) => void
  variant?: 'setting' | 'hour' | 'field'
}

// Measure the actual menu, including wrapped titles. The top layer keeps it
// clear of the sheet's scroll clipping and the on-screen keyboard.
function position(menu: HTMLDialogElement, button: HTMLButtonElement) {
  const vp = window.visualViewport
  const style = window.getComputedStyle(menu)
  const safe = (key: string) => Math.max(10, parseFloat(style.getPropertyValue(key)) || 0)
  const left = (vp?.offsetLeft ?? 0) + 10
  const top = (vp?.offsetTop ?? 0) + safe('--safe-t')
  const width = (vp?.width ?? window.innerWidth) - 20
  const height = (vp?.height ?? window.innerHeight) - safe('--safe-t') - safe('--safe-b')
  const rect = button.getBoundingClientRect()
  const below = top + height - rect.bottom - 5
  const above = rect.top - 5 - top
  menu.style.setProperty('--menu-width', width + 'px')
  const list = menu.firstElementChild as HTMLElement
  const row = (list.firstElementChild as HTMLElement)?.offsetHeight || 36
  // Read the resolved inset; the radius tokens can contain calc() expressions.
  const margin = parseFloat(window.getComputedStyle(list).marginTop || '0')
  const frame = 2 * (parseFloat(style.borderTopWidth || '0') + margin)
  const ideal = Math.min(360, height, list.scrollHeight + frame)
  const up = below < ideal && above > below
  const space = up ? above : below
  const available = Math.min(ideal, space >= 3 * row + frame ? space : height) - frame
  // Set the height once. Temporarily expanding a scrolled list resets its last row.
  const rows = Math.floor(available / row)
  const even = !list.querySelector('small')
  const limit = even && rows > 0 && list.scrollHeight > available ? rows * row : available
  menu.style.setProperty('--menu-height', Math.max(row, limit) + 'px')
  const x = rect.right - parseFloat(window.getComputedStyle(button).paddingRight || '0')
  const y = up ? rect.top - 5 - menu.offsetHeight : rect.bottom + 5
  menu.style.left = Math.max(left, Math.min(left + width, x) - menu.offsetWidth) + 'px'
  menu.style.top = Math.max(top, Math.min(top + height - menu.offsetHeight, y)) + 'px'
  menu.dataset.side = up ? 'above' : 'below'
}

export function Picker({ label, value, options, onPick, variant = 'setting' }: Props) {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const search = useRef({ text: '', at: 0 })
  const [cursor, setCursor] = useState<string | null>(null)
  const current = options.find((o) => o.value === value) ?? options[0]
  const open = cursor !== null && !!current
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === cursor),
  )
  const hour = variant === 'hour'
  const row = variant === 'setting' ? 'setting-row' : hour ? 'hour-button' : 'field-button'
  function close(option?: Option) {
    setCursor(null)
    search.current.text = ''
    if (option && option.value !== value) onPick(option.value)
  }

  useLayoutEffect(() => {
    const dialog = menu.current
    const button = anchor.current
    if (!open || !dialog || !button) return
    dialog.showModal()
    list.current?.focus({ preventScroll: true })
    const layout = () => position(dialog, button)
    layout()
    const observer = new ResizeObserver(layout)
    observer.observe(button)
    observer.observe(dialog)
    const vp = window.visualViewport
    window.addEventListener('resize', layout)
    vp?.addEventListener('resize', layout)
    vp?.addEventListener('scroll', layout)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', layout)
      vp?.removeEventListener('resize', layout)
      vp?.removeEventListener('scroll', layout)
      dialog.close()
      button.focus({ preventScroll: true })
    }
  }, [open])

  useLayoutEffect(() => {
    const box = list.current
    const item = box?.children[index] as HTMLElement | undefined
    if (!box || !item) return
    const reveal = () => {
      const top = item.offsetTop - box.scrollTop
      if (top >= 0 && top + item.offsetHeight <= box.clientHeight) return
      const row = item.offsetHeight || 1
      const before = Math.max(0, Math.floor((box.clientHeight - row) / (2 * row)))
      box.scrollTop = item.offsetTop - before * row
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(box)
    return () => observer.disconnect()
  }, [open, index])

  function navigate(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey) return
    let next = index
    switch (e.key) {
      case 'ArrowDown':
        next++
        break
      case 'ArrowUp':
        next--
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = options.length - 1
        break
      case 'Enter':
      case ' ':
        e.preventDefault()
        close(options[index])
        return
      case 'Escape':
      case 'Tab':
        e.preventDefault()
        close()
        return
      default: {
        if (e.key.length !== 1) return
        const now = Date.now()
        const text =
          (now - search.current.at > 700 ? '' : search.current.text) + e.key.toLowerCase()
        search.current = { text, at: now }
        const match = options.findIndex((o) => o.text.toLowerCase().startsWith(text))
        if (match < 0) return
        next = match
      }
    }
    e.preventDefault()
    setCursor(options[Math.min(options.length - 1, Math.max(0, next))].value)
  }

  if (!current) return null
  const display = current.summary ?? current.text
  return (
    <>
      <button
        type="button"
        className={'picker-button ' + row}
        ref={anchor}
        aria-label={label + '，' + display}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setCursor(current.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setCursor(current.value)
          }
        }}
      >
        {!hour && <span>{label}</span>}
        <span className="picker-value">
          {current.icon}
          <span>{display}</span>
          {!hour && <ChevronsUpDown aria-hidden />}
        </span>
      </button>
      {open &&
        createPortal(
          <dialog
            id={id}
            ref={menu}
            className={'picker-menu picker-' + variant}
            aria-label={label}
            onCancel={(e) => {
              e.stopPropagation()
              e.preventDefault()
              close()
            }}
            onClick={(e) => {
              if (e.target === e.currentTarget) close()
            }}
          >
            <div
              ref={list}
              className="picker-list"
              role="listbox"
              tabIndex={0}
              aria-label={label}
              aria-activedescendant={id + '-' + index}
              onKeyDown={navigate}
            >
              {options.map((o, i) => (
                <div
                  key={o.value}
                  id={id + '-' + i}
                  className="picker-option"
                  role="option"
                  aria-selected={o.value === current.value}
                  data-active={i === index || undefined}
                  onClick={() => close(o)}
                >
                  {o.icon}
                  <span>
                    {o.text}
                    {o.detail && <small>{o.detail}</small>}
                  </span>
                  {o.value === current.value && <Check className="picker-check" aria-hidden />}
                </div>
              ))}
            </div>
          </dialog>,
          document.body,
        )}
    </>
  )
}
