/**
 * Card, address and ID fields: what each is for, and filling them. Sign-in fields are found by detect.ts; these are
 * the rest of a checkout, sign-up or KYC form (card number, name, address, Aadhaar, PAN), and the box where a server
 * or code host asks for an SSH public key.
 */
import { setValue } from './fill'

export type DetailRole =
  | 'cc-name' | 'cc-number' | 'cc-exp' | 'cc-exp-month' | 'cc-exp-year' | 'cc-csc'
  | 'name' | 'given-name' | 'family-name' | 'email' | 'tel' | 'organization' | 'bday'
  | 'street-address' | 'address-line1' | 'address-line2' | 'postal-code'
  | 'aadhaar' | 'pan'
  | 'ssh-public-key'

export type DetailGroup = 'card' | 'person' | 'id' | 'ssh'

export const groupOf = (role: DetailRole): DetailGroup =>
  role.startsWith('cc-') ? 'card' : role === 'aadhaar' || role === 'pan' ? 'id' : role === 'ssh-public-key' ? 'ssh' : 'person'

export type DetailElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
export interface DetailField { el: DetailElement; role: DetailRole }

const AUTOCOMPLETE: Record<string, DetailRole> = {
  'cc-name': 'cc-name', 'cc-number': 'cc-number', 'cc-exp': 'cc-exp', 'cc-exp-month': 'cc-exp-month', 'cc-exp-year': 'cc-exp-year',
  'cc-csc': 'cc-csc', name: 'name', 'given-name': 'given-name', 'family-name': 'family-name', email: 'email', tel: 'tel',
  'tel-national': 'tel', organization: 'organization', bday: 'bday', 'street-address': 'street-address',
  'address-line1': 'address-line1', 'address-line2': 'address-line2', 'postal-code': 'postal-code',
}

/** Word rules, in order: the first that matches wins. */
const RULES: [RegExp, DetailRole][] = [
  // "Name as on PAN", "Address as per Aadhaar": the name or address, not the number
  [/^(?!.*\b(name|father|mother|birth|dob|date|address|mobile|phone|email)\b).*(aadh?aa?r|uidai|\buid\b)/i, 'aadhaar'],
  [/^(?!.*\b(name|father|mother|birth|dob|date|address|mobile|phone|email)\b).*((^|[^a-z])pan([^a-z]|$)|pan.?card|pan.?no|pan.?number|permanent.?account)/i, 'pan'],
  [/birth|\bdob\b|bday/i, 'bday'],
  [/card.?number|cardnumber|cc.?num|credit.?card|debit.?card|card.?no\b|\bpan_?card_?num/i, 'cc-number'],
  [/cvv|cvc|csc|security.?code|card.?code|card.?verification/i, 'cc-csc'],
  [/exp.*month|month.*exp|\bmm\b(?!.*yy)/i, 'cc-exp-month'],
  [/exp.*year|year.*exp|\b(yy|yyyy)\b(?!.*mm)/i, 'cc-exp-year'],
  [/expir|exp.?date|mm.?\/.?yy|valid.?thru|valid.?till/i, 'cc-exp'],
  [/card.?holder|name.?on.?card|holder.?name|cc.?name/i, 'cc-name'],
  [/first.?name|given.?name|\bfname\b|forename/i, 'given-name'],
  [/last.?name|family.?name|surname|\blname\b/i, 'family-name'],
  [/company|organi[sz]ation|business.?name/i, 'organization'],
  [/^(?!.*(user|login|company|business|card|father|mother|spouse|nominee|file|nick|key|ssh|token|server|host|device)).*(full.?name|your.?name|\bname\b)/i, 'name'],
  [/address.?(line)?.?2|apartment|\bapt\b|suite|flat|landmark/i, 'address-line2'],
  [/address.?(line)?.?1|street|house|building/i, 'address-line1'],
  [/address/i, 'street-address'],
  [/zip|postal|post.?code|pin.?code|pincode/i, 'postal-code'],
  [/e.?mail/i, 'email'],
  [/phone|mobile|\btel\b|contact.?number/i, 'tel'],
]

function words(el: DetailElement): string {
  const parts = [el.name, el.id, (el as HTMLInputElement).placeholder, el.getAttribute('aria-label'), el.getAttribute('data-testid')]
  for (const label of Array.from(el.labels ?? [])) parts.push(label.textContent)
  const by = el.getAttribute('aria-labelledby')
  if (by) for (const id of by.split(/\s+/)) parts.push(el.ownerDocument.getElementById(id)?.textContent ?? null)
  // fullName → full Name, card_number → card number
  return parts.filter(Boolean).join(' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * An SSH public key box: "SSH key content" (Hostinger), "Key" with "Begins with 'ssh-rsa'…" (GitHub), "Public key".
 * The key's name or title field next to it, and anything asking for a private key, isn't one.
 */
const SSH_WORDS = /\bssh\b|authori[sz]ed.?keys?|public.?key|\bpub.?key/i
const NOT_SSH = /private|passphrase|fingerprint|\b(name|title|label|comment)\b/i
const SSH_EXAMPLE = /(ssh-(rsa|ed25519|dss)|ecdsa-sha2|sk-ssh|sk-ecdsa)/i

function isSSHPublicKey(el: DetailElement, w: string): boolean {
  if (el instanceof HTMLSelectElement) return false
  const example = SSH_EXAMPLE.test(`${(el as HTMLInputElement).placeholder ?? ''} ${el.getAttribute('aria-describedby') ? describedBy(el) : ''}`)
  return example || (SSH_WORDS.test(w) && !NOT_SSH.test(w))
}

function describedBy(el: Element): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean)
  return ids.map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '').join(' ')
}

const FILLABLE = new Set(['text', 'email', 'tel', 'number', 'date', 'month', ''])

/** What a field is for, or null. Passwords, search boxes and one-time codes are never details. */
export function detailRole(el: Element): DetailRole | null {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return null
  if (el.disabled || (el as HTMLInputElement).readOnly) return null
  if (el instanceof HTMLInputElement && !FILLABLE.has((el.getAttribute('type') ?? '').toLowerCase())) return null
  const ac = (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
  if (ac.some((t) => t === 'one-time-code' || t.endsWith('password') || t === 'username')) return null
  const token = ac.at(-1)
  if (token && AUTOCOMPLETE[token]) return AUTOCOMPLETE[token]
  const w = words(el)
  if (isSSHPublicKey(el, w)) return 'ssh-public-key'
  if (!w || /search|captcha|coupon|promo|otp|one.?time/i.test(w)) return null
  for (const [re, role] of RULES) if (re.test(w)) return role
  if (el instanceof HTMLInputElement && el.type === 'email') return 'email'
  if (el instanceof HTMLInputElement && el.type === 'tel') return 'tel'
  return null
}

const shown = (el: HTMLElement) => {
  if (!el.isConnected) return false
  const r = el.getBoundingClientRect()
  if (r.width < 4 || r.height < 4) return false
  const s = getComputedStyle(el)
  return s.visibility !== 'hidden' && s.display !== 'none'
}

/** The detail fields that go with `el`: those of its form, or of the page when there's no <form>. */
export function detailFields(el: Element | null, isVisible: (el: HTMLElement) => boolean = shown): DetailField[] {
  const form = (el as DetailElement | null)?.form ?? null
  const scope: ParentNode = form ?? el?.ownerDocument ?? document
  const out: DetailField[] = []
  for (const x of Array.from(scope.querySelectorAll('input, select, textarea')) as DetailElement[]) {
    if (!form && x.form) continue
    const role = detailRole(x)
    if (role && isVisible(x)) out.push({ el: x, role })
  }
  // A form for adding an SSH key isn't a sign-up or address form: its "Name" is the key's name
  return out.some((f) => f.role === 'ssh-public-key') ? out.filter((f) => f.role === 'ssh-public-key') : out
}

export type DetailValues = Partial<Record<DetailRole, string>>

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** Picks the option of a drop-down that matches `value` (months by number or name, years by 2 or 4 digits). */
function chooseOption(el: HTMLSelectElement, value: string, role: DetailRole): boolean {
  const wanted = new Set([value.toLowerCase()])
  if (role === 'cc-exp-month') { const n = Number(value); wanted.add(String(n)); wanted.add(MONTHS[n - 1]) }
  if (role === 'cc-exp-year') { wanted.add(value.slice(-2)) }
  const norm = (s: string) => s.trim().toLowerCase()
  const options = Array.from(el.options)
  const hit = options.find((o) => wanted.has(norm(o.value)) || wanted.has(norm(o.text)))
    ?? options.find((o) => [...wanted].some((w) => w.length >= 3 && (norm(o.text).startsWith(w) || norm(o.value).startsWith(w))))
  if (!hit) return false
  el.focus({ preventScroll: true })
  el.value = hit.value
  el.dispatchEvent(new Event('input', { bubbles: true }))
  el.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

/** A birthday (YYYY-MM-DD) the way the field asks for it. */
function formatDate(el: DetailElement, iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!m || (el instanceof HTMLInputElement && el.type === 'date')) return iso
  const [, y, mo, d] = m
  const hint = `${(el as HTMLInputElement).placeholder ?? ''} ${el.getAttribute('pattern') ?? ''}`.toLowerCase()
  if (/mm.?dd/.test(hint)) return `${mo}/${d}/${y}`
  if (/yyyy.?mm/.test(hint)) return iso
  // dd/mm/yyyy: the usual order in India and most of the world
  return `${d}/${mo}/${y}`
}

/** An expiry (MM/YYYY) the way the field asks for it: MM/YY unless it's long enough for MM/YYYY. */
function formatExpiry(el: DetailElement, month: string, year: string): string {
  const hint = `${(el as HTMLInputElement).placeholder ?? ''}`.toLowerCase()
  const max = (el as HTMLInputElement).maxLength
  if (/yyyy/.test(hint) || max >= 7 && max < 10 && !/yy/.test(hint)) return `${month}/${year}`
  return `${month}/${year.slice(-2)}`
}

/** Fills each field whose role has a value. Returns how many changed. */
export function fillDetails(fields: DetailField[], values: DetailValues): number {
  let n = 0
  for (const { el, role } of fields) {
    let value = values[role]
    if (role === 'cc-exp' && values['cc-exp-month'] && values['cc-exp-year']) value = formatExpiry(el, values['cc-exp-month'], values['cc-exp-year'])
    if (!value) continue
    if (role === 'bday') value = formatDate(el, value)
    if (el instanceof HTMLSelectElement) { if (chooseOption(el, value, role)) n++; continue }
    if (el instanceof HTMLTextAreaElement) {
      el.focus({ preventScroll: true })
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set
      if (setter) setter.call(el, value); else el.value = value
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertReplacementText', data: value }))
      el.dispatchEvent(new Event('change', { bubbles: true }))
      n++
      continue
    }
    const max = el.maxLength
    setValue(el, max > 0 && value.length > max && role !== 'cc-number' ? value.slice(0, max) : value)
    n++
  }
  return n
}
