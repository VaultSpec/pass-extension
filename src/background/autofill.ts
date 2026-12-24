/**
 * AutoFill: inline menus, filling, save/update prompts and QR scanning.
 *
 * Content scripts only report what's on the page (a field was clicked, a form was sent) and fill values they're given.
 * Lists of logins appear in extension pages (menu.html, prompt.html) framed into the page, which the page can't read.
 * A value reaches a content script only when the user picks it, and only in the frame the menu was opened from, after
 * that frame confirms it's still on the same origin.
 */
import { displayTitle, generatePassword, parseTotp, text, totpCode, totpsOf, typeOf } from '../../pass-fe/web/src/lib/items'
import type { Item } from '../../pass-fe/web/src/lib/store'
import type { Payload } from '../../pass-fe/web/src/lib/items'
import { bestMatch, displayHost, isLocal, matching, sameSite, siteOf } from '../shared/domain'
import { ext } from '../shared/ext'
import { parseOtpauth } from '../shared/otpauth'
import type { OtpAccount } from '../shared/otpauth'
import { decodeQr } from '../shared/qr'
import type { Crop } from '../shared/qr'
import { getSettings, setSettings } from '../shared/settings'
import { decideFill } from '../shared/autofillPolicy'
import type { Trigger } from '../shared/autofillPolicy'
import type { FieldRole, FormKind } from '../content/detect'
import type { FillValues } from '../content/fill'
import { touch, vault } from './vault'
import type { DetailRole } from '../content/details'
import { detailSummary, detailValues, DETAIL_TYPES, suggests } from './details'
import { assertion, passkeysFor, passkeySummary, refOf, relyingParty } from './passkeys'
import { vaultChoices, workVault } from '../shared/workVaults'
import { generateSSHKey } from '../shared/ssh'

export class UserError extends Error {
  constructor(message: string, public code = 'error') { super(message) }
}

type Sender = chrome.runtime.MessageSender

interface FrameRef { tabId: number; frameId: number; windowId: number; frameUrl: string; topUrl: string | null }
/** A conditional passkey request the frame has open (the site offers passkeys in its username field). */
export interface PasskeyRequest { id: string; options: Record<string, unknown> }
/** The menu of a sign-in field, or (kind "details") of a card, address or ID field. */
interface MenuSession extends FrameRef {
  token: string; role: FieldRole | DetailRole; kind: FormKind | 'details'; at: number
  /** The detail roles on the form. */
  roles?: DetailRole[]
  passkey?: PasskeyRequest
}
interface PendingSave { tabId: number; frameUrl: string; username: string; password: string; at: number }
type Prompt =
  | { token: string; kind: 'save'; tabId: number }
  | { token: string; kind: 'scan'; tabId: number; pageUrl: string; result: { ok: true; value: OtpAccount } | { ok: false; error: string } }

const menus = new Map<string, MenuSession>()
const prompts = new Map<string, Prompt>()
const saves = new Map<number, PendingSave>()
const SAVE_TTL = 3 * 60_000
/** Logins with a one-time code, filled in a tab: their code goes into the code field the site shows next. */
const codeSteps = new Map<number, { url: string; itemId: string; at: number }>()
const CODE_STEP_TTL = 5 * 60_000

const token = () => crypto.randomUUID()

function frameOf(sender: Sender): FrameRef {
  if (!sender.tab?.id || sender.tab.id < 0 || !sender.url) throw new UserError('Not from a tab.')
  return {
    tabId: sender.tab.id, frameId: sender.frameId ?? 0, windowId: sender.tab.windowId, frameUrl: sender.url,
    topUrl: (sender.frameId ?? 0) === 0 ? sender.url : sender.tab.url ?? null,
  }
}

/** A menu or prompt page asking about its own session, from the tab the session belongs to. */
function menuFor(t: unknown, sender: Sender): MenuSession {
  const m = menus.get(String(t))
  if (!m || sender.tab?.id !== m.tabId || Date.now() - m.at > 10 * 60_000) throw new UserError('This menu has expired. Click the field again.', 'expired')
  return m
}
function promptFor(t: unknown, sender: Sender): Prompt {
  const p = prompts.get(String(t))
  if (!p || sender.tab?.id !== p.tabId) throw new UserError('This prompt has expired.', 'expired')
  return p
}

const crossOrigin = (f: FrameRef) => !f.topUrl || !sameSite(f.frameUrl, f.topUrl)

/** Logins (and, for code fields, one-time codes) saved for a page. */
function loginsFor(items: Item[], url: string, role?: FieldRole) {
  const kinds = role === 'totp' ? ['login', 'one_time_code'] : ['login']
  const list = matching(items.filter((i) => kinds.includes(typeOf(i.payload) ?? '')), url)
  return role === 'totp' ? list.filter((i) => totpsOf(i.payload).length) : list
}

function summary(i: Item, vaultName?: string) {
  const p = i.payload
  return {
    id: i.id, title: displayTitle(p), username: text(p, 'username'), hasPassword: !!text(p, 'password'),
    hasTotp: totpsOf(p).length > 0, vault: vaultName ?? '',
    icon: { type: p.type, title: p.title, urls: p.urls?.slice(0, 1) ?? [] } as Payload,
  }
}
export type LoginSummary = ReturnType<typeof summary>

/** The values an item fills: username, password and the current one-time code. */
function valuesOf(p: Payload): FillValues {
  const code = totpsOf(p)[0]
  const totp = code ? parseTotp(code.value) : null
  return {
    username: text(p, 'username') || undefined,
    password: text(p, 'password') || undefined,
    totp: totp ? totpCode(totp) : undefined,
  }
}

async function sendToFrame<T>(tabId: number, frameId: number, message: unknown): Promise<T> {
  return await ext.tabs.sendMessage(tabId, message, { frameId }) as T
}

/** Puts the content script in the tab's top frame if it isn't there (needs activeTab or access to the site). */
export async function ensureContent(tabId: number) {
  try {
    if (await sendToFrame<boolean>(tabId, 0, { type: 'ping' })) return
  } catch { /* not injected */ }
  await ext.scripting.executeScript({ target: { tabId }, files: ['content.js'] })
}

/**
 * Fills a login into one frame, after it confirms it's still on the origin the login was picked for. Remembers logins
 * with a one-time code for the code step, and sends the form if the user asked for that. A work vault's organisation
 * hears that the login was used.
 */
async function fillItem(f: { tabId: number; frameId: number; frameUrl: string }, item: Item, opts: { role?: FieldRole; only?: keyof FillValues; visibleOnly?: boolean } = {}) {
  const { autofill } = await getSettings()
  let values = valuesOf(item.payload)
  if (opts.role === 'totp') values = { totp: values.totp }
  else if (opts.only) values = { [opts.only]: values[opts.only] }
  touch()
  const filled = await sendToFrame<number>(f.tabId, f.frameId, {
    type: 'fill', values, origin: siteOf(f.frameUrl)!.origin, submit: autofill.submitAfterFill, visibleOnly: !!opts.visibleOnly,
  })
  if (filled) (await vault()).report('item.filled', item)
  if (filled && autofill.fillCodeStep && values.totp && opts.role !== 'totp' && !opts.only) {
    codeSteps.set(f.tabId, { url: f.frameUrl, itemId: item.id, at: Date.now() })
  }
  return filled
}

// ─── Field events: click, focus, page load ────────────────────────────────────

/**
 * A sign-in field was clicked or focused, or the page loaded with a sign-in form. Depending on the AutoFill mode, the
 * single matching login is filled, the menu opens (returns its token), or nothing happens.
 */
export async function fieldEvent(msg: { trigger: Trigger; role: FieldRole; kind: FormKind; empty: boolean; passkey?: PasskeyRequest }, sender: Sender) {
  const f = frameOf(sender)
  const [s, settings] = await Promise.all([vault(), getSettings()])
  const unlocked = s.phase.name === 'unlocked'
  const page = siteOf(f.frameUrl)
  if (!page) return null
  const logins = unlocked ? loginsFor(s.items, f.frameUrl, msg.role) : []
  // The site offers passkeys in this field and Pass has one: always the menu, so the user picks
  if (unlocked && msg.empty && msg.trigger !== 'load' && conditionalPasskeys(s.items, f.frameUrl, msg.passkey).length) {
    return { menu: openMenu(sender, msg.role, msg.kind, { passkey: msg.passkey }).token }
  }
  const decision = decideFill(settings.autofill, {
    trigger: msg.trigger, role: msg.role, kind: msg.kind, empty: msg.empty,
    matches: unlocked ? logins.length : 0, crossOrigin: crossOrigin(f),
    insecure: page.scheme === 'http' && !isLocal(page.host), topFrame: f.frameId === 0,
  })
  if (decision === 'menu') return { menu: openMenu(sender, msg.role, msg.kind, { passkey: msg.passkey }).token }
  if (decision === 'fill') {
    const filled = await fillItem(f, logins[0], { role: msg.role, visibleOnly: msg.trigger === 'load' })
    return filled ? { filled } : null
  }
  return null
}

/** A one-time-code field appeared: fill the code of the login just filled in this tab, if there is one. */
export async function codeField(sender: Sender) {
  const f = frameOf(sender)
  const step = codeSteps.get(f.tabId)
  if (!step) return null
  if (Date.now() - step.at > CODE_STEP_TTL) { codeSteps.delete(f.tabId); return null }
  if (!sameSite(step.url, f.frameUrl) || crossOrigin(f)) return null
  const [s, { autofill }] = await Promise.all([vault(), getSettings()])
  if (!autofill.fillCodeStep || s.phase.name !== 'unlocked') return null
  const item = s.items.find((i) => i.id === step.itemId)
  if (!item || !bestMatch(item.payload.urls, f.frameUrl)) return null
  codeSteps.delete(f.tabId)
  const filled = await fillItem(f, item, { role: 'totp' })
  return filled ? { filled } : null
}

/** The tab went to another site: forget its code step. */
export function forgetTab(tabId: number) { codeSteps.delete(tabId); saves.delete(tabId) }

// ─── Inline menu ──────────────────────────────────────────────────────────────

/** Passkeys for a frame's open conditional request. */
function conditionalPasskeys(items: Item[], frameUrl: string, request?: PasskeyRequest) {
  if (!request?.options) return []
  const rp = relyingParty(frameUrl, request.options.rpId)
  if (!rp) return []
  const allow = Array.isArray(request.options.allowCredentials)
    ? (request.options.allowCredentials as { id?: string }[]).map((d) => String(d.id ?? '')).filter(Boolean) : []
  return passkeysFor(items, rp.rpId, allow)
}

const cleanRoles = (roles: unknown): DetailRole[] => Array.isArray(roles) ? roles.filter((r): r is DetailRole => typeof r === 'string').slice(0, 40) : []

export function openMenu(sender: Sender, role: FieldRole | DetailRole, kind: FormKind | 'details', extra: { roles?: unknown; passkey?: PasskeyRequest } = {}) {
  const f = frameOf(sender)
  for (const [k, m] of menus) if (m.tabId === f.tabId && m.frameId === f.frameId || Date.now() - m.at > 10 * 60_000) menus.delete(k)
  const passkey = extra.passkey && typeof extra.passkey.id === 'string' && extra.passkey.options && typeof extra.passkey.options === 'object'
    ? { id: extra.passkey.id, options: extra.passkey.options } : undefined
  const roles = kind === 'details' ? [...new Set([role as DetailRole, ...cleanRoles(extra.roles)])] : undefined
  const m: MenuSession = { ...f, token: token(), role, kind, at: Date.now(), roles, passkey }
  menus.set(m.token, m)
  return { token: m.token }
}

/** Cards, identities and IDs that fit a details menu's form. */
function detailsFor(items: Item[], roles: DetailRole[], focused?: DetailRole) {
  // Items that fill the field the user is in come first (the PAN card in a PAN field), then favourites
  const fillsFocused = (i: Item) => Number(!!focused && !!detailValues(i.payload, roles)[focused])
  return items.filter((i) => (DETAIL_TYPES as readonly string[]).includes(i.payload.type) && suggests(i, roles))
    .sort((a, b) => fillsFocused(b) - fillsFocused(a) || Number(!!b.payload.favorite) - Number(!!a.payload.favorite)
      || displayTitle(a.payload).localeCompare(displayTitle(b.payload)))
}

/** A card, address or ID field was clicked or focused: the menu, when there's something to offer. */
export async function detailFieldEvent(msg: { trigger: Trigger; role: DetailRole; roles?: unknown }, sender: Sender) {
  const [s, settings] = await Promise.all([vault(), getSettings()])
  if (s.phase.name !== 'unlocked') return null
  if (msg.trigger === 'focus' && !settings.autofill.openOnFocus) return null
  const roles = [...new Set([msg.role, ...cleanRoles(msg.roles)])]
  // An SSH key box always gets the menu: it can make a new key there, even with none saved yet
  if (!detailsFor(s.items, roles).length && !(msg.role === 'ssh-public-key' && defaultVault(s))) return null
  return { menu: openMenu(sender, msg.role, 'details', { roles }).token }
}

export async function menuState(t: unknown, sender: Sender) {
  const m = menuFor(t, sender)
  const s = await vault()
  const unlocked = s.phase.name === 'unlocked'
  const page = siteOf(m.frameUrl)
  if (m.kind === 'details') {
    return {
      signedIn: s.phase.name !== 'signIn' && s.phase.name !== 'verify' && s.phase.name !== 'approve',
      unlocked, role: m.role, kind: m.kind, host: displayHost(m.frameUrl), topHost: m.topUrl ? displayHost(m.topUrl) : '',
      crossOrigin: crossOrigin(m), insecure: page?.scheme === 'http' && !isLocal(page.host),
      logins: [], passkeys: [], suggestion: null,
      details: unlocked ? detailsFor(s.items, m.roles ?? [], m.role as DetailRole).map((i) => detailSummary(i, s.vault(i.vaultId)?.name)) : [],
      newSSHKey: newSSHKeyOffer(s, m),
    }
  }
  const suggest = m.role === 'new-password' || m.role === 'confirm-password' || (m.kind === 'signup' && m.role !== 'totp')
  return {
    signedIn: s.phase.name !== 'signIn' && s.phase.name !== 'verify' && s.phase.name !== 'approve',
    unlocked, role: m.role, kind: m.kind,
    host: displayHost(m.frameUrl), topHost: m.topUrl ? displayHost(m.topUrl) : '',
    crossOrigin: crossOrigin(m),
    insecure: page?.scheme === 'http' && !isLocal(page.host),
    logins: unlocked ? loginsFor(s.items, m.frameUrl, m.role as FieldRole).map((i) => summary(i, s.vault(i.vaultId)?.name)) : [],
    suggestion: suggest ? generatePassword(20, { digits: true, symbols: true }) : null,
    passkeys: unlocked && m.role === 'username' ? conditionalPasskeys(s.items, m.frameUrl, m.passkey).map((f) => passkeySummary(f, s.vault(f.item.vaultId)?.name)) : [],
    details: [],
    newSSHKey: null,
  }
}

/** In an SSH key box: the vault a new key would be saved in, or null when there's no box or no vault to save to. */
function newSSHKeyOffer(s: Awaited<ReturnType<typeof vault>>, m: MenuSession) {
  if (s.phase.name !== 'unlocked' || m.role !== 'ssh-public-key') return null
  const target = defaultVault(s)
  return target ? { title: `${siteTitle(m.topUrl || m.frameUrl)} SSH key`, vault: s.vault(target)?.name ?? '' } : null
}

/** Makes an Ed25519 key, saves it as an SSH key item, and returns it. The private key stays in the vault. */
async function createSSHKey(s: Awaited<ReturnType<typeof vault>>, m: MenuSession): Promise<Item> {
  const offer = newSSHKeyOffer(s, m)
  const target = defaultVault(s)
  if (!offer || !target) throw new UserError('You don’t have a vault you can save to.')
  const pair = await generateSSHKey('ed25519', displayHost(m.topUrl || m.frameUrl))
  const payload: Payload = {
    type: 'ssh_key', title: offer.title, favorite: false,
    private_key: pair.privateKey, public_key: pair.publicKey, key_type: pair.keyType,
    notes: `Made for ${displayHost(m.topUrl || m.frameUrl)}.`,
  }
  return s.save(payload, null, target)
}

export async function menuFill(msg: { token: string; itemId?: string; generated?: string; passkey?: string; newSSHKey?: boolean; allowCrossOrigin?: boolean }, sender: Sender) {
  const m = menuFor(msg.token, sender)
  if (crossOrigin(m) && !msg.allowCrossOrigin) throw new UserError(`This form is on ${displayHost(m.frameUrl)}, inside another site.`, 'cross_origin')
  const s = await vault()
  let filled: number
  if (m.kind === 'details') {
    if (s.phase.name !== 'unlocked') throw new UserError('Unlock VaultSpec Pass first.', 'locked')
    touch()
    const item = msg.newSSHKey ? await createSSHKey(s, m) : s.items.find((i) => i.id === msg.itemId)
    if (!item || !suggests(item, m.roles ?? [])) throw new UserError('That item can’t fill this form.')
    menus.delete(m.token)
    touch()
    filled = await sendToFrame<number>(m.tabId, m.frameId, { type: 'fillDetails', values: detailValues(item.payload, m.roles ?? []), origin: siteOf(m.frameUrl)!.origin })
    if (filled) s.report('item.filled', item)
  } else if (msg.passkey) {
    if (s.phase.name !== 'unlocked') throw new UserError('Unlock VaultSpec Pass first.', 'locked')
    const rp = m.passkey ? relyingParty(m.frameUrl, m.passkey.options.rpId) : null
    const found = rp ? conditionalPasskeys(s.items, m.frameUrl, m.passkey).find((f) => refOf(f) === msg.passkey) : undefined
    if (!rp || !found || !m.passkey) throw new UserError('The site isn’t asking for a passkey any more. Reload the page and try again.')
    menus.delete(m.token)
    const credential = await assertion(found, rp, m.passkey.options)
    const ok = await sendToFrame<boolean>(m.tabId, m.frameId, { type: 'passkey.answer', requestId: m.passkey.id, credential, origin: rp.origin })
    filled = ok ? 1 : 0
    if (ok) s.report('item.filled', found.item)
  } else if (msg.generated) {
    if (s.phase.name === 'unlocked') void s.rememberGenerated(msg.generated)
    touch()
    menus.delete(m.token)
    // A suggested password is never sent automatically: the user finishes the sign-up form
    filled = await sendToFrame<number>(m.tabId, m.frameId, { type: 'fill', values: { newPassword: msg.generated }, origin: siteOf(m.frameUrl)!.origin })
  } else {
    if (s.phase.name !== 'unlocked') throw new UserError('Unlock VaultSpec Pass first.', 'locked')
    const item = s.items.find((i) => i.id === msg.itemId)
    if (!item) throw new UserError('That login isn’t in your vault any more.')
    // The item must be for this frame's site; the menu only lists those
    if (!bestMatch(item.payload.urls, m.frameUrl)) throw new UserError('That login is for a different site.')
    menus.delete(m.token)
    filled = await fillItem(m, item, { role: m.role as FieldRole })
  }
  await closeMenu(m)
  if (!filled) throw new UserError('The page changed before the login could be filled.')
  return filled
}

export async function closeMenu(m: { tabId: number; frameId: number; token?: string }) {
  if (m.token) menus.delete(m.token)
  try { await sendToFrame(m.tabId, m.frameId, { type: 'menu.close' }) } catch { /* the page went away */ }
}

export async function closeMenuFor(t: unknown, sender: Sender) {
  return closeMenu(menuFor(t, sender))
}

export async function menuResize(t: unknown, height: number, sender: Sender) {
  const m = menuFor(t, sender)
  try { await sendToFrame(m.tabId, m.frameId, { type: 'menu.resize', height: Math.min(480, Math.max(48, Math.round(height))) }) } catch { /* gone */ }
}

/** Opens the toolbar popup to unlock, where the browser allows it. */
export async function openPopup() {
  const action = ext.action as unknown as { openPopup?: () => Promise<void> }
  if (!action.openPopup) throw new UserError('Click VaultSpec Pass in the toolbar to unlock.')
  try { await action.openPopup() } catch { throw new UserError('Click VaultSpec Pass in the toolbar to unlock.') }
}

// ─── Saving logins ────────────────────────────────────────────────────────────

/** A form with a password was sent. Remembers it and, if there's something to save, offers to. */
export async function submitted(msg: { username?: string; password?: string; newPassword?: string }, sender: Sender) {
  const f = frameOf(sender)
  const settings = await getSettings()
  const site = siteOf(f.frameUrl)
  const password = (msg.newPassword || msg.password || '').slice(0, 4096)
  if (!settings.offerToSave || !site || !password || settings.neverSave.includes(site.site)) return false
  const pending: PendingSave = { tabId: f.tabId, frameUrl: f.frameUrl, username: (msg.username ?? '').trim().slice(0, 512), password, at: Date.now() }
  if (!(await worthSaving(pending))) return false
  saves.set(f.tabId, pending)
  // Pages that don't navigate show it now; pages that do, when the next page loads (pageReady)
  setTimeout(() => void showSavePrompt(f.tabId), 600)
  return true
}

/** Null when the vault already has exactly this login. */
async function saveAction(p: PendingSave): Promise<{ action: 'save' } | { action: 'update'; item: Item } | null> {
  const s = await vault()
  const logins = loginsFor(s.items, p.frameUrl)
  const same = (i: Item) => text(i.payload, 'username').toLowerCase() === p.username.toLowerCase()
  if (logins.some((i) => (same(i) || !p.username) && text(i.payload, 'password') === p.password)) return null
  const existing = p.username ? logins.find(same) : logins.length === 1 ? logins[0] : undefined
  if (existing && s.vault(existing.vaultId)?.canEdit) return { action: 'update', item: existing }
  return { action: 'save' }
}

async function worthSaving(p: PendingSave) {
  const s = await vault()
  return s.phase.name !== 'unlocked' || !!(await saveAction(p))
}

async function showSavePrompt(tabId: number) {
  const p = saves.get(tabId)
  if (!p || Date.now() - p.at > SAVE_TTL) { saves.delete(tabId); return }
  const t = token()
  for (const [k, v] of prompts) if (v.tabId === tabId && v.kind === 'save') prompts.delete(k)
  prompts.set(t, { token: t, kind: 'save', tabId })
  try { await sendToFrame(tabId, 0, { type: 'prompt.show', token: t }) } catch { /* not loaded yet: pageReady shows it */ }
}

/** The top frame of a tab finished loading. */
export async function pageReady(sender: Sender) {
  const f = frameOf(sender)
  if (f.frameId !== 0) return
  const p = saves.get(f.tabId)
  if (!p) return
  if (Date.now() - p.at > SAVE_TTL) { saves.delete(f.tabId); return }
  await showSavePrompt(f.tabId)
}

export async function pendingSaveFor(tabId: number) {
  const p = saves.get(tabId)
  if (!p || Date.now() - p.at > SAVE_TTL) return null
  const s = await vault()
  const action = s.phase.name === 'unlocked' ? await saveAction(p) : { action: 'save' as const }
  if (!action) { saves.delete(tabId); return null }
  return {
    host: displayHost(p.frameUrl), username: p.username, action: action.action,
    itemTitle: action.action === 'update' ? displayTitle(action.item.payload) : '',
  }
}

export async function promptState(t: unknown, sender: Sender) {
  const p = promptFor(t, sender)
  const s = await vault()
  const unlocked = s.phase.name === 'unlocked'
  const vaults = unlocked ? vaultChoices(s) : []
  if (p.kind === 'save') {
    const pending = await pendingSaveFor(p.tabId)
    const login = saves.get(p.tabId)
    return { kind: 'save' as const, unlocked, pending, vaults, work: unlocked && pending && login ? workVault(s, login.frameUrl, login.username) : null }
  }
  const logins = unlocked ? loginsFor(s.items, p.pageUrl).map((i) => summary(i, s.vault(i.vaultId)?.name)) : []
  return { kind: 'scan' as const, unlocked, host: displayHost(p.pageUrl), result: p.result, logins, vaults }
}

function defaultVault(s: Awaited<ReturnType<typeof vault>>, wanted?: string) {
  const editable = s.vaults.filter((v) => v.canEdit)
  return editable.find((v) => v.id === wanted)?.id ?? editable.find((v) => v.id === s.selectedVault)?.id
    ?? editable.find((v) => v.isOwner)?.id ?? editable[0]?.id
}

const siteTitle = (url: string) => {
  const s = siteOf(url)
  if (!s) return 'Login'
  const name = s.exactOnly ? s.host : s.site.split('.')[0]
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** Saves or updates the pending login of a tab. */
export async function savePending(tabId: number, action: 'save' | 'update' | 'never' | 'dismiss', vaultId?: string) {
  const p = saves.get(tabId)
  if (!p) throw new UserError('There’s nothing to save any more.')
  const site = siteOf(p.frameUrl)
  if (action === 'dismiss') { saves.delete(tabId); return null }
  if (action === 'never') {
    const settings = await getSettings()
    if (site) await setSettings({ neverSave: [...new Set([...settings.neverSave, site.site])] })
    saves.delete(tabId)
    return null
  }
  const s = await vault()
  if (s.phase.name !== 'unlocked') throw new UserError('Unlock VaultSpec Pass first.', 'locked')
  touch()
  const found = await saveAction(p)
  let saved: Item
  if (found?.action === 'update' && action === 'update') {
    saved = await s.save({ ...found.item.payload, password: p.password }, found.item, found.item.vaultId)
  } else {
    const target = defaultVault(s, vaultId)
    if (!target) throw new UserError('You don’t have a vault you can save to.')
    const payload: Payload = { type: 'login', title: siteTitle(p.frameUrl), favorite: false, username: p.username, password: p.password, urls: site ? [site.origin] : [] }
    saved = await s.save(payload, null, target)
  }
  saves.delete(tabId)
  return { id: saved.id, title: displayTitle(saved.payload) }
}

export async function promptSave(msg: { token: string; action: 'save' | 'update' | 'never' | 'dismiss'; vaultId?: string }, sender: Sender) {
  const p = promptFor(msg.token, sender)
  const result = await savePending(p.tabId, msg.action, msg.vaultId)
  return result
}

export async function closePrompt(t: unknown, sender: Sender) {
  const p = promptFor(t, sender)
  prompts.delete(p.token)
  try { await sendToFrame(p.tabId, 0, { type: 'prompt.close' }) } catch { /* gone */ }
}

export async function promptResize(t: unknown, height: number, sender: Sender) {
  const p = promptFor(t, sender)
  try { await sendToFrame(p.tabId, 0, { type: 'prompt.resize', height: Math.min(560, Math.max(60, Math.round(height))) }) } catch { /* gone */ }
}

// ─── One-time codes from QR codes ────────────────────────────────────────────

/** Adds a scanned code to a login (or one-time-code item), or saves it as a new login for the page. */
export async function addTotp(msg: { itemId?: string | null; uri: string; pageUrl?: string; vaultId?: string; replace?: boolean }) {
  const parsed = parseOtpauth(msg.uri)
  if (!parsed.ok) throw new UserError(parsed.error)
  const s = await vault()
  if (s.phase.name !== 'unlocked') throw new UserError('Unlock VaultSpec Pass first.', 'locked')
  touch()
  const { uri, issuer, account } = parsed.value
  if (msg.itemId) {
    const item = s.items.find((i) => i.id === msg.itemId)
    const type = item && typeOf(item.payload)
    if (!item || (type !== 'login' && type !== 'one_time_code')) throw new UserError('Choose a login to add the code to.')
    if (!s.vault(item.vaultId)?.canEdit) throw new UserError('You can’t edit items in that vault.')
    if (text(item.payload, 'totp') && text(item.payload, 'totp') !== uri && !msg.replace) {
      throw new UserError(`${displayTitle(item.payload)} already has a one-time code. Replace it?`, 'has_totp')
    }
    const saved = await s.save({ ...item.payload, totp: uri }, item, item.vaultId)
    return { id: saved.id, title: displayTitle(saved.payload) }
  }
  const target = defaultVault(s, msg.vaultId)
  if (!target) throw new UserError('You don’t have a vault you can save to.')
  const site = msg.pageUrl ? siteOf(msg.pageUrl) : null
  const payload: Payload = {
    type: 'login', title: issuer || (msg.pageUrl ? siteTitle(msg.pageUrl) : 'Login'), favorite: false,
    username: account, password: '', totp: uri, urls: site ? [site.origin] : [],
  }
  const saved = await s.save(payload, null, target)
  return { id: saved.id, title: displayTitle(saved.payload) }
}

/** Screenshots the visible tab and reads a QR code in it (or in `crop`). */
export async function captureQr(windowId: number, crop?: Crop): Promise<string | null> {
  const shot = await ext.tabs.captureVisibleTab(windowId, { format: 'png' })
  return decodeQr(shot, crop)
}

async function showScanResult(tabId: number, pageUrl: string, found: string | null, problem?: string) {
  const result = found ? parseOtpauth(found) : { ok: false as const, error: problem ?? 'No QR code found there.' }
  const t = token()
  for (const [k, v] of prompts) if (v.tabId === tabId && v.kind === 'scan') prompts.delete(k)
  prompts.set(t, { token: t, kind: 'scan', tabId, pageUrl, result })
  await ensureContent(tabId)
  await sendToFrame(tabId, 0, { type: 'prompt.show', token: t })
}

/** "Scan QR code" in the inline menu: the whole visible tab first, then the user's selection. */
export async function scanFromMenu(t: unknown, sender: Sender) {
  const m = menuFor(t, sender)
  await closeMenu(m)
  await scanTab(m.tabId, m.windowId)
}

export async function scanTab(tabId: number, windowId: number) {
  const tab = await ext.tabs.get(tabId)
  let found: string | null = null
  try { found = await captureQr(windowId) } catch {
    throw new UserError('VaultSpec Pass can’t see this tab. Open it from the toolbar button and try again.')
  }
  if (found) return showScanResult(tabId, tab.url ?? '', found)
  return selectRegion(tabId)
}

/** Lets the user drag a box around the QR code. */
export async function selectRegion(tabId: number) {
  await ensureContent(tabId)
  await sendToFrame(tabId, 0, { type: 'region.select' })
}

/** The box the user drew (fractions of the viewport), or a cancel. */
export async function regionChosen(msg: { crop?: Crop; cancelled?: boolean }, sender: Sender) {
  const f = frameOf(sender)
  if (f.frameId !== 0 || msg.cancelled || !msg.crop) return
  let found: string | null = null
  try { found = await captureQr(f.windowId, msg.crop) } catch { /* capture refused */ }
  await showScanResult(f.tabId, f.frameUrl, found, 'No QR code found in that area. Try a bigger box, or paste the setup key.')
}

/** The page's own setup key, typed into the scan prompt. */
export async function setScanResult(t: unknown, uri: string, sender: Sender) {
  const p = promptFor(t, sender)
  if (p.kind !== 'scan') throw new UserError('Not a scan.')
  p.result = parseOtpauth(uri)
  if (!p.result.ok) throw new UserError(p.result.error)
}

export async function reselect(t: unknown, sender: Sender) {
  const p = promptFor(t, sender)
  await closePrompt(t, sender)
  await selectRegion(p.tabId)
}

export async function promptAddTotp(msg: { token: string; itemId?: string | null; vaultId?: string; replace?: boolean }, sender: Sender) {
  const p = promptFor(msg.token, sender)
  if (p.kind !== 'scan' || !p.result.ok) throw new UserError('There’s no code to add.')
  return addTotp({ itemId: msg.itemId, uri: p.result.value.uri, pageUrl: p.pageUrl, vaultId: msg.vaultId, replace: msg.replace })
}

// ─── Toolbar popup ────────────────────────────────────────────────────────────

/** The popup's Fill: the chosen login into the active tab's sign-in form (top frame). */
export async function popupFill(msg: { tabId: number; itemId: string; force?: boolean; only?: 'totp' | 'username' | 'password' }) {
  const s = await vault()
  if (s.phase.name !== 'unlocked') throw new UserError('Unlock first.', 'locked')
  const item = s.items.find((i) => i.id === msg.itemId)
  if (!item) throw new UserError('That item isn’t in your vault any more.')
  const tab = await ext.tabs.get(msg.tabId)
  const page = tab.url ? siteOf(tab.url) : null
  if (!page) throw new UserError('There’s nothing to fill on this page.')
  if (!msg.force && !bestMatch(item.payload.urls, tab.url!)) {
    throw new UserError(`${displayTitle(item.payload)} isn’t saved for ${displayHost(tab.url!)}.`, 'not_matching')
  }
  await ensureContent(msg.tabId)
  const filled = await fillItem({ tabId: msg.tabId, frameId: 0, frameUrl: tab.url! }, item, { only: msg.only })
  if (!filled) throw new UserError('No sign-in form found on this page.', 'no_form')
  return filled
}
