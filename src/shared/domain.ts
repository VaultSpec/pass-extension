/**
 * Which saved logins belong to a page. Logins match by registrable domain (eTLD+1, from the Public Suffix List, private
 * suffixes included, so two github.io sites never match each other). IP addresses, localhost and other hosts without a
 * public suffix must match exactly, port included. A login saved for https never matches an http page.
 */
import { parse } from 'tldts'

export interface Site {
  /** https://accounts.example.co.uk */
  origin: string
  scheme: 'http' | 'https'
  /** accounts.example.co.uk */
  host: string
  port: string
  /** example.co.uk, or the whole host for IPs, localhost and intranet names */
  site: string
  /** True when `site` is the exact host (no public suffix to group by). */
  exactOnly: boolean
}

const stripWww = (h: string) => h.replace(/^www\./, '')

export function siteOf(raw: string): Site | null {
  const value = raw.trim()
  if (!value) return null
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(value) ? value : `https://${value}`)
  } catch {
    return null
  }
  const scheme = url.protocol.replace(':', '')
  if (scheme !== 'http' && scheme !== 'https') return null
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (!host) return null
  const info = parse(host, { allowPrivateDomains: true })
  const exactOnly = !!info.isIp || !info.domain || !info.isIcann && !info.isPrivate
  return {
    origin: `${scheme}://${url.host.toLowerCase()}`,
    scheme, host, port: url.port,
    site: exactOnly ? host : info.domain!,
    exactOnly,
  }
}

/** True for the same registrable domain (or the same exact host where there isn't one). */
export function sameSite(a: string, b: string): boolean {
  const x = siteOf(a), y = siteOf(b)
  if (!x || !y) return false
  if (x.exactOnly || y.exactOnly) return x.host === y.host && x.port === y.port
  return x.site === y.site
}

export type Match = 'exact' | 'site'

/** How a saved URL matches a page: the same host, the same site, or not at all. */
export function matchUrl(saved: string, page: string): Match | null {
  const s = siteOf(saved), p = siteOf(page)
  if (!s || !p) return null
  // Never offer an https login on an http page (except on this computer, where http is normal)
  if (s.scheme === 'https' && p.scheme === 'http' && !isLocal(p.host)) return null
  if (s.exactOnly || p.exactOnly) {
    if (s.host !== p.host) return null
    // A saved URL without a port matches the default port only
    return s.port === p.port ? 'exact' : null
  }
  if (s.site !== p.site) return null
  return stripWww(s.host) === stripWww(p.host) ? 'exact' : 'site'
}

export function isLocal(host: string) {
  return host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1' || host === '[::1]' || host === '::1'
}

/** The best match among an item's URLs. */
export function bestMatch(urls: readonly string[] | undefined, page: string): Match | null {
  let best: Match | null = null
  for (const u of urls ?? []) {
    const m = matchUrl(u, page)
    if (m === 'exact') return m
    if (m) best = m
  }
  return best
}

/** Items whose URLs match the page, exact host first, then by title. */
export function matching<T extends { payload: { urls?: string[]; title?: string } }>(items: readonly T[], page: string): T[] {
  const scored = items.map((i) => [i, bestMatch(i.payload.urls, page)] as const).filter(([, m]) => m)
  scored.sort(([a, ma], [b, mb]) => Number(mb === 'exact') - Number(ma === 'exact') || (a.payload.title ?? '').localeCompare(b.payload.title ?? ''))
  return scored.map(([i]) => i)
}

/** What to call a site in the interface: its host without www. */
export const displayHost = (url: string) => {
  const s = siteOf(url)
  return s ? stripWww(s.host) : url
}
