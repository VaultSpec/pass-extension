/** Extension settings (not secret), in storage.local. */
import { ext } from './ext'

export interface Settings {
  /** Minutes without use before the vault locks; 0 = only when the browser closes. */
  autoLock: number
  /** Show the VaultSpec icon and menu in sign-in fields (needs access to all sites). */
  inlineMenu: boolean
  /** Offer to save or update logins after a form is sent. */
  offerToSave: boolean
  /** Sites (registrable domains) where saving was turned off with “Never for this site”. */
  neverSave: string[]
  theme: 'system' | 'light' | 'dark'
}

export const DEFAULTS: Settings = { autoLock: 15, inlineMenu: true, offerToSave: true, neverSave: [], theme: 'system' }
const KEY = 'settings'

export async function getSettings(): Promise<Settings> {
  const got = await ext.storage.local.get(KEY)
  return { ...DEFAULTS, ...(got[KEY] as Partial<Settings> | undefined) }
}

export async function setSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = { ...(await getSettings()), ...patch }
  await ext.storage.local.set({ [KEY]: next })
  return next
}

export const AUTO_LOCK_CHOICES: [number, string][] = [[1, '1 min'], [5, '5 min'], [15, '15 min'], [60, '1 hour'], [240, '4 hours'], [0, 'When the browser closes']]
