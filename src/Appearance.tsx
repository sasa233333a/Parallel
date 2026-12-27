import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronRight, SunMoon, Moon, Navigation, Search, Sun, Sunrise } from 'lucide-react'
import { Picker } from './Picker.tsx'
import { Sheet } from './Sheet.tsx'
import { useDesk } from './workspace.ts'
import { citySearch, dailySun, locateSun } from './solar.ts'
import type { SunPlace, Theme } from './solar.ts'
import { requestPosition } from './theme.ts'
import { iosPilot } from './edition.ts'
import { textSizes } from './viewPrefs.ts'
import { TimerSkinPicker } from './TimerSkinPicker.tsx'
import './Appearance.css'

function PlacePicker({ choose, close }: { choose: (place: SunPlace) => void; close: () => void }) {
  const { prefs } = useDesk()
  const [query, setQuery] = useState('')
  const [waiting, setWaiting] = useState(false)
  const [notice, setNotice] = useState('')
  const live = useRef(true)
  const results = citySearch(query)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  function finish(place: SunPlace) {
    live.current = false
    choose(place)
  }
  async function locate() {
    if (waiting) return
    setWaiting(true)
    setNotice('')
    try {
      const position = await requestPosition(navigator)
      if (live.current) finish(position)
    } catch (e) {
      if (!live.current) return
      setWaiting(false)
      setNotice(
        e instanceof Error && e.message === 'denied'
          ? '定位未获允许，请手动选择城市。'
          : '暂时无法定位，请选择城市或稍后重试。',
      )
    }
  }
  return (
    <Sheet
      title="选择位置"
      close={() => {
        live.current = false
        close()
      }}
    >
      <div className="sun-places">
        <div className="place-search">
          <Search aria-hidden />
          <input
            type="search"
            value={query}
            autoComplete="off"
            enterKeyHint="search"
            aria-label="搜索城市"
            placeholder="搜索城市"
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || !results.length) return
              e.preventDefault()
              if (results.length === 1 || results[0].name === query.trim().replace(/市$/, ''))
                finish(results[0].name)
              else e.currentTarget.blur()
            }}
          />
        </div>
        {!iosPilot && !query.trim() && (
          <>
            <button className="line use-position" type="button" disabled={waiting} onClick={locate}>
              <Navigation aria-hidden />
              {waiting ? '正在定位…' : '使用当前位置'}
              {typeof prefs.sunPlace === 'object' && <Check aria-hidden />}
            </button>
            <small role="status" className="sun-help">
              {notice || '只定位一次，粗略位置仅保存在这台设备。'}
            </small>
          </>
        )}
        <div className="group city-list" key={query}>
          {results.map((city) => (
            <button
              className="line"
              type="button"
              key={city.name}
              aria-pressed={prefs.sunPlace === city.name}
              onClick={() => finish(city.name)}
            >
              {city.name}
              {prefs.sunPlace === city.name && <Check aria-hidden />}
            </button>
          ))}
          {results.length === 0 && <p className="place-missing">没有找到这座城市，试试附近的城市。</p>}
        </div>
        <small className="geo-credit">
          城市坐标取自{' '}
          <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">
            GeoNames
          </a>
          ，已取近似值 ·{' '}
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">
            CC BY 4.0
          </a>
        </small>
      </div>
    </Sheet>
  )
}

function TextSizeSlider() {
  const { prefs, settings } = useDesk()
  const index = textSizes.findIndex((size) => size.id === prefs.textSize)
  const label = textSizes[index].label
  return (
    <div className="setting-row text-size">
      <div className="text-size-heading">
        文字大小
        <span>{label}</span>
      </div>
      <div className="text-size-control">
        <span aria-hidden>A</span>
        <div className="text-size-slider">
          <div className="text-size-track" aria-hidden>
            <i style={{ width: (100 * index) / (textSizes.length - 1) + '%' }} />
            {textSizes.map((size, i) => (
              <span key={size.id} className={i <= index ? 'filled' : ''} />
            ))}
          </div>
          <input
            type="range"
            min={0}
            max={textSizes.length - 1}
            step={1}
            aria-label="文字大小"
            aria-valuetext={label}
            value={index}
            onChange={(e) => settings({ textSize: textSizes[e.currentTarget.valueAsNumber].id })}
          />
        </div>
        <span aria-hidden>A</span>
      </div>
    </div>
  )
}

export function Appearance() {
  const { prefs, settings, now } = useDesk()
  const [choosing, show] = useState(false)
  const location = useRef<HTMLButtonElement>(null)
  const place = prefs.sunPlace
  const thisMinute = Math.floor(now / 60_000)
  const summary = useMemo(() => {
    const city = locateSun(place)
    if (!city) return
    const { rise, set, light } = dailySun(city, thisMinute * 60_000)
    const description =
      [rise && '日出 ' + rise, set && '日落 ' + set].filter(Boolean).join(' · ') ||
      (light ? '今天全天为浅色' : '今天全天为深色')
    return { name: city.name, description }
  }, [thisMinute, place])
  function change(v: string) {
    if (v === 'sun') {
      if (!summary) show(true)
      return
    }
    settings({ theme: v as Theme, sunPlace: undefined })
  }
  return (
    <section className="setting-group appearance" aria-label="外观">
      <Picker
        label="外观"
        value={prefs.theme}
        onPick={change}
        options={[
          { value: 'auto', text: '跟随系统', icon: <SunMoon aria-hidden /> },
          { value: 'light', text: '浅色', icon: <Sun aria-hidden /> },
          { value: 'dark', text: '深色', icon: <Moon aria-hidden /> },
          { value: 'sun', text: '日出日落', icon: <Sunrise aria-hidden /> },
        ]}
      />
      {prefs.theme === 'sun' && summary && (
        <button
          type="button"
          ref={location}
          className="setting-row sun-location"
          aria-label={'选择位置，' + summary.name + '，' + summary.description}
          onClick={() => show(true)}
        >
          <span>{summary.name}</span>
          <small>{summary.description}</small>
          <ChevronRight aria-hidden />
        </button>
      )}
      <TextSizeSlider />
      <TimerSkinPicker />
      {choosing &&
        createPortal(
          <PlacePicker
            close={() => show(false)}
            choose={(p) => {
              settings({ theme: 'sun', sunPlace: p })
              show(false)
              requestAnimationFrame(() => location.current?.scrollIntoView({ block: 'nearest' }))
            }}
          />,
          document.body,
        )}
    </section>
  )
}
