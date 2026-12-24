/**
 * Stands in for web/src/lib/store.ts in the extension's pages (the build points the web screens' imports here).
 *
 * The real store runs in the background, which alone holds the keys. This copy mirrors its state (items and vault
 * names, never keys) over a port and forwards every action as a message, so the web app's sign-in, item, editor and
 * generator screens work unchanged in the popup and side panel.
 */
import { useSyncExternalStore } from 'react'
import type { GeneratedPassword, Item, ItemLink, NewFile, OrgInfo, Phase, VaultInfo } from '../../pass-fe/web/src/lib/store'
import type { Attachment, Payload } from '../../pass-fe/web/src/lib/items'
import type { StorageUsage } from '../../pass-fe/web/src/lib/api'
import type { Domain, NameStatus } from '../../pass-fe/web/src/account'
import { isManager } from '../../pass-fe/web/src/lib/orgs'
import type { Snapshot } from '../background/vault'
import { ext } from '../shared/ext'

export type { GeneratedPassword, Item, ItemLink, NewFile, OrgInfo, Phase, VaultInfo } from '../../pass-fe/web/src/lib/store'
export type Role = VaultInfo['role']

export const AUTO_LOCK_KEY = 'vsp.web.autoLock'
export class Failure extends Error {}

const b64 = (bytes: Uint8Array) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s) }
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

const EMPTY: Snapshot = {
  phase: { name: 'signIn' }, email: '', remember: true, fingerprint: '', selectedVault: null, syncing: false, syncError: null,
  vaults: [], orgs: [], rules: { autoLock: null, clearClipboard: null, secondPasswordLength: 10, noExport: [] }, items: [], generated: [], links: [], sharedVaults: [], unlocked: false, accountsV2: null,
}

class RemoteStore {
  /** False until the background's state has arrived. */
  loaded = false
  private snap: Snapshot = EMPTY
  private vaultList: VaultInfo[] = []
  private listeners = new Set<() => void>()
  private version = 0

  constructor() { this.connect() }

  private connect() {
    const port = ext.runtime.connect({ name: 'store' })
    port.onMessage.addListener((m: { type: string; snapshot?: Snapshot }) => { if (m.type === 'snapshot' && m.snapshot) this.apply(m.snapshot) })
    // The background restarted (or the extension updated): reconnect, which also re-reads its state
    port.onDisconnect.addListener(() => setTimeout(() => this.connect(), 300))
  }

  private apply(s: Snapshot) {
    this.snap = s
    this.vaultList = s.vaults.map((v) => ({ ...v, key: new Uint8Array(0) }))
    this.loaded = true
    this.version++
    this.listeners.forEach((fn) => fn())
  }

  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn) } }
  getVersion = () => this.version

  private async call<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
    const reply = await ext.runtime.sendMessage({ type: 'store.call', method, args }) as
      { ok: true; value: { value: T; snapshot: Snapshot } } | { ok: false; error: string } | undefined
    if (!reply) throw new Failure('VaultSpec Pass isn’t responding. Close this window and try again.')
    if (!reply.ok) throw new Failure(reply.error)
    this.apply(reply.value.snapshot)
    return reply.value.value
  }

  get phase(): Phase { return this.snap.phase }
  get email() { return this.snap.email }
  get remember() { return this.snap.remember }
  get fingerprint() { return this.snap.fingerprint }
  get selectedVault() { return this.snap.selectedVault }
  get syncing() { return this.snap.syncing }
  get syncError() { return this.snap.syncError }
  get items(): Item[] { return this.snap.items }
  get vaults(): VaultInfo[] { return this.vaultList }
  get orgs(): OrgInfo[] { return this.snap.orgs }
  get rules() { return this.snap.rules }
  get generated(): GeneratedPassword[] { return this.snap.generated }
  get links(): ItemLink[] { return this.snap.links }
  get sharedVaults() { return this.snap.sharedVaults }
  /** Whether Cloud has version 2 accounts on: null until checked. */
  get accountsV2() { return this.snap.accountsV2 }
  get hasShared() { return this.links.length > 0 || this.sharedVaults.length > 0 }
  get visibleItems() { return this.selectedVault ? this.items.filter((i) => i.vaultId === this.selectedVault) : this.items }

  vault(id: string) { return this.vaultList.find((v) => v.id === id) }
  itemWithPassword(value: string): Item | undefined {
    return this.items.find((i) => Object.values(i.payload).includes(value) || i.payload.fields?.some((f) => f.value === value))
  }

  // Sign-in. Version 2 accounts (usernames, OPAQUE) run in the background too: the password and account key stay there
  setRemember(remember: boolean) { void this.call('setRemember', remember) }
  checkAccounts() { return this.call<boolean>('checkAccounts') }
  checkName(name: string) { return this.call<NameStatus>('checkName', name) }
  signIn(name: string, password: string) { return this.call<void>('signIn', name, password) }
  createAccount(name: string, domain: Domain, password: string) { return this.call<void>('createAccount', name, domain, password) }
  createCloudAccount(email: string, password: string) { return this.call<void>('createCloudAccount', email, password) }
  requestApprovalAgain() { return this.call<void>('requestApprovalAgain') }
  useCodeInstead() { return this.call<void>('useCodeInstead') }
  checkApproval() { return this.call<boolean>('checkApproval') }
  resendCode() { return this.call<void>('resendCode') }
  backToSignIn() { void this.call('backToSignIn') }
  verify(code: string) { return this.call<void>('verify', code) }
  finishSignUp() { return this.call<void>('finishSignUp') }
  unlock(password: string) { return this.call<void>('unlock', password) }
  // Both need a code from an email, and this window closes when you go to read it
  async recoverStart(_key: string): Promise<void> { throw new Failure('Use your recovery key at pass.vaultspec.me. Then unlock here with your new password.') }
  async startAgain(): Promise<never> { throw new Failure('Start again at pass.vaultspec.me. It shows what you’d lose before anything happens.') }
  lock() { void this.call('lock') }
  signOut() { return this.call<void>('signOut') }
  switchAccount() { void this.call('switchAccount') }

  // Vault
  sync() { return this.call<void>('sync') }
  selectVault(id: string | null) { void this.call('selectVault', id) }
  createVault(name: string, icon?: string) { return this.call<string>('createVault', name, icon) }
  updateVault(vault: VaultInfo, name: string, icon: string) { return this.call<void>('updateVault', { id: vault.id }, name, icon) }
  deleteVault(vault: VaultInfo) { return this.call<void>('deleteVault', { id: vault.id }) }
  storageUsage() { return this.call<StorageUsage>('storageUsage') }

  // Items
  save(payload: Payload, existing: Item | null, vaultId: string, newFiles: NewFile[] = [], removed: Attachment[] = []) {
    const files = newFiles.map((f) => ({ id: f.id, name: f.name, mime: f.mime, data: b64(f.data) }))
    return this.call<Item>('save', payload, existing ? { id: existing.id } : null, vaultId, files, removed.map((r) => ({ id: r.id })))
  }
  remove(item: Item) { return this.call<void>('remove', { id: item.id }) }
  toggleFavorite(item: Item) { return this.call<Item>('toggleFavorite', { id: item.id }) }
  move(item: Item, toVault: string) { return this.call<Item>('move', { id: item.id }, toVault) }
  async openFile(item: Item, file: Attachment): Promise<Blob> {
    const { mime, data } = await this.call<{ mime: string; data: string }>('openFile', { id: item.id }, { id: file.id })
    return new Blob([unb64(data) as BlobPart], { type: mime || 'application/octet-stream' })
  }

  // Links to one item. The background makes them, so their secrets are sealed there
  loadShared() { return this.call<void>('loadShared') }
  /** The web store's rule: editors, unless the item's organisation keeps items in. */
  canShareItem(item: Item): boolean {
    const v = this.vault(item.vaultId), org = v?.orgId ? this.orgs.find((o) => o.id === v.orgId) : null
    return !!v?.canEdit && (!org || org.policies?.move_out !== 'admins' || isManager(org.role))
  }
  shareItem(item: Item, how: { once: boolean; expiresAt: Date; emails: string[]; codes: boolean }) {
    return this.call<ItemLink>('shareItem', { id: item.id }, { ...how, expiresAt: how.expiresAt.toISOString() })
  }
  changeLink(id: string, how: { once: boolean; expiresAt: Date }) {
    return this.call<void>('changeLink', id, { once: how.once, expiresAt: how.expiresAt.toISOString() })
  }
  revokeLink(id: string) { return this.call<void>('revokeLink', id) }

  /** Tells a work vault's organisation that a secret was shown or copied. Nothing waits for it. */
  report(what: 'item.viewed' | 'item.copied', item: Pick<Item, 'id'>) { void this.call('report', what, { id: item.id }).catch(() => {}) }

  // Generator history
  rememberGenerated(value: string) { return this.call<void>('rememberGenerated', value) }
  forgetGenerated(id?: string) { return this.call<void>('forgetGenerated', id ?? null) }
}

export const passStore = new RemoteStore()
export type PassStore = RemoteStore

/** Re-renders on every store change. */
export function useStore() {
  useSyncExternalStore(passStore.subscribe, passStore.getVersion)
  return passStore
}
