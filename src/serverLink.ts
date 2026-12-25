export type ServerTarget = { origin: string; code: string }

// Accept only an origin or a Parallel invitation. A URL parser on its own
// would silently drop credentials, relative segments or a non-root path.
export function serverTarget(input: string): ServerTarget {
  const value = input.trim()
  const invalid = '请填写网站根地址，或粘贴完整的 Parallel 邀请链接。'
  const match =
    /^(?:(https?):\/\/)?(\[[a-f0-9:]+\]|[^/\\@?#:%\s]+)(:\d{1,5})?\/?(?:#invite=([A-Za-z0-9_-]{22}))?$/i.exec(
      value,
    )
  if (!match || value.length > 1024 || /\p{Cc}/u.test(value)) throw Error(invalid)
  if (!match[1] && !match[2].includes('.') && !match[2].includes(':') && match[2] !== 'localhost')
    throw Error(invalid)
  let url: URL
  try {
    url = new URL((match[1] || 'https') + '://' + match[2] + (match[3] || ''))
  } catch {
    throw Error(invalid)
  }
  if (url.port === '0' || url.hostname === 'parallel.invalid' || url.hostname.endsWith('.'))
    throw Error(invalid)
  if (url.protocol !== 'https:' && !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    throw Error('远程服务器请使用 HTTPS 地址。HTTP 仅限本机。')
  return { origin: url.origin, code: match[4] || '' }
}

export function invitationCode(input: string, origin: string) {
  const value = input.trim()
  if (/^[A-Za-z0-9_-]{22}$/.test(value)) return value
  try {
    const target = serverTarget(value)
    if (target.origin !== origin) throw Error('wrongServer')
    if (target.code) return target.code
  } catch (error) {
    if (error instanceof Error && error.message === 'wrongServer') throw error
  }
  throw Error('expired')
}
