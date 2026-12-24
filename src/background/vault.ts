/**
 * The vault, held by the background and nowhere else. This is the web app's PassStore (sign-in, unlock, sync, items),
 * running with extension storage and Argon2 in this context.
 *
 * Keys and decrypted items live in this context's memory only. Locking (by hand, after the auto-lock time, or when the
 * browser closes) drops them. While unlocked, a timer keeps the background alive so the vault doesn't lock itself
 * every time the browser idles the service worker; locked, it's allowed to stop.
 */
import { PassStore } from '../../pass-fe/web/src/lib/store'
import type { Item, ItemLink, OrgInfo, Phase, VaultInfo } from '../../pass-fe/web/src/lib/store'
import { lockAfter } from '../../pass-fe/web/src/lib/recovery'
import type { AppRules } from '../../pass-fe/web/src/lib/recovery'
import { argon2Direct } from '../../pass-fe/web/src/crypto/argon2'
import { DOMAINS, type Domain } from '../../pass-fe/web/src/account'
import { ext } from '../shared/ext'
import { getSettings } from '../shared/settings'
import { MirrorStorage, sessionArea } from './storage'

export type PublicVault = Omit<VaultInfo, 'key'> & { key: number[] }

/** What extension pages see of the store: everything but the keys. */
export interface Snapshot {
  phase: Phase
  email: string
  remember: boolean
  fingerprint: string
  selectedVault: string | null
  syncing: boolean
  syncError: string | null
  vaults: PublicVault[]
  /** Organisations you're in: for grouping vaults and suggesting a work vault. */
  orgs: OrgInfo[]
  /** What they ask the apps to do. */
  rules: AppRules
  items: Item[]
  generated: PassStore['generated']
  /** Your links to items, and the vaults others can open too. */
  links: ItemLink[]
  sharedVaults: PassStore['sharedVaults']
  unlocked: boolean
  /** Whether Cloud has version 2 accounts on (usernames, OPAQUE sign-in): null until checked. */
  accountsV2: boolean | null
}

export function browserName() {
  const ua = navigator.userAgent
  if (/Firefox\//.test(ua)) return 'Firefox'
  if (/Edg\//.test(ua)) return 'Edge'
  if (/Chrome\//.test(ua)) return 'Chrome'
  if (/Safari\//.test(ua)) return 'Safari'
  return 'Browser'
}

let store: PassStore | null = null
let starting: Promise<PassStore> | null = null
let lastUsed = Date.now()
let ticker: ReturnType<typeof setInterval> | null = null
const listeners = new Set<() => void>()

/** The store, once saved state has been read back. */
export function vault(): Promise<PassStore> {
  starting ??= (async () => {
    const local = new MirrorStorage(ext.storage.local)
    const session = new MirrorStorage(sessionArea())
    await Promise.all([local.load(), session.load()])
    const s = new PassStore({ local, session, argon2: argon2Direct, deviceName: `${browserName()} extension` })
    s.subscribe(() => { onChange(s); listeners.forEach((fn) => fn()) })
    store = s
    return s
  })()
  return starting
}

export const onVaultChange = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn) }

export const isUnlocked = () => store?.phase.name === 'unlocked'

/** Anything the user does with the vault counts as use for auto-lock. */
export function touch() { lastUsed = Date.now() }

function onChange(s: PassStore) {
  if (s.phase.name === 'unlocked') {
    if (!ticker) {
      lastUsed = Date.now()
      ticker = setInterval(() => void tick(), 20_000)
    }
  } else if (ticker) {
    clearInterval(ticker)
    ticker = null
  }
  void ext.action.setBadgeText({ text: '' }).catch(() => {})
}

async function tick() {
  const s = store
  if (!s || s.phase.name !== 'unlocked') return
  const autoLock = lockAfter((await getSettings()).autoLock, s.rules.autoLock)
  if (autoLock > 0 && Date.now() - lastUsed > autoLock * 60_000) {
    s.lock()
    return
  }
  // Calling an extension API resets the service worker's idle timer, so the vault stays open until it's due to lock
  await ext.runtime.getPlatformInfo().catch(() => {})
}

export function snapshot(s: PassStore): Snapshot {
  return {
    phase: s.phase, email: s.email, remember: s.remember, fingerprint: s.fingerprint, selectedVault: s.selectedVault,
    syncing: s.syncing, syncError: s.syncError,
    vaults: s.vaults.map((v) => ({ ...v, key: [] })),
    orgs: s.orgs, rules: s.rules, items: s.items, generated: s.generated,
    links: s.links, sharedVaults: s.sharedVaults, unlocked: s.phase.name === 'unlocked', accountsV2: s.accountsV2,
  }
}

const b64 = (bytes: Uint8Array) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s) }
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

/**
 * The store methods extension pages may call, with arguments rebuilt from this context's own copies (an item or vault
 * passed in is looked up by id, so a page can't hand in a stale version or a vault key).
 */
export async function call(method: string, args: unknown[]): Promise<unknown> {
  const s = await vault()
  touch()
  const item = (x: unknown) => {
    const id = (x as { id?: string } | null)?.id
    const found = id ? s.items.find((i) => i.id === id) : undefined
    if (!found) throw new Error('This item changed or was deleted. Go back and try again.')
    return found
  }
  const vaultOf = (x: unknown) => {
    const found = s.vault((x as { id?: string } | null)?.id ?? '')
    if (!found) throw new Error('That vault isn’t available.')
    return found
  }
  const str = (i: number) => String(args[i] ?? '')
  /** When a link ends. Dates cross to here as text. */
  const lasting = (x: unknown) => {
    const { once, expiresAt } = (x ?? {}) as { once?: unknown; expiresAt?: unknown }
    const end = new Date(String(expiresAt))
    if (Number.isNaN(end.getTime())) throw new Error('Choose how long the link lasts.')
    return { once: once === true, expiresAt: end }
  }
  switch (method) {
    case 'checkAccounts': return s.checkAccounts()
    case 'checkName': return s.checkName(str(0))
    case 'signIn': return s.signIn(str(0), str(1))
    case 'createAccount': {
      const domain = str(1)
      if (!(DOMAINS as readonly string[]).includes(domain)) throw new Error('Choose an address.')
      return s.createAccount(str(0), domain as Domain, str(2))
    }
    case 'createCloudAccount': return s.createCloudAccount(str(0), str(1))
    case 'requestApprovalAgain': return s.requestApprovalAgain()
    case 'useCodeInstead': return s.useCodeInstead()
    case 'checkApproval': return s.checkApproval()
    case 'resendCode': return s.resendCode()
    case 'backToSignIn': return s.backToSignIn()
    case 'verify': return s.verify(str(0))
    case 'finishSignUp': return s.finishSignUp()
    case 'unlock': return s.unlock(str(0))
    case 'lock': return s.lock()
    case 'signOut': return s.signOut()
    case 'switchAccount': return s.switchAccount()
    case 'setRemember': return s.setRemember(!!args[0])
    case 'sync': return s.sync()
    case 'selectVault': return s.selectVault((args[0] as string | null) ?? null)
    case 'rememberGenerated': return s.rememberGenerated(str(0))
    case 'forgetGenerated': return s.forgetGenerated(args[0] == null ? undefined : str(0))
    case 'storageUsage': return s.storageUsage()
    case 'createVault': return s.createVault(str(0), args[1] == null ? undefined : str(1))
    case 'updateVault': return s.updateVault(vaultOf(args[0]), str(1), str(2))
    case 'deleteVault': return s.deleteVault(vaultOf(args[0]))
    case 'toggleFavorite': return s.toggleFavorite(item(args[0]))
    case 'remove': return s.remove(item(args[0]))
    case 'move': return s.move(item(args[0]), str(1))
    case 'save': {
      const [payload, existing, vaultId, files, removed] = args as [Item['payload'], Item | null, string, { id: string; name: string; mime: string; data: string }[]?, unknown[]?]
      if (!payload || typeof payload !== 'object' || typeof payload.type !== 'string') throw new Error('Nothing to save.')
      const current = existing ? item(existing) : null
      const removedFiles = (current?.payload.attachments ?? []).filter((a) => (removed ?? []).some((r) => (r as { id?: string }).id === a.id))
      return s.save(payload, current, vaultId, (files ?? []).map((f) => ({ ...f, data: unb64(f.data) })), removedFiles)
    }
    case 'loadShared': return s.loadShared()
    case 'shareItem': {
      const it = item(args[0]), { emails, codes } = (args[1] ?? {}) as { emails?: unknown; codes?: unknown }
      if (!s.canShareItem(it)) throw new Error('You can’t share this item.')
      if (!Array.isArray(emails)) throw new Error('Choose who can open the link.')
      return s.shareItem(it, { ...lasting(args[1]), emails: emails.map(String), codes: codes === true })
    }
    case 'changeLink': return s.changeLink(str(0), lasting(args[1]))
    case 'revokeLink': return s.revokeLink(str(0))
    case 'report': {
      // Filling is reported by the background itself, which does it
      const what = str(0)
      if (what !== 'item.viewed' && what !== 'item.copied') throw new Error(`Unknown action ${what}`)
      return s.report(what, item(args[1]))
    }
    case 'openFile': {
      const it = item(args[0])
      const file = it.payload.attachments?.find((a) => a.id === (args[1] as { id?: string } | null)?.id)
      if (!file) throw new Error('That file isn’t on this item any more.')
      const blob = await s.openFile(it, file)
      return { mime: blob.type, data: b64(new Uint8Array(await blob.arrayBuffer())) }
    }
    default: throw new Error(`Unknown action ${method}`)
  }
}
