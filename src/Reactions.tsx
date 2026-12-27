import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ComponentPropsWithoutRef, CSSProperties, KeyboardEvent, RefObject } from 'react'
import { createPortal } from 'react-dom'
import { Heart, SmilePlus } from 'lucide-react'
import { Face } from './Avatar.tsx'
import type { Entry } from './model.ts'
import { holdDelay } from './navigation.ts'
import { choices, sharedEntry, type Emoji } from './reactions.ts'
import { errorMessage } from './sync.ts'
import { useDesk } from './workspace.ts'
import './Reactions.css'

function Glyph({ emoji }: { emoji: Emoji }) {
  // Text presentation avoids red punctuation and the black system check.
  // The heart works on systems that predate the pink-heart codepoint.
  const symbol =
    emoji === '🩷' ? (
      <Heart fill="currentColor" />
    ) : emoji === '‼️' ? (
      '‼︎'
    ) : emoji === '✔️' ? (
      '✔︎'
    ) : (
      emoji
    )
  return (
    <span className="reaction-glyph" data-emoji={emoji} aria-hidden>
      {symbol}
    </span>
  )
}

function place(menu: HTMLElement, button: HTMLElement) {
  const viewport = window.visualViewport
  const style = getComputedStyle(menu)
  const safe = (name: string) => Math.max(6, parseFloat(style.getPropertyValue(name)) || 0)
  const left = (viewport?.offsetLeft || 0) + 6
  const right = left + (viewport?.width ?? innerWidth) - 12
  const top = (viewport?.offsetTop || 0) + safe('--safe-t')
  const bottom = (viewport?.offsetTop || 0) + (viewport?.height ?? innerHeight) - safe('--safe-b')
  const r = button.getBoundingClientRect()
  menu.style.maxWidth = right - left + 'px'
  menu.style.maxHeight = bottom - top + 'px'
  const sheetTop = button.closest('dialog')?.getBoundingClientRect().top
  const nearHeader =
    sheetTop !== undefined && (button.matches('.reaction-detail') || r.top - sheetTop < 100)
  const above = nearHeader && sheetTop > top + menu.offsetHeight + 4 ? sheetTop : r.top
  const y = above - menu.offsetHeight - 4
  const cardEnd = button.closest('.reaction-host')?.getBoundingClientRect().bottom ?? r.bottom
  const end = cardEnd + menu.offsetHeight + 4 < bottom ? cardEnd : r.bottom
  // Only during placement, prefer the other side if the menu would cover the clock.
  const clock = button
    .closest('.paper, .week-col')
    ?.querySelector('.now-line span, .week-now')
    ?.getBoundingClientRect()
  const coversClock = clock && y < clock.bottom && above - 4 > clock.top
  const below =
    (y < top && bottom - end > r.top - top) ||
    (coversClock && end + 4 >= clock.bottom && end + 4 + menu.offsetHeight <= bottom)
  menu.style.left = Math.max(left, Math.min(r.right + 24, right) - menu.offsetWidth) + 'px'
  menu.style.top = Math.max(top, Math.min(below ? end + 4 : y, bottom - menu.offsetHeight)) + 'px'
}

type PaletteProps = {
  id: string
  anchor: RefObject<HTMLButtonElement | null>
  selected: Emoji | null
  choose: (emoji: Emoji | null) => void
  dismiss: () => void
}

function Palette({ id, anchor, selected, choose, dismiss }: PaletteProps) {
  const [more, expand] = useState(() => choices.slice(6).some(([emoji]) => emoji === selected))
  const menu = useRef<HTMLDivElement>(null)
  const close = () => {
    dismiss()
    anchor.current?.focus({ preventScroll: true })
  }
  useLayoutEffect(() => {
    const box = menu.current!
    const button = anchor.current!
    box.showPopover?.()
    place(box, button)
    const active =
      box.querySelector<HTMLButtonElement>('[aria-pressed="true"]') ?? box.querySelector('button')
    active?.focus({ preventScroll: true })
    const outside = (e: Event) => {
      if (!box.contains(e.target as Node) && !button.contains(e.target as Node)) dismiss()
    }
    const scrolled = (e: Event) => {
      if (e.target !== box) dismiss()
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('scroll', scrolled, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('resize', dismiss)
    window.visualViewport?.addEventListener('resize', dismiss)
    window.visualViewport?.addEventListener('scroll', dismiss)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('scroll', scrolled, true)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('resize', dismiss)
      window.visualViewport?.removeEventListener('resize', dismiss)
      window.visualViewport?.removeEventListener('scroll', dismiss)
    }
  }, [anchor, dismiss])

  useLayoutEffect(() => {
    const box = menu.current!
    place(box, anchor.current!)
    if (more) {
      const buttons = box.querySelectorAll('button')
      const active =
        box.querySelector<HTMLButtonElement>('.reaction-more [aria-pressed="true"]') ?? buttons[7]
      active.focus()
    }
  }, [anchor, more])

  function navigate(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      close()
      return
    }
    const buttons = Array.from(menu.current!.querySelectorAll('button'))
    const current = buttons.indexOf(e.target as HTMLButtonElement)
    const next = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      ArrowUp: current - 7,
      ArrowDown: current + 7,
      Home: 0,
      End: buttons.length - 1,
    }[e.key]
    if (next !== undefined) {
      e.preventDefault()
      buttons[(next + buttons.length) % buttons.length].focus()
    }
  }
  function option([emoji, label]: (typeof choices)[number]) {
    const active = emoji === selected
    const action = active ? '取消' + label + '回应' : label
    return (
      <button
        key={emoji}
        type="button"
        title={action}
        aria-label={action}
        aria-pressed={active}
        onClick={() => {
          close()
          choose(active ? null : emoji)
        }}
      >
        <Glyph emoji={emoji} />
      </button>
    )
  }
  return createPortal(
    <div
      id={id}
      ref={menu}
      popover="manual"
      className="reaction-palette"
      role="dialog"
      aria-label="选择表情回应"
      onKeyDown={navigate}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="reaction-quick">
        {choices.slice(0, 6).map(option)}
        <button
          type="button"
          aria-label="更多表情"
          title="更多表情"
          aria-expanded={more}
          onClick={() => expand(!more)}
        >
          <SmilePlus />
        </button>
      </div>
      {more && <div className="reaction-more">{choices.slice(6).map(option)}</div>}
    </div>,
    anchor.current?.closest('dialog') ?? document.body,
  )
}

function useResponse(entry: Entry) {
  const { view, me, other } = useDesk()
  const state = view.data?.reactions
  if (!state || !other || state.pairId !== view.session?.pairId || !sharedEntry(entry)) return
  const sending = entry.owner === other
  const row = state.rows[entry.id]
  const pending = sending && state.pending[entry.id]
  const emoji = pending ? pending.emoji : row?.actor === (sending ? me : other) ? row.emoji : null
  const name = sending ? '我' : view.session.partner?.displayName || '搭档'
  const label = choices.find(([value]) => value === emoji)?.[1]
  const caption = emoji ? name + '的回应 · ' + label : '添加表情回应'
  return {
    sending,
    emoji,
    caption,
    pending,
    person: sending ? view.session.account : view.session.partner,
  }
}

type Response = NonNullable<ReturnType<typeof useResponse>>

function Respond({
  entry,
  response,
  detail = false,
}: {
  entry: Entry
  response: Response
  detail?: boolean
}) {
  const { planner, notify, view } = useDesk()
  const { emoji, caption, pending } = response
  const [open, toggle] = useState(false)
  const dismiss = useCallback(() => toggle(false), [])
  const anchor = useRef<HTMLButtonElement>(null)
  const id = useId()
  const label = caption + (emoji ? '，更换或取消' : '') + (pending ? '，待同步' : '')
  const target = 'title' in entry.value ? entry.value.title : ''
  const save = async (value: Emoji | null) => {
    try {
      await planner.react(entry, value)
      if (view.status === 'offline') notify('回应已存本机，联网后同步')
    } catch (error) {
      notify(errorMessage(error))
    }
  }
  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={detail ? 'reaction-detail' : 'reaction-trigger'}
        title={label}
        aria-label={label + '，' + target}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-controls={open ? id : undefined}
        data-pending={!!pending}
        data-selected={!!emoji}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation()
          toggle(!open)
        }}
      >
        {emoji ? <Glyph emoji={emoji} /> : <SmilePlus />}
        {emoji && !detail && (
          <span className="reaction-author" aria-hidden>
            我
          </span>
        )}
        {detail && (
          <span>
            {caption}
            {pending && ' · 待同步'}
          </span>
        )}
      </button>
      {open && <Palette id={id} anchor={anchor} selected={emoji} choose={save} dismiss={dismiss} />}
    </>
  )
}

export function ReactionDetail({ entry }: { entry: Entry }) {
  const response = useResponse(entry)
  if (!response) return null
  if (response.sending) return <Respond key={entry.rev} entry={entry} response={response} detail />
  return (
    response.emoji && (
      <div className="reaction-detail">
        <Glyph emoji={response.emoji} />
        <span>{response.caption}</span>
      </div>
    )
  )
}

type CardProps = ComponentPropsWithoutRef<'button'> & {
  entry: Entry
  layout: 'day' | 'week' | 'agenda' | 'group'
}

// The reaction button is a sibling of the existing detail/drag button. Its
// slot is reserved before hover or sync, including on the recipient's card.
export function ReactionCard({ entry, layout, ...props }: CardProps) {
  const { day } = useDesk()
  const response = useResponse(entry)
  const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null)
  const cancel = () => clearTimeout(press.current?.timer)
  useEffect(() => cancel, [])
  if (!response) return <button {...props} />
  const { sending, emoji, caption } = response
  const { top, left, width, height, ...style } = props.style ?? {}
  const position: CSSProperties = { top, left, width, height }
  return (
    <div
      className={
        'reaction-host reaction-' +
        layout +
        (props.className?.includes('stacked') ? ' stacked' : '')
      }
      style={position}
      onPointerDown={(e) => {
        cancel()
        press.current = null
        if (!sending || !e.isPrimary || e.pointerType !== 'touch') return
        const host = e.currentTarget
        const timer = window.setTimeout(() => {
          if (!press.current) return
          press.current.fired = true
          host.querySelector<HTMLButtonElement>('.reaction-trigger')?.click()
        }, holdDelay)
        press.current = { timer, x: e.clientX, y: e.clientY, fired: false }
      }}
      onPointerMove={(e) => {
        const p = press.current
        if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 7) cancel()
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onContextMenu={(e) => {
        if (sending) e.preventDefault()
      }}
    >
      <button
        {...props}
        style={style}
        onMouseDown={(e) => {
          // Synthetic mousedown after touchend would take focus from the strip.
          if (press.current?.fired) e.preventDefault()
        }}
        onClickCapture={(e) => {
          if (!press.current?.fired || !e.detail) return
          e.stopPropagation()
          e.preventDefault()
        }}
        title={!sending && emoji ? [props.title, caption].filter(Boolean).join(' · ') : props.title}
        aria-label={
          !sending && emoji && props['aria-label']
            ? props['aria-label'] + '，' + caption
            : props['aria-label']
        }
      />
      {sending ? (
        <Respond key={day + entry.rev} entry={entry} response={response} />
      ) : (
        emoji && (
          <span className="reaction-received" role="img" aria-label={caption} title={caption}>
            <Glyph emoji={emoji} />
            <span className="reaction-author" aria-hidden>
              <Face person={response.person} />
            </span>
          </span>
        )
      )}
    </div>
  )
}
