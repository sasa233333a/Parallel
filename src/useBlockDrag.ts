import { useEffect, useEffectEvent, type RefObject } from 'react'
import { canRetime, type DragMode } from './calendar.ts'
import type { Block } from './model.ts'

export type BlockDrag = {
  hold?: number
  preciseTouch?: boolean
} & (
  | { mode: 'create'; block?: undefined; seam?: undefined }
  | { mode: DragMode; block: Block; seam?: number }
)

export function useBlockDragEvents(
  active: RefObject<BlockDrag | null>,
  motion: (x: number, y: number, ev: Event) => void,
  finish: () => Promise<void>,
  cancel: () => void,
) {
  const move = useEffectEvent(motion)
  const end = useEffectEvent(finish)
  const reset = useEffectEvent(cancel)
  useEffect(() => {
    // Some touch browsers emit only pointer moves for a short pull, followed
    // by a synthetic click. Use those fine movements on edges without double-counting touchmove.
    const pointer = (e: PointerEvent) => {
      const g = active.current
      if (!g) return
      if (e.pointerType === 'touch') {
        if (!e.isPrimary || g.mode === 'move' || g.mode === 'create') return
        g.preciseTouch = true
      }
      move(e.clientX, e.clientY, e)
    }
    const touch = (e: TouchEvent) => {
      if (e.touches.length !== 1) return reset()
      if (active.current?.preciseTouch) return
      move(e.touches[0].clientX, e.touches[0].clientY, e)
    }
    const up = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') void end()
    }
    const stop = (e: PointerEvent) => {
      if (e.pointerType !== 'touch') reset()
    }
    const release = () => void end()
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') reset()
    }
    window.addEventListener('pointermove', pointer)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', stop)
    window.addEventListener('touchmove', touch, { passive: false })
    window.addEventListener('touchend', release)
    window.addEventListener('touchcancel', reset)
    window.addEventListener('blur', reset)
    window.addEventListener('keydown', escape)
    const discard = () => {
      clearTimeout(active.current?.hold)
      active.current = null
    }
    return () => {
      discard()
      window.removeEventListener('pointermove', pointer)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', stop)
      window.removeEventListener('touchmove', touch)
      window.removeEventListener('touchend', release)
      window.removeEventListener('touchcancel', reset)
      window.removeEventListener('blur', reset)
      window.removeEventListener('keydown', escape)
    }
  }, [active])
}

// Day and week share the same hit areas. Include the actual border, which is
// outside the absolutely positioned handles, and keep the middle free to move.
export function blockDrag(target: HTMLElement, y: number, blocks: Block[], me: string): BlockDrag | null {
  const el = target.closest('button')
  if (!el) return { mode: 'create' }
  const { block: id, part, tail } = el.dataset
  const card = blocks.find((b) => b.entry.id === id && b.index === Number(part))
  const block = tail ? card?.timerPlan : card
  if (!card || !block || block.entry.owner !== me || !canRetime(block)) return null
  const rect = el.getBoundingClientRect()
  const hit = Math.min(11, rect.height * 0.26)
  const edge = target.closest<HTMLElement>('[data-resize]')?.dataset.resize
  if (edge === 'end' || (hit && rect.bottom - y <= hit))
    return { block, mode: 'end', seam: tail ? card.end : undefined }
  if (tail) return null
  if (edge === 'start' || (hit && y - rect.top <= hit)) return { block, mode: 'start' }
  if ((block.parts?.length ?? 0) > 1) return null
  return { block, mode: 'move' }
}
