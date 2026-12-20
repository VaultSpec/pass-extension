/**
 * Passkeys on websites: answering `navigator.credentials.create()` / `.get()` with passkeys kept in the vault, in the
 * same format the phone and desktop apps use (protocol.md §6, Passkeys), so a passkey saved here signs in everywhere.
 *
 * The page never chooses the origin: it comes from the frame that sent the request, and the relying party ID must be
 * that host or a registrable parent of it. Nothing is signed or saved without the user choosing it in Pass's prompt
 * (a modal request) or menu (a conditional request in the username field).
 */
import { parse } from 'tldts'
import { displayTitle, passkeysOf, text, typeOf } from '../../pass-fe/web/src/lib/items'
import type { Passkey, Payload } from '../../pass-fe/web/src/lib/items'
import type { Item } from '../../pass-fe/web/src/lib/store'
import { ext } from '../shared/ext'
import { getSettings } from '../shared/settings'
import {
  assertionAuthData, attestationObject, b64url, clientDataJSON, newKey, registrationAuthData, sha256, sign, spki, unb64url, ES256,
} from '../shared/webauthn'
import { touch, vault } from './vault'
import { vaultChoices, workVault } from '../shared/workVaults'

type Sender = chrome.runtime.MessageSender
type Json = Record<string, unknown>
export type Reply =
  | { result: 'fallback' }
  | { result: 'credential'; credential: Json }
  | { result: 'error'; name: string; message: string }

const FALLBACK: Reply = { result: 'fallback' }
const notAllowed = (message = 'The operation either timed out or was not allowed.'): Reply => ({ result: 'error', name: 'NotAllowedError', message })

// ─── Relying party ───────────────────────────────────────────────────────────

export interface RelyingParty { origin: string; rpId: string; host: string }

/** The origin of a frame and the RP ID it may use, or null when WebAuthn rules (or Pass) don't allow it. */
export function relyingParty(frameUrl: string, rpId?: unknown): RelyingParty | null {
  let u: URL
  try { u = new URL(frameUrl) } catch { return null }
  const host = u.hostname.toLowerCase()
  const local = host === 'localhost' || host.endsWith('.localhost')
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null
  const id = (typeof rpId === 'string' && rpId ? rpId : host).toLowerCase()
  if (host !== id && !host.endsWith(`.${id}`)) return null
  // The RP ID must be at least a registrable domain (never a public suffix such as co.uk or github.io)
  const info = parse(id, { allowPrivateDomains: true })
  if (!local && (info.isIp || !info.domain || !id.endsWith(info.domain))) return null
  return { origin: u.origin, rpId: id, host }
}

const hostOf = (url: string) => {
  try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase() } catch { return '' }
}
const forRp = (urls: string[] | undefined, rpId: string) => (urls ?? []).some((u) => { const h = hostOf(u); return h === rpId || h.endsWith(`.${rpId}`) })

// ─── Finding, signing and saving ─────────────────────────────────────────────

export interface Found { item: Item; passkey: Passkey }

/** Passkeys for `rpId`; only those the site lists, when it lists some. */
export function passkeysFor(items: Item[], rpId: string, allow: string[] = []): Found[] {
  const out: Found[] = []
  for (const item of items) {
    if (typeOf(item.payload) !== 'login') continue
    for (const passkey of passkeysOf(item.payload)) {
      if (passkey.rp_id !== rpId) continue
      if (allow.length && !allow.includes(passkey.credential_id)) continue
      out.push({ item, passkey })
    }
  }
  return out
}

export const refOf = (f: Found) => `${f.item.id}:${f.passkey.id}`

export function passkeySummary(f: Found, vaultName?: string) {
  return {
    ref: refOf(f), title: displayTitle(f.item.payload), userName: f.passkey.user_name || f.passkey.user_display_name || '',
    vault: vaultName ?? '', icon: { type: 'login', title: f.item.payload.title, urls: f.item.payload.urls?.slice(0, 1) ?? [] } as Payload,
  }
}

const allowList = (options: Json) =>
  Array.isArray(options.allowCredentials) ? (options.allowCredentials as { id?: string }[]).map((d) => String(d.id ?? '')).filter(Boolean) : []

/** Signs a sign-in request with a passkey. */
export async function assertion(f: Found, rp: RelyingParty, options: Json): Promise<Json> {
  const clientData = clientDataJSON('webauthn.get', String(options.challenge ?? ''), rp.origin)
  const authData = await assertionAuthData(rp.rpId)
  const signature = await sign(unb64url(f.passkey.key), authData, await sha256(clientData))
  touch()
  return {
    kind: 'get', id: f.passkey.credential_id,
    response: { clientDataJSON: b64url(clientData), authenticatorData: b64url(authData), signature: b64url(signature), userHandle: f.passkey.user_handle },
    extensions: {},
  }
}

class Excluded extends Error {}

/**
 * The login a new passkey goes on when the user hasn't picked one: the site's login with the same user name, else one
 * with no user name (protocol §6, Saving).
 */
function defaultLogin(logins: Item[], userName: string) {
  return logins.find((i) => userName && text(i.payload, 'username').toLowerCase() === userName.toLowerCase())
    ?? logins.find((i) => !text(i.payload, 'username'))
}

/** The site's logins in vaults the user can change. */
function loginsForRp(s: Awaited<ReturnType<typeof vault>>, rpId: string) {
  const editable = new Set(s.vaults.filter((v) => v.canEdit).map((v) => v.id))
  return s.items.filter((i) => editable.has(i.vaultId) && typeOf(i.payload) === 'login' && forRp(i.payload.urls, rpId))
}

/**
 * Makes a passkey, saves it and returns the registration response. It goes on `target` when the user picked a login,
 * on a new login in `vaultId` when they chose a new one (`null`), else on the matching login in `vaultId`.
 */
async function register(rp: RelyingParty, options: Json, vaultId: string, target?: Item | null): Promise<Json> {
  const s = await vault()
  const user = (options.user ?? {}) as { id?: string; name?: string; displayName?: string }
  const rpInfo = (options.rp ?? {}) as { name?: string }
  const excluded = Array.isArray(options.excludeCredentials) ? (options.excludeCredentials as { id?: string }[]).map((d) => d.id) : []
  if (passkeysFor(s.items, rp.rpId).some((f) => excluded.includes(f.passkey.credential_id))) throw new Excluded()

  const { pkcs8, x, y } = await newKey()
  const credentialId = crypto.getRandomValues(new Uint8Array(16))
  const userName = String(user.name ?? '')
  const passkey: Passkey = {
    id: crypto.randomUUID(), credential_id: b64url(credentialId), rp_id: rp.rpId, rp_name: rpInfo.name || undefined,
    user_handle: String(user.id ?? ''), user_name: userName, user_display_name: user.displayName || undefined,
    key: b64url(pkcs8), created: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  }

  const existing = target !== undefined ? target
    : defaultLogin(s.items.filter((i) => i.vaultId === vaultId && typeOf(i.payload) === 'login' && forRp(i.payload.urls, rp.rpId)), userName)
  const payload: Payload = existing
    ? { ...existing.payload, ...(text(existing.payload, 'username') ? {} : { username: userName }),
        passkeys: [...passkeysOf(existing.payload).filter((k) => !(k.rp_id === rp.rpId && k.user_handle === passkey.user_handle)), passkey] }
    : { type: 'login', title: rpInfo.name || rp.rpId, favorite: false, username: userName, password: '', urls: [`https://${rp.rpId}`], passkeys: [passkey] }
  touch()
  await s.save(payload, existing ?? null, existing?.vaultId ?? vaultId)

  const clientData = clientDataJSON('webauthn.create', String(options.challenge ?? ''), rp.origin)
  const authData = await registrationAuthData(rp.rpId, credentialId, x, y)
  const credProps = !!(options.extensions as Json | undefined)?.credProps
  return {
    kind: 'create', id: passkey.credential_id,
    response: {
      clientDataJSON: b64url(clientData), attestationObject: b64url(attestationObject(authData)),
      authenticatorData: b64url(authData), publicKey: b64url(spki(x, y)),
    },
    extensions: credProps ? { credProps: { rk: true } } : {},
  }
}

// ─── Modal requests: the prompt at the top of the page ───────────────────────

interface Pending {
  id: string; token: string; tabId: number; frameId: number; kind: 'create' | 'get'
  rp: RelyingParty; options: Json; resolve: (r: Reply) => void; timer: ReturnType<typeof setTimeout>
}
const pending = new Map<string, Pending>()

export const isPasskeyPrompt = (token: unknown) => pending.has(String(token))

function finish(p: Pending, reply: Reply) {
  if (!pending.delete(p.token)) return
  clearTimeout(p.timer)
  p.resolve(reply)
  void ext.tabs.sendMessage(p.tabId, { type: 'prompt.close' }, { frameId: 0 }).catch(() => {})
}

/** A site called create() or get() (not conditional). Resolves when the user has chosen, or straight away with "fallback". */
export async function request(msg: { id?: string; kind?: string; options?: Json }, sender: Sender): Promise<Reply> {
  const tabId = sender.tab?.id
  const frameUrl = sender.url
  if (tabId == null || tabId < 0 || !frameUrl || !msg.options || (msg.kind !== 'create' && msg.kind !== 'get')) return FALLBACK
  if (!(await getSettings()).passkeys) return FALLBACK
  const options = msg.options
  const rp = relyingParty(frameUrl, msg.kind === 'create' ? (options.rp as Json | undefined)?.id : options.rpId)
  if (!rp) return FALLBACK
  // A frame from another site than the tab: leave it to the browser, which applies the frame's permissions policy
  const top = sender.tab?.url ? relyingParty(sender.tab.url) : null
  if ((sender.frameId ?? 0) !== 0 && top?.origin !== rp.origin) return FALLBACK
  if (msg.kind === 'create') {
    const algs = Array.isArray(options.pubKeyCredParams) ? (options.pubKeyCredParams as { alg?: number }[]).map((p) => p.alg) : []
    if (algs.length && !algs.includes(ES256)) return FALLBACK
  }

  const s = await vault()
  const phase = s.phase.name
  if (phase === 'signIn' || phase === 'verify' || phase === 'approve') return FALLBACK
  if (msg.kind === 'get' && phase === 'unlocked' && !passkeysFor(s.items, rp.rpId, allowList(options)).length) return FALLBACK

  // One request per tab at a time: a newer one replaces the older
  for (const p of pending.values()) if (p.tabId === tabId) finish(p, notAllowed())
  const timeout = Math.min(Math.max(Number(options.timeout) || 300_000, 30_000), 600_000)
  return new Promise<Reply>((resolve) => {
    const token = crypto.randomUUID()
    const p: Pending = {
      id: String(msg.id ?? ''), token, tabId, frameId: sender.frameId ?? 0, kind: msg.kind as 'create' | 'get', rp, options, resolve,
      timer: setTimeout(() => finish(p, notAllowed()), timeout),
    }
    pending.set(token, p)
    void ext.tabs.sendMessage(tabId, { type: 'prompt.show', token }, { frameId: 0 }).then(
      (shown) => { if (!shown) finish(p, FALLBACK) },
      () => finish(p, FALLBACK),
    )
  })
}

/** The site gave up (AbortSignal): close the prompt. */
export function cancel(id: unknown, sender: Sender) {
  for (const p of pending.values()) if (p.tabId === sender.tab?.id && p.id === String(id)) finish(p, notAllowed())
}

export function forgetTab(tabId: number) {
  for (const p of pending.values()) if (p.tabId === tabId) finish(p, notAllowed())
}

function promptFor(token: unknown, sender: Sender): Pending {
  const p = pending.get(String(token))
  if (!p || sender.tab?.id !== p.tabId) throw Object.assign(new Error('This request has ended.'), { code: 'expired' })
  return p
}

export async function promptState(token: unknown, sender: Sender) {
  const p = promptFor(token, sender)
  const s = await vault()
  const unlocked = s.phase.name === 'unlocked'
  const user = (p.options.user ?? {}) as { name?: string; displayName?: string }
  const rpName = String((p.options.rp as Json | undefined)?.name ?? '') || p.rp.rpId
  const userName = String(user.name || user.displayName || '')
  // Saving: the site's logins to put the passkey on, the likeliest first
  const logins = unlocked && p.kind === 'create' ? loginsForRp(s, p.rp.rpId) : []
  const likely = defaultLogin(logins, String(user.name ?? '')) ?? (logins.length === 1 ? logins[0] : undefined)
  const multiVault = s.vaults.filter((v) => v.canEdit).length > 1
  const choices = (likely ? [likely, ...logins.filter((i) => i !== likely)] : logins).map((i) => ({
    id: i.id, title: displayTitle(i.payload), username: text(i.payload, 'username'), hasTotp: false,
    note: [passkeysOf(i.payload).some((k) => k.rp_id === p.rp.rpId) ? 'has a passkey' : '', multiVault ? s.vault(i.vaultId)?.name ?? '' : '']
      .filter(Boolean).join(' · '),
    icon: { type: 'login', title: i.payload.title, urls: i.payload.urls?.slice(0, 1) ?? [] } as Payload,
  }))
  return {
    kind: 'passkey' as const, mode: p.kind, unlocked, rpId: p.rp.rpId, rpName,
    userName, logins: choices, suggested: likely?.id ?? null,
    passkeys: unlocked && p.kind === 'get' ? passkeysFor(s.items, p.rp.rpId, allowList(p.options)).map((f) => passkeySummary(f, s.vault(f.item.vaultId)?.name)) : [],
    vaults: unlocked ? vaultChoices(s) : [],
    work: unlocked && p.kind === 'create' ? workVault(s, p.rp.rpId, userName) : null,
    selectedVault: s.selectedVault,
  }
}

/** The user's choice in the prompt. */
export async function promptAction(msg: { token: string; action: 'use' | 'save' | 'other' | 'cancel'; ref?: string; vaultId?: string; itemId?: string | null }, sender: Sender) {
  const p = promptFor(msg.token, sender)
  if (msg.action === 'other') return finish(p, FALLBACK)
  if (msg.action === 'cancel') return finish(p, notAllowed())
  const s = await vault()
  if (s.phase.name !== 'unlocked') throw Object.assign(new Error('Unlock VaultSpec Pass first.'), { code: 'locked' })
  if (msg.action === 'use' && p.kind === 'get') {
    const found = passkeysFor(s.items, p.rp.rpId, allowList(p.options)).find((f) => refOf(f) === msg.ref)
    if (!found) throw new Error('That passkey isn’t in your vault any more.')
    finish(p, { result: 'credential', credential: await assertion(found, p.rp, p.options) })
    s.report('item.filled', found.item)
    return { title: displayTitle(found.item.payload) }
  }
  if (msg.action === 'save' && p.kind === 'create') {
    // A login the user picked: one of this site's, in a vault they can change
    let item: Item | null | undefined
    if (typeof msg.itemId === 'string') {
      item = loginsForRp(s, p.rp.rpId).find((i) => i.id === msg.itemId)
      if (!item) throw new Error('That login isn’t in your vault any more.')
    } else if (msg.itemId === null) item = null
    const target = item ? s.vault(item.vaultId)
      : s.vaults.find((v) => v.id === msg.vaultId && v.canEdit) ?? s.vaults.find((v) => v.id === s.selectedVault && v.canEdit) ?? s.vaults.find((v) => v.canEdit)
    if (!target) throw new Error('You don’t have a vault you can save to.')
    try {
      finish(p, { result: 'credential', credential: await register(p.rp, p.options, target.id, item) })
    } catch (e) {
      if (e instanceof Excluded) { finish(p, { result: 'error', name: 'InvalidStateError', message: 'A passkey for this account is already saved in VaultSpec Pass.' }); return null }
      throw e
    }
    return { vault: target.name, title: item ? displayTitle(item.payload) : undefined }
  }
  throw new Error('Not allowed.')
}

export async function closePrompt(token: unknown, sender: Sender) {
  finish(promptFor(token, sender), notAllowed())
}

export async function promptResize(token: unknown, height: number, sender: Sender) {
  const p = promptFor(token, sender)
  await ext.tabs.sendMessage(p.tabId, { type: 'prompt.resize', height: Math.min(560, Math.max(60, Math.round(height))) }, { frameId: 0 }).catch(() => {})
}
