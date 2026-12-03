/**
 * The connection to VaultSpec Pass on this computer (docs/desktop-app.md): pairing, unlocking with Touch ID (or the
 * computer's password) there, and locking when the app locks.
 *
 * Chrome-family browsers and Firefox reach the app through native messaging (host `me.vaultspec.pass`, a port kept
 * open while it's needed); Safari through its extension handler, one message at a time. Only the account key, sealed
 * to this extension's pairing key, ever comes back; the vault is still opened here.
 */
import * as V from '../../pass-fe/web/src/crypto/vsp'
import { ext } from '../shared/ext'
import { openUnlock, pairingCode } from '../shared/pairing'
import { getSettings } from '../shared/settings'
import { UserError } from './autofill'
import { browserName, onVaultChange, vault } from './vault'

export const HOST = 'me.vaultspec.pass'
const KEY = 'desktop'
const isSafari = browserName() === 'Safari'

interface AppState { signedIn: boolean; unlocked: boolean; email: string | null }
interface Saved { seed: string; paired: boolean }
type Reply = { id: number; result?: Record<string, unknown>; error?: { code: string; message: string } }

/** What the popup shows about the connection. */
export interface DesktopStatus {
  /** The browser lets the extension talk to apps on the computer (the optional "nativeMessaging" permission). */
  permission: boolean
  /** The app answered. */
  available: boolean
  paired: boolean
  /** Shown while pairing, to compare with the app's. */
  code: string
  app: AppState | null
  browser: string
}

// ─── Pairing key ───

async function saved(): Promise<Saved> {
  const got = (await ext.storage.local.get(KEY))[KEY] as Saved | undefined
  if (got?.seed) return got
  const fresh: Saved = { seed: V.b64(V.random(32)), paired: false }
  await ext.storage.local.set({ [KEY]: fresh })
  return fresh
}
const setPaired = async (paired: boolean) => ext.storage.local.set({ [KEY]: { ...(await saved()), paired } })
const publicKeyOf = (s: Saved) => V.xwingPublicKey(V.unb64(s.seed))

export async function hasPermission() {
  if (isSafari) return true
  try { return await ext.permissions.contains({ permissions: ['nativeMessaging'] }) } catch { return false }
}

// ─── Messages ───

let port: chrome.runtime.Port | null = null
let nextId = 1
const waiting = new Map<number, { resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>()
let onState: ((s: AppState) => void) | null = null

function failAll(message: string) {
  for (const [, w] of waiting) { clearTimeout(w.timer); w.reject(new UserError(message, 'unavailable')) }
  waiting.clear()
}

function connect(): chrome.runtime.Port {
  if (port) return port
  const p = ext.runtime.connectNative(HOST)
  p.onMessage.addListener((msg: Reply & { event?: string; state?: AppState }) => {
    if (msg.event === 'state' && msg.state) { onState?.(msg.state); return }
    const w = waiting.get(msg.id)
    if (!w) return
    waiting.delete(msg.id)
    clearTimeout(w.timer)
    if (msg.error) w.reject(new UserError(messageFor(msg.error), msg.error.code))
    else w.resolve(msg.result ?? {})
  })
  p.onDisconnect.addListener(() => {
    void ext.runtime.lastError
    if (port === p) port = null
    watching = false
    failAll('VaultSpec Pass on this computer isn’t available. Open the app and turn on Settings ▸ Browser extensions.')
  })
  port = p
  return p
}

async function request(method: string, params: Record<string, unknown> = {}, timeout = 10_000): Promise<Record<string, unknown>> {
  const id = nextId++
  if (isSafari) {
    const send = (ext.runtime as unknown as { sendNativeMessage(app: string, msg: unknown): Promise<Reply> }).sendNativeMessage
    let reply: Reply
    try { reply = await send(HOST, { id, method, params }) } catch { throw new UserError('VaultSpec Pass for Mac isn’t available. Open the app and turn on Settings ▸ Browser extensions.', 'unavailable') }
    if (reply?.error) throw new UserError(messageFor(reply.error), reply.error.code)
    return reply?.result ?? {}
  }
  const p = connect()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { waiting.delete(id); reject(new UserError('VaultSpec Pass on this computer didn’t answer.', 'timeout')) }, timeout)
    waiting.set(id, { resolve, reject, timer })
    try { p.postMessage({ id, method, params }) } catch { clearTimeout(timer); waiting.delete(id); reject(new UserError('VaultSpec Pass on this computer isn’t available.', 'unavailable')) }
  })
}

function messageFor(e: { code: string; message: string }) {
  switch (e.code) {
    case 'declined': return 'Not allowed in VaultSpec Pass.'
    case 'not_paired': return 'This browser isn’t connected to VaultSpec Pass any more. Connect it again in Settings.'
    case 'other_account': return 'VaultSpec Pass on this computer is signed in to a different account.'
    case 'not_signed_in': return 'Sign in to VaultSpec Pass on this computer first.'
    case 'locked': return 'Unlock VaultSpec Pass on this computer first.'
    case 'disabled': return 'Turn on Settings ▸ Browser extensions in VaultSpec Pass on this computer.'
    default: return e.message || 'VaultSpec Pass on this computer couldn’t do that.'
  }
}

// ─── What the popup asks for ───

export async function status(): Promise<DesktopStatus> {
  const s = await saved()
  const pk = publicKeyOf(s)
  const base: DesktopStatus = { permission: await hasPermission(), available: false, paired: s.paired, code: pairingCode(pk), app: null, browser: browserName() }
  if (!base.permission) return base
  try {
    const r = await request('hello', { browser: base.browser, publicKey: V.b64(pk) }, 4000)
    const paired = !!r.paired
    if (paired !== s.paired) await setPaired(paired)
    if (paired) void watch()
    return { ...base, available: true, paired, app: (r.state as AppState) ?? null }
  } catch {
    return base
  }
}

/** Pairs this browser with the app. The app asks the user to confirm the code; this waits for that. */
export async function pair() {
  const s = await saved()
  await request('pair', { browser: browserName(), publicKey: V.b64(publicKeyOf(s)) }, 3 * 60_000)
  await setPaired(true)
  void watch()
  return status()
}

export async function unpair() {
  const s = await saved()
  try { await request('unpair', { publicKey: V.b64(publicKeyOf(s)) }, 4000) } catch { /* the app may be gone */ }
  await ext.storage.local.remove(KEY)
  port?.disconnect()
  port = null
  return status()
}

/** Unlocks the vault with the account key from the app, after the user approves there. */
export async function unlock() {
  const store = await vault()
  if (store.phase.name !== 'unlock') throw new UserError('VaultSpec Pass isn’t locked.')
  const s = await saved()
  if (!s.paired) throw new UserError('Connect this browser to VaultSpec Pass on this computer first, in Settings.', 'not_paired')
  const email = store.email.toLowerCase()
  const nonce = V.b64(V.random(16))
  const r = await request('unlock', { browser: browserName(), publicKey: V.b64(publicKeyOf(s)), email, nonce }, 3 * 60_000)
  if (String(r.email ?? '').toLowerCase() !== email) throw new UserError('VaultSpec Pass on this computer is signed in to a different account.', 'other_account')
  let key: Uint8Array
  try { key = await openUnlock(V.unb64(s.seed), r as { ciphertext: string; sealed: V.Envelope }, email, nonce) }
  catch { throw new UserError('The answer from VaultSpec Pass couldn’t be opened. Connect this browser again in Settings.', 'bad_answer') }
  await store.unlockWithAccountKey(key)
  void watch()
}

// ─── Locking with the app ───

let watching = false
let pollTimer: ReturnType<typeof setInterval> | null = null

async function appChanged(state: AppState) {
  const [store, settings] = await Promise.all([vault(), getSettings()])
  if (!settings.lockWithApp || store.phase.name !== 'unlocked') return
  const sameAccount = state.email?.toLowerCase() === store.email.toLowerCase()
  if (!state.unlocked && (sameAccount || !state.signedIn)) store.lock()
}

/** While the vault is unlocked and the browser is paired, follow the app's lock state. */
export async function watch() {
  const store = await vault()
  if (store.phase.name !== 'unlocked' || !(await saved()).paired || !(await hasPermission())) return
  if (isSafari) {
    pollTimer ??= setInterval(() => {
      void (async () => {
        if ((await vault()).phase.name !== 'unlocked') { clearInterval(pollTimer!); pollTimer = null; return }
        try { await appChanged((await request('status', {}, 4000)).state as AppState) } catch { /* app gone: stay as we are */ }
      })()
    }, 15_000)
    return
  }
  if (watching) return
  watching = true
  onState = (st) => void appChanged(st)
  try { await request('watch', {}, 8000) } catch { watching = false }
}

// Start following the app whenever the vault unlocks (by password too)
let wasUnlocked = false
onVaultChange(() => {
  void vault().then((s) => {
    const unlocked = s.phase.name === 'unlocked'
    if (unlocked && !wasUnlocked) void watch()
    wasUnlocked = unlocked
  })
})
