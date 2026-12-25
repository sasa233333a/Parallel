import { useRef } from 'react'
import type { TouchEvent, MouseEvent } from 'react'
import { holdDelay, pageStep } from './navigation.ts'

type Anchor = { id: number; x: number; y: number; time: number; horizontal: boolean }

// Wait for intent. A vertical scroll, pinch, long press or system back gesture owns its entire touch.
export function usePageSwipe(turn: (n: number) => void, enabled = true) {
  const start = useRef<Anchor | null>(null)
  const suppress = useRef(0)
  function cancel() {
    start.current = null
  }
  function onTouchStart(ev: TouchEvent) {
    cancel()
    suppress.current = 0
    if (!enabled || ev.touches.length !== 1 || (ev.target as Element).closest('[data-resize]')) return
    const { clientX: x, clientY: y, identifier: id } = ev.touches[0]
    if (x < 18 || x > window.innerWidth - 18) return
    start.current = { x, y, id, time: ev.timeStamp, horizontal: false }
  }
  function onTouchMove(ev: TouchEvent) {
    const a = start.current
    if (!a) return
    if (ev.touches.length !== 1 || ev.touches[0].identifier !== a.id) return cancel()
    const dx = Math.abs(ev.touches[0].clientX - a.x)
    const dy = Math.abs(ev.touches[0].clientY - a.y)
    if (!a.horizontal && (ev.timeStamp - a.time >= holdDelay || (dy > 7 && dy >= dx))) return cancel()
    if (dx > 9 && dx > dy * 1.25) a.horizontal = true
  }
  function onTouchEnd(ev: TouchEvent) {
    const a = start.current
    cancel()
    if (!enabled || !a || ev.touches.length || ev.changedTouches.length !== 1) return
    const t = ev.changedTouches[0]
    if (a.id !== t.identifier || (!a.horizontal && ev.timeStamp - a.time >= holdDelay)) return
    const n = pageStep(t.clientX - a.x, t.clientY - a.y)
    if (n) {
      suppress.current = Date.now() + 360
      turn(n)
    }
  }
  function onClickCapture(ev: MouseEvent) {
    if (ev.detail && Date.now() < suppress.current) {
      ev.stopPropagation()
      ev.preventDefault()
    }
  }
  return { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel: cancel, onClickCapture }
}
