import { cityData } from './cities.ts'

export type Theme = 'auto' | 'light' | 'dark' | 'sun'
export type Coordinates = { lat: number; lon: number }
export type SunPlace = string | Coordinates
export type Location = Coordinates & { name: string; zone?: string }
const rad = Math.PI / 180
const minute = 60_000
const hour = 60 * minute
const epoch = Date.UTC(2000, 0, 1, 12)
const horizon = Math.sin((-50 / 60) * rad)
const normalized = (s: string) => s.toLowerCase().replace(/[\s'’.-]+/g, '')
const cities = cityData.map(([name, alias, lat, lon, zone]) => ({
  name,
  lat,
  lon,
  zone: zone || 'Asia/Shanghai',
  alias: normalized(alias),
}))
const index = new Map(cities.map((city) => [city.name, city]))
export function citySearch(query: string) {
  const input = normalized(query)
  if (!input) return cities
  const q = input.length > 1 ? input.replace(/市$/, '') : input
  return cities
    .filter((p) => p.name.includes(q) || p.alias.includes(q))
    .sort((a, b) => rank(a) - rank(b))
  function rank(c: (typeof cities)[number]) {
    if (c.name === input || c.name === q || c.alias === q) return 0
    return c.name.startsWith(q) || c.alias.startsWith(q) ? 1 : 2
  }
}
// Only the rounded location is kept, never the browser's position or accuracy metadata.
export function approximate(lat: number, lon: number): Coordinates | undefined {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return
  return { lat: Math.round(lat * 10) / 10, lon: Math.round(lon * 10) / 10 }
}
export function locateSun(place?: SunPlace): Location | undefined {
  if (typeof place === 'string') return index.get(place)
  if (!place) return
  const coords = approximate(place.lat, place.lon)
  if (coords) return { ...coords, name: '当前位置' }
}
export function readAppearance(
  preference: unknown,
  place?: SunPlace,
): { theme: Theme; sunPlace?: SunPlace } {
  if (preference === 'sun' && place && locateSun(place))
    return {
      theme: 'sun',
      sunPlace: typeof place === 'string' ? place : approximate(place.lat, place.lon),
    }
  return {
    theme: preference === 'dark' || preference === 'light' ? preference : 'auto',
    sunPlace: undefined,
  }
}

// USNO approximate solar coordinates, sidereal time and standard upper-limb horizon.
// https://aa.usno.navy.mil/faq/sun_approx • /faq/GAST • /faq/RST_defs
// UTC instants and east-positive longitude avoid assumptions about time zones and DST.
export function daylight(time: number, place: Coordinates) {
  const d = (time - epoch) / (24 * hour)
  const anomaly = (357.529 + 0.98560028 * d) * rad
  const longitude =
    (280.459 + 0.98564736 * d + 1.915 * Math.sin(anomaly) + 0.02 * Math.sin(2 * anomaly)) * rad
  const obliquity = (23.439 - 0.00000036 * d) * rad
  const rightAscension = Math.atan2(Math.cos(obliquity) * Math.sin(longitude), Math.cos(longitude))
  const sinDeclination = Math.sin(obliquity) * Math.sin(longitude)
  const hourAngle = ((18.697375 + 24.065709824279 * d) * 15 + place.lon) * rad - rightAscension
  const latitude = place.lat * rad
  return (
    Math.sin(latitude) * sinDeclination +
      Math.cos(latitude) * Math.sqrt(1 - sinDeclination ** 2) * Math.cos(hourAngle) >=
    horizon
  )
}
export type SolarEvent = { at: number; light: boolean }
// Locate a change to within a second without assuming the order of sunrise and sunset.
export function transitions(place: Coordinates, from: number, to: number) {
  const result: SolarEvent[] = []
  let state = daylight(from, place)
  for (let start = from; start < to;) {
    const end = Math.min(to, start + 5 * minute)
    const after = daylight(end, place)
    if (after !== state) {
      let a = start,
        b = end
      while (b - a > 500) {
        const mid = Math.floor((a + b) / 2)
        if (daylight(mid, place) === state) a = mid
        else b = mid
      }
      result.push({ at: b, light: after })
      state = after
    }
    start = end
  }
  return result
}
export function dailySun(place: Location, now: number) {
  // Only format the few events that fall near today, including UTC+14 and DST days.
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat('en-GB', {
      timeZone: place.zone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
  } catch {
    format = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
  }
  const parts = (stamp: number) =>
    Object.fromEntries(format.formatToParts(stamp).map(({ type, value }) => [type, value]))
  const today = parts(now)
  const events = transitions(place, now - 26 * hour, now + 26 * hour)
  const result: { rise?: string; set?: string; light: boolean } = { light: daylight(now, place) }
  for (const event of events) {
    const t = parts(event.at)
    if (t.day !== today.day || t.month !== today.month || t.year !== today.year) continue
    const rounded = parts(event.at + 30_000)
    result[event.light ? 'rise' : 'set'] = rounded.hour + ':' + rounded.minute
  }
  return result
}
export function themeAt(mode: Theme, place: SunPlace | undefined, now: number, systemDark: boolean) {
  if (mode === 'light' || mode === 'dark') return mode
  const p = mode === 'sun' ? locateSun(place) : undefined
  if (!p) return systemDark ? 'dark' : 'light'
  return daylight(now, p) ? 'light' : 'dark'
}
