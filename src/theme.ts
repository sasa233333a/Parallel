import { approximate, locateSun, themeAt, transitions } from './solar.ts'
import type { Coordinates, SunPlace, Theme } from './solar.ts'

export function bindAppearance(
  theme: Theme,
  sunPlace?: SunPlace,
  host: Window = window,
  page: Document = document,
  clock: () => number = Date.now,
) {
  const system = host.matchMedia('(prefers-color-scheme: dark)')
  const meta = page.querySelectorAll<HTMLMetaElement>('meta[name=theme-color]')
  const place = theme === 'sun' ? locateSun(sunPlace) : undefined
  let timeout: number | undefined
  function update() {
    host.clearTimeout(timeout)
    const time = clock()
    const shade = themeAt(theme, sunPlace, time, system.matches)
    const root = page.documentElement
    if (root.dataset.theme !== shade) root.dataset.theme = shade
    for (const node of meta) node.content = shade === 'dark' ? '#18191c' : '#ffffff'
    if (place && !page.hidden) {
      // Catch a clock change on the next minute. At dusk or dawn wake at the crossing itself.
      const limit = time + 60_000
      const next = transitions(place, time, limit)[0]?.at ?? limit
      timeout = host.setTimeout(update, Math.max(100, next - clock() + 20))
    }
  }
  update()
  page.addEventListener('visibilitychange', update)
  host.addEventListener('pageshow', update)
  host.addEventListener('focus', update)
  system.addEventListener('change', update)
  return () => {
    host.clearTimeout(timeout)
    page.removeEventListener('visibilitychange', update)
    host.removeEventListener('pageshow', update)
    host.removeEventListener('focus', update)
    system.removeEventListener('change', update)
  }
}

export function requestPosition(device: Pick<Navigator, 'geolocation'>): Promise<Coordinates> {
  return new Promise((resolve, reject) => {
    const fail = (reason?: GeolocationPositionError) =>
      reject(new Error(reason?.code === 1 ? 'denied' : 'unavailable'))
    try {
      if (!device.geolocation) {
        fail()
        return
      }
      device.geolocation.getCurrentPosition(
        ({ coords }) => {
          const place = approximate(coords.latitude, coords.longitude)
          if (place) resolve(place)
          else fail()
        },
        fail,
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 15 * 60_000 },
      )
    } catch {
      fail()
    }
  })
}
