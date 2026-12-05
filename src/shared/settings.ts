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
  autofill: AutofillSettings
  /** Lock the extension when the desktop app locks (when connected). */
  lockWithApp: boolean
  /** Offer to save and use passkeys on websites (needs access to all sites). */
  passkeys: boolean
}

/**
 * How filling starts:
 *  - suggest: the menu opens in the field; the user picks a login.
 *  - click: clicking a sign-in field fills the login when exactly one matches the site; otherwise the menu.
 *  - pageLoad: as click, and a sign-in form is filled when the page loads if exactly one login matches.
 */
export type AutofillMode = 'suggest' | 'click' | 'pageLoad'

export interface AutofillSettings {
  mode: AutofillMode
  /** Open the menu when a sign-in field gets focus (Tab or click), not only on click. */
  openOnFocus: boolean
  /** After filling a login with a one-time code, fill the code when the site asks for it. */
  fillCodeStep: boolean
  /** Send the form after filling a login or code. */
  submitAfterFill: boolean
}

export const DEFAULTS: Settings = {
  autoLock: 15, inlineMenu: true, offerToSave: true, neverSave: [], theme: 'system', lockWithApp: true, passkeys: true,
  autofill: { mode: 'suggest', openOnFocus: true, fillCodeStep: true, submitAfterFill: false },
}
const KEY = 'settings'

export async function getSettings(): Promise<Settings> {
  const got = (await ext.storage.local.get(KEY))[KEY] as Partial<Settings> | undefined
  return { ...DEFAULTS, ...got, autofill: { ...DEFAULTS.autofill, ...got?.autofill } }
}

export type SettingsPatch = Partial<Omit<Settings, 'autofill'>> & { autofill?: Partial<AutofillSettings> }

export async function setSettings(patch: SettingsPatch): Promise<Settings> {
  const now = await getSettings()
  const next: Settings = { ...now, ...patch, autofill: { ...now.autofill, ...patch.autofill } }
  await ext.storage.local.set({ [KEY]: next })
  return next
}

export const AUTO_LOCK_CHOICES: [number, string][] = [[1, '1 min'], [5, '5 min'], [15, '15 min'], [60, '1 hour'], [240, '4 hours'], [0, 'When the browser closes']]
