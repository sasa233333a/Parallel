import { useState } from 'react'
import { createPortal } from 'react-dom'
import { ChevronRight } from 'lucide-react'
import { Picker } from './Picker.tsx'
import { Switch } from './Switch.tsx'
import { Appearance } from './Appearance.tsx'
import { Segments } from './Editors.tsx'
import { LabelSheet } from './Labels.tsx'
import { pad } from './model.ts'
import { Sheet } from './Sheet.tsx'
import { useDesk } from './workspace.ts'
import type { Prefs } from './viewPrefs.ts'
import './CalendarSettings.css'

function Hours() {
  const { prefs, settings } = useDesk()
  function pick(field: 'wake' | 'sleep') {
    const start = field === 'wake' ? 0 : prefs.wake + 1
    const end = field === 'wake' ? prefs.sleep - 1 : 24
    return (
      <Picker
        variant="hour"
        label={field === 'wake' ? '常用时段开始时间' : '常用时段结束时间'}
        value={String(prefs[field])}
        onPick={(v) => settings({ [field]: Number(v) })}
        options={Array.from({ length: end - start + 1 }, (_, i) => ({
          value: String(start + i),
          text: pad(start + i) + ':00',
        }))}
      />
    )
  }
  return (
    <div className="setting-row">
      常用时段
      <div className="hour-range">
        {pick('wake')}
        <span aria-hidden>–</span>
        {pick('sleep')}
      </div>
    </div>
  )
}

function TagPreferences() {
  const { filters, filterBy, view, me, labels } = useDesk()
  const [editing, manage] = useState(false)
  return (
    <section className="setting-group" aria-label="标签">
      <Picker
        label="显示标签"
        value={filters.active?.id || ''}
        onPick={filterBy}
        options={[
          { value: '', text: '全部' },
          ...filters.choices.map((l) => ({
            value: l.id,
            text:
              (l.owner === me ? '' : (view.session?.partner?.displayName || '搭档') + ' · ') +
              l.title +
              (l.archived ? '（已归档）' : ''),
            icon: <i className="tag-dot" data-cat={l.cat} style={labels.style(l.cat, l.owner)} />,
          })),
        ]}
      />
      <button type="button" className="setting-row" onClick={() => manage(true)}>
        管理标签
        <ChevronRight aria-hidden />
      </button>
      {editing && createPortal(<LabelSheet close={() => manage(false)} />, document.body)}
    </section>
  )
}

export function CalendarSettings() {
  const { prefs, settings, close, other } = useDesk()
  return (
    <Sheet title="日历显示" close={close} focusTitle>
      <div className="calendar-settings">
        <section className="setting-group" aria-label="日程布局">
          {other && (
            <div className="setting-row" role="group" aria-label="时间线">
              时间线
              <Segments
                items={[
                  ['duo', '两人并排'],
                  ['single', '只看我'],
                ]}
                active={prefs.single ? 'single' : 'duo'}
                select={(v) => settings({ single: v === 'single' })}
              />
            </div>
          )}
          <div className="setting-row" role="group" aria-label="时间刻度">
            时间刻度
            <Segments
              items={[
                ['60', '紧凑'],
                ['80', '标准'],
                ['108', '宽松'],
              ]}
              active={String(prefs.height)}
              select={(v) => settings({ height: Number(v) as Prefs['height'] })}
            />
          </div>
          <Hours />
          <label className="setting-row">
            对照原计划
            <Switch
              checked={prefs.plans}
              onChange={(e) => settings({ plans: e.target.checked })}
            />
          </label>
        </section>
        <TagPreferences />
        <Appearance />
      </div>
    </Sheet>
  )
}
