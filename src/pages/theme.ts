import { ext } from '../shared/ext'
import { getSettings } from '../shared/settings'

/** The light/dark choice from settings (system by default), as styles.css expects it. */
export async function applyTheme(theme?: string) {
  const t = theme ?? (await getSettings().catch(() => ({ theme: 'system' }))).theme
  if (t === 'light' || t === 'dark') document.documentElement.dataset.theme = t
  else delete document.documentElement.dataset.theme
  following ||= follow()
}

/** Pages left open (the side panel, menus in web pages) switch as soon as the setting changes elsewhere. */
let following = false
function follow() {
  ext.storage.onChanged.addListener((changes, area) => {
    const next = (changes.settings?.newValue as { theme?: string } | undefined)?.theme
    if (area === 'local' && next) void applyTheme(next)
  })
  return true
}

/** A message to the background, unwrapping `{ ok, value | error }`. */
export async function ask<T = unknown>(message: Record<string, unknown>): Promise<T> {
  const reply = await ext.runtime.sendMessage(message) as { ok: true; value: T } | { ok: false; error: string; code?: string } | undefined
  if (!reply) throw new Error('VaultSpec Pass isn’t responding. Try again.')
  if (!reply.ok) throw Object.assign(new Error(reply.error), { code: reply.code })
  return reply.value
}

/** Calls `fn` whenever the vault changes (locks, unlocks, syncs), for pages that only need to know when. */
export function watchVault(fn: () => void) {
  let port: chrome.runtime.Port | null = null
  let stopped = false
  const connect = () => {
    port = ext.runtime.connect({ name: 'watch' })
    port.onMessage.addListener(() => fn())
    port.onDisconnect.addListener(() => { if (!stopped) setTimeout(connect, 500) })
  }
  connect()
  return () => { stopped = true; port?.disconnect() }
}
