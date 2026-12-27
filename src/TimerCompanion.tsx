import { useEffect, useState } from 'react'
import { TimerArtwork, type TimerPose } from './TimerArtwork.tsx'
import './TimerCompanion.css'

type Props = {
  skin: 'bear' | 'capoo'
  state: Exclude<TimerPose, 'saved'>
  saves: number
}

export function TimerCompanion({ skin, state, saves }: Props) {
  // Mounting a skin, restoring a session and changing layouts all start still.
  const [seen, setSeen] = useState(saves)
  const [restored, setRestored] = useState(state === 'running')
  const saved = state === 'idle' && saves !== seen
  if (restored && state !== 'running') setRestored(false)
  if (!saved && seen !== saves) setSeen(saves)
  useEffect(() => {
    if (!saved) return
    const id = window.setTimeout(() => setSeen(saves), 2400)
    return () => window.clearTimeout(id)
  }, [saved, saves])

  const pose = saved ? 'saved' : state
  return (
    <span
      className="timer-companion"
      aria-hidden="true"
      data-pose={pose}
      data-moving={(state === 'running' && !restored) || undefined}
    >
      <TimerArtwork skin={skin} pose={pose} />
    </span>
  )
}
