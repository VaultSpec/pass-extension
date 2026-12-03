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
