/** When a field event fills straight away, opens the menu, or does nothing. Pure, so it's tested on its own. */
import type { FieldRole, FormKind } from '../content/detect'
import type { AutofillSettings } from './settings'

/**
 * - click: the user clicked a sign-in field
 * - focus: a field got focus from the keyboard (Tab)
 * - icon: the VaultSpec icon in the field, or Alt+↓: always the menu
 * - load: the page loaded with a sign-in form
 */
export type Trigger = 'click' | 'focus' | 'icon' | 'load'

export interface FieldContext {
  trigger: Trigger
  role: FieldRole
  kind: FormKind
  /** Logins saved for this frame's site (for code fields: those with a one-time code). */
  matches: number
  /** The frame is from another site than the tab. */
  crossOrigin: boolean
  /** An http page that isn't localhost or an IP on this machine. */
  insecure: boolean
  topFrame: boolean
  /** The field is empty. */
  empty: boolean
}

export type Decision = 'fill' | 'menu' | 'nothing'

export function decideFill(a: AutofillSettings, c: FieldContext): Decision {
  const signup = c.kind === 'signup' || c.role === 'new-password' || c.role === 'confirm-password'
  // Filling without a pick: exactly one login, this site, a secure page, a sign-in (not sign-up) field
  const fillable = c.matches === 1 && !c.crossOrigin && !c.insecure && !signup &&
    (c.role === 'username' || c.role === 'current-password' || c.role === 'totp')

  switch (c.trigger) {
    case 'icon':
      return 'menu'
    case 'load':
      return a.mode === 'pageLoad' && fillable && c.topFrame && c.empty && c.role !== 'totp' ? 'fill' : 'nothing'
    case 'click':
      if (!c.empty) return 'nothing'
      return a.mode !== 'suggest' && fillable ? 'fill' : 'menu'
    case 'focus':
      return c.empty && a.openOnFocus ? 'menu' : 'nothing'
  }
}
