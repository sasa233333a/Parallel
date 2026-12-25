export function pageVersion(doc: Document) {
  return doc.querySelector<HTMLMetaElement>('meta[name="parallel-version"]')?.content
}

export async function latestPage(signal: AbortSignal) {
  const response = await fetch('/index.html', { cache: 'no-store', signal })
  if (!response.ok) return
  return new window.DOMParser().parseFromString(await response.text(), 'text/html')
}
