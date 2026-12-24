/**
 * Cards, identities and Indian IDs (Aadhaar, PAN) for card, address and KYC forms, and SSH keys for a site's
 * "add SSH key" box: which items fit a form, and the values they fill. Only an SSH key's public half is ever filled. The content script says which roles the form has; values go only to the frame the menu was for.
 */
import { displayTitle, text } from '../../pass-fe/web/src/lib/items'
import type { Item } from '../../pass-fe/web/src/lib/store'
import type { Payload } from '../../pass-fe/web/src/lib/items'
import type { DetailGroup, DetailRole, DetailValues } from '../content/details'
import { groupOf } from '../content/details'
import { describePublicKey, publicBlob, sshFingerprint } from '../shared/ssh'

export const DETAIL_TYPES = ['card', 'identity', 'aadhaar', 'pan', 'ssh_key'] as const

/** "08/29", "8/2029", "2029-08" → ["08", "2029"]. */
export function expiry(raw: string): [string, string] | null {
  const n = raw.match(/\d+/g)
  if (!n || n.length < 2) return null
  const [a, b] = n
  const [month, year] = a.length === 4 ? [b, a] : [a, b]
  const m = Number(month)
  if (!(m >= 1 && m <= 12)) return null
  return [String(m).padStart(2, '0'), year.length === 2 ? `20${year}` : year]
}

/** Which groups of fields an item type fills. ID items also fill the name, birthday and address next to their number. */
function fills(type: string, group: DetailGroup, groups: Set<DetailGroup>) {
  switch (type) {
    case 'card': return group === 'card'
    case 'identity': return group === 'person'
    case 'aadhaar': case 'pan': return group === 'id' || (group === 'person' && groups.has('id'))
    case 'ssh_key': return group === 'ssh'
    default: return false
  }
}

/** The values `p` fills into a form with `roles`. */
export function detailValues(p: Payload, roles: DetailRole[]): DetailValues {
  const groups = new Set(roles.map(groupOf))
  const name = (text(p, 'full_name') || text(p, 'cardholder')).trim()
  const parts = name.split(/\s+/).filter(Boolean)
  const address = text(p, 'address').split('\n').map((l) => l.trim()).filter(Boolean)
  const exp = expiry(text(p, 'expiry'))
  const all: DetailValues = {
    'cc-name': text(p, 'cardholder'),
    'cc-number': text(p, 'number').replace(/\D/g, ''),
    'cc-exp-month': exp?.[0], 'cc-exp-year': exp?.[1], 'cc-exp': exp ? `${exp[0]}/${exp[1].slice(-2)}` : undefined,
    'cc-csc': text(p, 'cvv'),
    name, 'given-name': parts[0], 'family-name': parts.slice(1).join(' ') || undefined,
    email: text(p, 'email'), tel: text(p, 'phone'), organization: text(p, 'company'), bday: text(p, 'birthday'),
    'street-address': address.join(', '), 'address-line1': address[0],
    'address-line2': address.length > 2 ? address[1] : undefined,
    'postal-code': /\b\d{6}\b|\b\d{5}(-\d{4})?\b/.exec(text(p, 'address'))?.[0],
    aadhaar: text(p, 'aadhaar_number').replace(/\D/g, ''),
    pan: text(p, 'pan_number').replace(/\s/g, '').toUpperCase(),
    // The public key only, and only when it really is one
    'ssh-public-key': publicBlob(text(p, 'public_key')) ? text(p, 'public_key').trim() : undefined,
  }
  const out: DetailValues = {}
  for (const role of new Set(roles)) {
    const v = all[role]
    // cc-exp is put together in the page from month and year, in the format the field asks for
    if (role === 'cc-exp' && fills(p.type, 'card', groups)) { out['cc-exp-month'] = all['cc-exp-month']; out['cc-exp-year'] = all['cc-exp-year'] }
    if (v && fills(p.type, groupOf(role), groups)) out[role] = v
  }
  return out
}

/** Whether to offer `item` for a form with `roles`. */
export function suggests(item: Item, roles: DetailRole[]): boolean {
  const p = item.payload
  const has = (r: DetailRole) => roles.includes(r)
  const person = roles.filter((r) => groupOf(r) === 'person')
  const fit = p.type === 'card' ? roles.some((r) => groupOf(r) === 'card')
    : p.type === 'identity' ? person.length >= (has('email') || has('tel') ? 2 : 1)
    : p.type === 'aadhaar' ? has('aadhaar')
    : p.type === 'pan' ? has('pan')
    : p.type === 'ssh_key' ? has('ssh-public-key')
    : false
  return fit && Object.keys(detailValues(p, roles)).length > 0
}

/** A line under the item's name in the menu: the card's last digits, the email, or the masked number. */
export function detailSubtitle(p: Payload): string {
  const last4 = (s: string) => s.replace(/\D/g, '').slice(-4)
  switch (p.type) {
    case 'card': { const d = last4(text(p, 'number')); return [d ? `•••• ${d}` : '', text(p, 'expiry')].filter(Boolean).join(' · ') }
    case 'identity': return text(p, 'email') || text(p, 'phone') || text(p, 'address').split('\n')[0]
    case 'aadhaar': { const d = last4(text(p, 'aadhaar_number')); return d ? `Aadhaar •••• ${d}` : 'Aadhaar' }
    case 'pan': { const v = text(p, 'pan_number').toUpperCase(); return v ? `PAN ${v.slice(0, 2)}••••${v.slice(-2)}` : 'PAN' }
    case 'ssh_key': {
      const key = text(p, 'public_key')
      const fp = sshFingerprint(key)
      return [describePublicKey(key), fp ? `${fp.slice(0, 15)}…` : ''].filter(Boolean).join(' · ')
    }
    default: return ''
  }
}

export function detailSummary(i: Item, vaultName?: string) {
  const p = i.payload
  return { id: i.id, title: displayTitle(p), subtitle: detailSubtitle(p), vault: vaultName ?? '', icon: { type: p.type, title: p.title } as Payload }
}
