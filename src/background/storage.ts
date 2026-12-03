/**
 * The web store reads and writes its saved session synchronously (localStorage). Here that's a copy in memory, loaded
 * from extension storage when the background starts and written back on every change.
 *   local   → storage.local   ("Remember this device": kept across browser restarts)
 *   session → storage.session (kept in memory by the browser until it closes; never written to disk)
 * Only what the web app keeps in localStorage goes here: refresh tokens, the account's sealed keys and the sealed
 * generator history. Never the password, the account key or vault keys.
 */
import type { KeyValue } from '../../pass-fe/web/src/lib/store'
import { ext } from '../shared/ext'

const PREFIX = 'vsp.'

export class MirrorStorage implements KeyValue {
  private map = new Map<string, string>()
  constructor(private area: chrome.storage.StorageArea | undefined) {}

  async load() {
    if (!this.area) return
    try {
      const all = await this.area.get(null)
      for (const [k, v] of Object.entries(all)) if (k.startsWith(PREFIX) && typeof v === 'string') this.map.set(k, v)
    } catch { /* unavailable: behaves like private browsing */ }
  }

  getItem(key: string) { return this.map.get(key) ?? null }
  setItem(key: string, value: string) {
    this.map.set(key, String(value))
    void this.area?.set({ [key]: String(value) }).catch(() => {})
  }
  removeItem(key: string) {
    this.map.delete(key)
    void this.area?.remove(key).catch(() => {})
  }
}

/** storage.session where the browser has it (Chrome 102+, Firefox 115+, Safari 16.4+); otherwise memory only. */
export function sessionArea(): chrome.storage.StorageArea | undefined {
  const area = (ext.storage as { session?: chrome.storage.StorageArea }).session
  try {
    // Content scripts must never read it (the default in Chrome; set it anyway)
    void (area as unknown as { setAccessLevel?: (o: { accessLevel: string }) => Promise<void> })?.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' })?.catch?.(() => {})
  } catch { /* not supported */ }
  return area
}
