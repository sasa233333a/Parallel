import { Check, Timer } from 'lucide-react'
import { TimerArtwork } from './TimerArtwork.tsx'
import { timerSkins } from './viewPrefs.ts'
import { useDesk } from './workspace.ts'
import './TimerSkinPicker.css'

export function TimerSkinPicker() {
  const { prefs, settings } = useDesk()
  return (
    <div className="setting-row timer-skins" role="radiogroup" aria-label="计时器皮肤">
      计时器皮肤
      <div className="skin-choices">
        {timerSkins.map(({ id, label }) => (
          <label key={id}>
            <input
              type="radio"
              name="timer-skin"
              value={id}
              checked={id === prefs.timerSkin}
              onChange={() => settings({ timerSkin: id })}
            />
            {id === 'classic' ? <Timer aria-hidden /> : <TimerArtwork skin={id} pose="idle" />}
            {label}
            {id === prefs.timerSkin && <Check className="skin-check" aria-hidden />}
          </label>
        ))}
      </div>
    </div>
  )
}
