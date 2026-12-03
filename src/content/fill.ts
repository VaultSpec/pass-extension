/** Putting values into page fields so that the page's own scripts (React, Vue, Angular…) notice them. */
import type { DetectedField, DetectedForm, FieldRole } from './detect'

/** Sets an input's value through the native setter (frameworks wrap `value`), then fires the events a user would. */
export function setValue(el: HTMLInputElement, value: string) {
  el.focus({ preventScroll: true })
  const proto = Object.getPrototypeOf(el) as object
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set
    ?? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  if (setter) setter.call(el, value)
  else el.value = value
  el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertReplacementText', data: value }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
}

/** A code into one field, or one digit per box. */
export function setCode(field: DetectedField, code: string) {
  if (field.segments?.length) {
    const digits = code.replace(/\s/g, '').split('')
    field.segments.forEach((box, i) => setValue(box, digits[i] ?? ''))
    field.segments.at(-1)?.blur()
  } else setValue(field.el, code.replace(/\s/g, ''))
}

export interface FillValues {
  username?: string
  password?: string
  /** A new password: goes into new and confirm fields. */
  newPassword?: string
  totp?: string
}

/** Fills what `values` has into the fields of `form` with matching roles. Returns how many fields changed. */
export function fillForm(form: DetectedForm, values: FillValues): number {
  let n = 0
  const put = (roles: FieldRole[], value: string | undefined) => {
    if (value == null) return
    for (const f of form.fields) {
      if (!roles.includes(f.role)) continue
      if (f.role === 'totp') setCode(f, value)
      else setValue(f.el, value)
      n++
    }
  }
  put(['username'], values.username)
  if (form.kind === 'change-password') {
    put(['current-password'], values.password)
    put(['new-password', 'confirm-password'], values.newPassword)
  } else {
    put(['current-password'], values.password)
    put(['new-password', 'confirm-password'], values.newPassword ?? (form.kind === 'signup' ? values.password : undefined))
  }
  put(['totp'], values.totp)
  return n
}

const SUBMIT_TEXT = /^(log ?in|sign ?in|continue|next|submit|verify|confirm|go|enter|done)\b/i

/**
 * Sends a filled form the way the user would: clicking its sign-in button (so the page's own handlers run), or
 * `requestSubmit()`. Forms built without a <form> element get their nearest sign-in button clicked.
 */
export function submitForm(form: DetectedForm): boolean {
  const last = form.fields.at(-1)?.segments?.at(-1) ?? form.fields.at(-1)?.el
  if (!last || !last.isConnected) return false
  const usable = (b: Element): b is HTMLElement => b instanceof HTMLElement && !(b as HTMLButtonElement).disabled &&
    b.getClientRects().length > 0 && b.getAttribute('aria-disabled') !== 'true'
  const label = (b: Element) => ((b as HTMLInputElement).value || b.textContent || b.getAttribute('aria-label') || '').trim()
  if (form.form) {
    const buttons = [...form.form.querySelectorAll('button, input[type=submit], input[type=image]')]
    const button = buttons.find((b) => usable(b) && ((b as HTMLButtonElement).type === 'submit' || b instanceof HTMLInputElement))
      ?? buttons.find((b) => usable(b) && SUBMIT_TEXT.test(label(b)))
    if (button) { (button as HTMLElement).click(); return true }
    form.form.requestSubmit()
    return true
  }
  // No <form>: look outward from the last field for a sign-in button
  let scope: Element | null = last.parentElement
  for (let depth = 0; scope && depth < 6; depth++, scope = scope.parentElement) {
    const button = [...scope.querySelectorAll('button, [role=button], input[type=submit]')].find((b) => usable(b) && SUBMIT_TEXT.test(label(b)))
    if (button) { (button as HTMLElement).click(); return true }
  }
  return false
}
