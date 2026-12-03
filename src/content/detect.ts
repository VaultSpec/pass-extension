/**
 * Finds sign-in, sign-up and one-time-code fields on a page.
 *
 * Each text-like input gets a role from (in order) its autocomplete token, its type, and the words in its name, id,
 * label, placeholder and aria-label. Fields are then grouped by form (or, for script-driven pages without a <form>,
 * by the page) and each group gets a kind: login, sign-up, change-password or one-time code.
 */

export type FieldRole = 'username' | 'current-password' | 'new-password' | 'confirm-password' | 'totp'
export type FormKind = 'login' | 'signup' | 'change-password' | 'totp'

export interface DetectedField {
  el: HTMLInputElement
  role: FieldRole
  /** For a code split over one box per digit: every box, in order. */
  segments?: HTMLInputElement[]
}

export interface DetectedForm {
  kind: FormKind
  form: HTMLFormElement | null
  fields: DetectedField[]
}

export interface DetectOptions {
  /** Whether a field is shown. Pages hide decoy fields; tests pass `() => true` (no layout). */
  isVisible?: (el: HTMLElement) => boolean
}

const TEXTLIKE = new Set(['text', 'email', 'tel', 'password', 'number', ''])

const USERNAME = /(user.?name|login|e.?mail|account|identifier|userid|user.?id|benutzer|usuario|courriel|mail|phone.?or.?email|member.?id)/i
const NOT_USERNAME = /(search|query|captcha|coupon|promo|zip|postal|city|street|address|first.?name|last.?name|full.?name|company|subject|message|comment)/i
const TOTP = /(one.?time|otp|totp|2fa|two.?factor|mfa|multi.?factor|verification.?code|verify.?code|security.?code|auth.?code|authenticator|sms.?code|passcode|token.?code|\bcode\b|digits?)/i
const NOT_TOTP = /(zip|postal|promo|coupon|discount|gift|captcha|country|area|referral|invite|voucher|post.?code|cvc|cvv|card)/i
const CONFIRM = /(confirm|repeat|again|retype|re.?enter|verify|verification|password2|pass2|pwd2|second)/i
const NEW = /(new|create|choose|set.?password|sign.?up|register|registration)/i
const CURRENT = /(current|old|existing)/i
const SIGNUP = /(sign.?up|signup|register|registration|create.?(an.?)?account|join|get.?started|new.?account|enroll)/i
const LOGIN = /(log.?in|sign.?in|signin|login|auth)/i

/** The words that describe a field. */
export function describe(el: HTMLInputElement): string {
  const parts = [el.name, el.id, el.placeholder, el.getAttribute('aria-label'), el.getAttribute('data-testid'), el.className]
  for (const label of Array.from(el.labels ?? [])) parts.push(label.textContent)
  const by = el.getAttribute('aria-labelledby')
  if (by) for (const id of by.split(/\s+/)) parts.push(el.ownerDocument.getElementById(id)?.textContent ?? null)
  return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim()
}

const tokens = (el: HTMLInputElement) => (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter(Boolean)

export function defaultVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false
  const r = el.getBoundingClientRect()
  if (r.width < 4 || r.height < 4) return false
  const style = el.ownerDocument.defaultView?.getComputedStyle(el)
  return !style || (style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0.05)
}

function usable(el: HTMLInputElement, visible: (el: HTMLElement) => boolean) {
  const type = (el.getAttribute('type') ?? '').toLowerCase()
  return TEXTLIKE.has(type) && !el.disabled && !el.readOnly && visible(el)
}

/** The role a field has on its own, before looking at the rest of its form. Passwords come back as 'current-password'. */
export function roleOf(el: HTMLInputElement): FieldRole | null {
  const type = (el.getAttribute('type') ?? 'text').toLowerCase()
  const ac = tokens(el)
  if (ac.includes('one-time-code')) return 'totp'
  if (ac.includes('new-password')) return 'new-password'
  if (ac.includes('current-password')) return 'current-password'
  if (type === 'password') return 'current-password'
  if (ac.includes('username') || ac.includes('email') || ac.includes('webauthn')) return 'username'
  const words = describe(el)
  if (type === 'search' || /\b(search|q)\b/i.test(el.name)) return null
  if (TOTP.test(words) && !NOT_TOTP.test(words) && looksLikeCode(el)) return 'totp'
  if (type === 'email') return 'username'
  if (USERNAME.test(words) && !NOT_USERNAME.test(words)) return 'username'
  if (type === 'tel' && /phone|mobile/i.test(words) && LOGIN.test(formWords(el))) return 'username'
  return null
}

/** A short field that takes a code: a small maxlength, numeric input mode, or a code-ish name. */
function looksLikeCode(el: HTMLInputElement) {
  const max = el.maxLength
  if (max > 0 && max <= 10) return true
  if (el.inputMode === 'numeric' || el.getAttribute('pattern')?.includes('\\d')) return true
  return /(otp|totp|2fa|mfa|one.?time|verification|authenticator)/i.test(describe(el))
}

function formWords(el: HTMLInputElement): string {
  const form = el.form
  if (!form) return el.ownerDocument.title ?? ''
  const buttons = Array.from(form.querySelectorAll('button, input[type=submit]')).map((b) => (b as HTMLInputElement).value || b.textContent)
  return [form.id, form.name, form.className, form.getAttribute('action'), form.getAttribute('aria-label'), ...buttons,
    ...Array.from(form.querySelectorAll('h1, h2, h3, legend')).map((h) => h.textContent)].filter(Boolean).join(' ')
}

/** One box per digit: at least four neighbouring inputs of maxlength 1. */
function digitBoxes(inputs: HTMLInputElement[]): HTMLInputElement[][] {
  const runs: HTMLInputElement[][] = []
  let run: HTMLInputElement[] = []
  const flush = () => { if (run.length >= 4 && run.length <= 8) runs.push(run); run = [] }
  for (const el of inputs) {
    const single = el.maxLength === 1 && (el.getAttribute('type') ?? 'text') !== 'password'
    if (single && (!run.length || run[0].parentElement?.parentElement === el.parentElement?.parentElement || run[0].parentElement === el.parentElement)) run.push(el)
    else { flush(); if (single) run.push(el) }
  }
  flush()
  return runs
}

/** Every sign-in, sign-up and code form in `root`. */
export function detectForms(root: Document | ShadowRoot | Element, opts: DetectOptions = {}): DetectedForm[] {
  const visible = opts.isVisible ?? defaultVisible
  const inputs = Array.from(root.querySelectorAll('input')).filter((el) => usable(el, visible))
  const groups = new Map<HTMLFormElement | null, HTMLInputElement[]>()
  for (const el of inputs) {
    const form = el.form
    if (!groups.has(form)) groups.set(form, [])
    groups.get(form)!.push(el)
  }
  const out: DetectedForm[] = []
  for (const [form, els] of groups) {
    const found = classifyGroup(els, form)
    if (found) out.push(found)
  }
  return out
}

function classifyGroup(els: HTMLInputElement[], form: HTMLFormElement | null): DetectedForm | null {
  const boxes = digitBoxes(els)
  const inBoxes = new Set(boxes.flat())
  const fields: DetectedField[] = boxes.map((b) => ({ el: b[0], role: 'totp', segments: b }))
  const passwords: HTMLInputElement[] = []
  for (const el of els) {
    if (inBoxes.has(el)) continue
    const role = roleOf(el)
    if (!role) continue
    if (role === 'current-password' || role === 'new-password') passwords.push(el)
    else fields.push({ el, role })
  }

  // Passwords take their meaning from each other: [current, new, confirm], [new, confirm] or [current]
  const words = form ? formWords(passwords[0] ?? els[0]) : ''
  const explicit = (el: HTMLInputElement) => tokens(el).find((t) => t === 'new-password' || t === 'current-password')
  passwords.forEach((el, i) => {
    let role: FieldRole
    const said = explicit(el)
    const d = describe(el)
    if (said === 'current-password') role = 'current-password'
    else if (said === 'new-password') role = i > 0 && CONFIRM.test(d) ? 'confirm-password' : 'new-password'
    else if (passwords.length >= 3) role = i === 0 ? 'current-password' : i === 1 ? 'new-password' : 'confirm-password'
    else if (passwords.length === 2) {
      role = CURRENT.test(describe(passwords[0])) ? (i === 0 ? 'current-password' : 'new-password') : i === 0 ? 'new-password' : 'confirm-password'
    } else role = (NEW.test(d) && !CURRENT.test(d)) || SIGNUP.test(words) && !LOGIN.test(d) ? 'new-password' : 'current-password'
    fields.push({ el, role })
  })

  // A username is only worth filling next to a password, or on its own in a sign-in step (identifier first, password next)
  const hasPassword = passwords.length > 0
  const usernames = fields.filter((f) => f.role === 'username')
  if (!hasPassword && usernames.length && !fields.some((f) => f.role === 'totp')) {
    const lone = usernames.length === 1 && (tokens(usernames[0].el).includes('username') || LOGIN.test(words || formWords(usernames[0].el)) || /identifier|login|user/i.test(describe(usernames[0].el)))
    if (!lone || els.filter((e) => !inBoxes.has(e)).length > 3) return null
  }
  if (hasPassword && usernames.length > 1) {
    // Keep the username closest before the first password
    const first = passwords[0]
    const before = usernames.filter((u) => u.el.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING)
    const keep = before.at(-1) ?? usernames[0]
    for (const u of usernames) if (u !== keep) fields.splice(fields.indexOf(u), 1)
  }
  if (!fields.length) return null

  const roles = new Set(fields.map((f) => f.role))
  let kind: FormKind
  if (roles.has('current-password') && roles.has('new-password')) kind = 'change-password'
  else if (roles.has('new-password')) kind = 'signup'
  else if (roles.has('current-password') || roles.has('username')) kind = 'login'
  else kind = 'totp'
  // Sort by position in the page
  fields.sort((a, b) => (a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  return { kind, form, fields }
}

/** The form a field belongs to, among detected forms. */
export function formOf(forms: DetectedForm[], el: Element): { form: DetectedForm; field: DetectedField } | null {
  for (const form of forms) {
    for (const field of form.fields) if (field.el === el || field.segments?.includes(el as HTMLInputElement)) return { form, field }
  }
  return null
}
