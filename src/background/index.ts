/**
 * Background (service worker in Chrome and Safari, event page in Firefox). Routes messages and holds the vault.
 * Every message is checked against who sent it: the popup may use the vault; menu and prompt pages only their own
 * session; content scripts only report fields and forms.
 */
import { ext } from '../shared/ext'
import { getSettings, setSettings } from '../shared/settings'
import type { SettingsPatch } from '../shared/settings'
import * as A from './autofill'
import * as D from './desktop'
import * as P from './passkeys'
import { call, onVaultChange, snapshot, vault } from './vault'

type Sender = chrome.runtime.MessageSender
type Msg = { type: string; [k: string]: unknown }

/**
 * Which of the extension's own pages sent a message. Matched by scheme and path, not the full URL: in Chrome, pages
 * framed with use_dynamic_url report a different host than runtime.getURL. Web pages can't message the background
 * (there's no externally_connectable), so an extension-scheme URL with our id means one of our pages.
 */
const extScheme = new URL(ext.runtime.getURL('')).protocol
const pagePath = (sender: Sender) => {
  if (sender.id !== ext.runtime.id || !sender.url) return null
  try { const u = new URL(sender.url); return u.protocol === extScheme ? u.pathname : null } catch { return null }
}
const fromPage = (sender: Sender, page: string) => pagePath(sender) === `/${page}`
const fromContent = (sender: Sender) =>
  sender.id === ext.runtime.id && !!sender.tab && !!sender.url && !sender.url.startsWith(extScheme)

/** The tab the user is looking at: the active tab of the last focused browser window (not a popup window). */
async function activeTab() {
  try {
    const win = await ext.windows.getLastFocused({ windowTypes: ['normal'] })
    const [tab] = await ext.tabs.query({ active: true, windowId: win.id })
    if (tab) return tab
  } catch { /* no windows API (some Safari versions) */ }
  const [tab] = await ext.tabs.query({ active: true, lastFocusedWindow: true })
  return tab
}

const ALL_SITES = { origins: ['<all_urls>'] }
const hasAllSites = async () => { try { return await ext.permissions.contains(ALL_SITES) } catch { return false } }

/** Inline menus and save prompts run on every site only with access to all sites (asked for in Settings). */
let syncing: Promise<void> = Promise.resolve()
function syncContentScripts() {
  // One at a time: install and startup events can arrive together
  syncing = syncing.then(registerContentScripts, registerContentScripts)
  return syncing
}

async function registerContentScripts() {
  const scripting = ext.scripting as typeof chrome.scripting | undefined
  if (!scripting?.registerContentScripts) return
  const settings = await getSettings()
  const allSites = await hasAllSites()
  await registerPasskeys(scripting, settings.passkeys && allSites)
  const want = settings.inlineMenu && allSites
  let have = false
  try { have = (await scripting.getRegisteredContentScripts({ ids: ['autofill'] })).length > 0 } catch { /* none */ }
  if (want && !have) {
    const ok = await scripting.registerContentScripts([{
      id: 'autofill', js: ['content.js'], matches: ['<all_urls>'], allFrames: true, runAt: 'document_idle', persistAcrossSessions: true,
    }]).then(() => true, (e) => { console.warn('VaultSpec Pass: content script not registered', e); return false })
    // Registered scripts only reach pages loaded from now on: add it to the tabs already open (it runs once per page)
    if (ok) {
      const tabs = await ext.tabs.query({}).catch(() => [] as chrome.tabs.Tab[])
      await Promise.all(tabs.map((t) => t.id == null ? null
        : scripting.executeScript({ target: { tabId: t.id, allFrames: true }, files: ['content.js'] }).catch(() => { /* a page it can't run in */ })))
    }
  } else if (!want && have) {
    await scripting.unregisterContentScripts({ ids: ['autofill'] }).catch(() => {})
  }
}

/**
 * Passkeys: a script in the page's own world, before the page's scripts, answers navigator.credentials for Pass
 * (content/webauthn.ts). It holds nothing; the content script relays its requests here.
 */
async function registerPasskeys(scripting: typeof chrome.scripting, want: boolean) {
  let have = false
  try { have = (await scripting.getRegisteredContentScripts({ ids: ['passkeys'] })).length > 0 } catch { /* none */ }
  if (want && !have) {
    await scripting.registerContentScripts([{
      id: 'passkeys', js: ['webauthn.js'], matches: ['https://*/*', 'http://localhost/*'], allFrames: true, runAt: 'document_start',
      world: 'MAIN', persistAcrossSessions: true,
    } as chrome.scripting.RegisteredContentScript]).catch((e) => console.warn('VaultSpec Pass: passkeys not available in this browser', e))
  } else if (!want && have) {
    await scripting.unregisterContentScripts({ ids: ['passkeys'] }).catch(() => {})
  }
}

/** Unlock from the menu or a prompt in the page: through the desktop app when connected, else the toolbar popup. */
async function unlockFromPage() {
  const st = await D.status()
  if (st.available && st.paired && st.app?.signedIn) return D.unlock()
  return A.openPopup()
}

async function handle(msg: Msg, sender: Sender): Promise<unknown> {
  // ─── Content scripts ───
  if (fromContent(sender)) {
    switch (msg.type) {
      case 'cs.menu': return A.openMenu(sender, msg.role as never, msg.kind as never, { roles: msg.roles, passkey: msg.passkey as never })
      case 'cs.field': return A.fieldEvent(msg as never, sender)
      case 'cs.detailField': return A.detailFieldEvent(msg as never, sender)
      case 'cs.passkey': return P.request(msg as never, sender)
      case 'cs.passkeyCancel': return P.cancel(msg.id, sender)
      case 'cs.codeField': return A.codeField(sender)
      case 'cs.submitted': return A.submitted(msg as never, sender)
      case 'cs.ready': return A.pageReady(sender)
      case 'cs.region': return A.regionChosen(msg as never, sender)
      case 'cs.settings': { const s = await getSettings(); return { inlineMenu: s.inlineMenu, offerToSave: s.offerToSave, autofill: s.autofill } }
    }
    throw new A.UserError('Not allowed.')
  }

  // ─── Inline menu (menu.html, framed into the page) ───
  if (fromPage(sender, 'menu.html')) {
    switch (msg.type) {
      case 'menu.state': return A.menuState(msg.token, sender)
      case 'menu.fill': return A.menuFill(msg as never, sender)
      case 'menu.scan': return A.scanFromMenu(msg.token, sender)
      case 'menu.resize': return A.menuResize(msg.token, Number(msg.height), sender)
      case 'menu.close': return A.closeMenuFor(msg.token, sender)
      case 'menu.unlock': return unlockFromPage()
    }
    throw new A.UserError('Not allowed.')
  }

  // ─── Save and scan prompts (prompt.html, framed into the page) ───
  if (fromPage(sender, 'prompt.html')) {
    switch (msg.type) {
      case 'prompt.state': return P.isPasskeyPrompt(msg.token) ? P.promptState(msg.token, sender) : A.promptState(msg.token, sender)
      case 'prompt.passkey': return P.promptAction(msg as never, sender)
      case 'prompt.save': return A.promptSave(msg as never, sender)
      case 'prompt.addTotp': return A.promptAddTotp(msg as never, sender)
      case 'prompt.setKey': return A.setScanResult(msg.token, String(msg.uri ?? ''), sender)
      case 'prompt.close': return P.isPasskeyPrompt(msg.token) ? P.closePrompt(msg.token, sender) : A.closePrompt(msg.token, sender)
      case 'prompt.resize': return P.isPasskeyPrompt(msg.token) ? P.promptResize(msg.token, Number(msg.height), sender) : A.promptResize(msg.token, Number(msg.height), sender)
      case 'prompt.reselect': return A.reselect(msg.token, sender)
      case 'prompt.unlock': return unlockFromPage()
    }
    throw new A.UserError('Not allowed.')
  }

  // ─── Toolbar popup and side panel (popup.html) ───
  if (fromPage(sender, 'popup.html')) {
    switch (msg.type) {
      case 'store.call': {
        const value = await call(String(msg.method), (msg.args as unknown[]) ?? [])
        return { value: value ?? null, snapshot: snapshot(await vault()) }
      }
      case 'popup.context': {
        const tab = await activeTab()
        const settings = await getSettings()
        return {
          tab: tab ? { id: tab.id, windowId: tab.windowId, url: tab.url ?? '', title: tab.title ?? '' } : null,
          pendingSave: tab?.id != null ? await A.pendingSaveFor(tab.id) : null,
          allSites: await hasAllSites(), settings,
        }
      }
      case 'popup.fill': return A.popupFill(msg as never)
      case 'popup.savePending': return A.savePending(Number(msg.tabId), msg.action as never, msg.vaultId as string | undefined)
      case 'popup.scanRegion': return A.selectRegion(Number(msg.tabId))
      case 'popup.scanTab': return A.scanTab(Number(msg.tabId), Number(msg.windowId))
      case 'totp.add': return A.addTotp(msg as never)
      case 'settings.set': {
        const next = await setSettings(msg.patch as SettingsPatch)
        await syncContentScripts()
        return next
      }
      case 'permissions.changed': return syncContentScripts()
      case 'desktop.status': return D.status()
      case 'desktop.pair': return D.pair()
      case 'desktop.unpair': return D.unpair()
      case 'desktop.unlock': return D.unlock()
    }
    throw new A.UserError('Not allowed.')
  }
  throw new A.UserError('Not allowed.')
}

ext.runtime.onMessage.addListener((msg: Msg, sender, reply) => {
  if (!msg || typeof msg.type !== 'string') return false
  handle(msg, sender).then(
    (value) => reply({ ok: true, value: value ?? null }),
    (e: unknown) => reply({ ok: false, error: e instanceof Error ? e.message : String(e), code: (e as { code?: string })?.code }),
  )
  return true
})

// The popup and side panel keep a port open: they get the store's state on every change (and keep the worker awake)
ext.runtime.onConnect.addListener((port) => {
  const s = port.sender
  if (!s || !pagePath(s)) { port.disconnect(); return }
  const full = port.name === 'store' && fromPage(s, 'popup.html')
  let off: (() => void) | null = null
  void vault().then((store) => {
    const post = () => { try { port.postMessage(full ? { type: 'snapshot', snapshot: snapshot(store) } : { type: 'changed' }) } catch { /* closed */ } }
    post()
    off = onVaultChange(post) as () => void
  })
  port.onDisconnect.addListener(() => off?.())
})

ext.runtime.onInstalled.addListener(() => { void syncContentScripts() })
ext.runtime.onStartup?.addListener(() => { void syncContentScripts() })
ext.permissions.onAdded?.addListener(() => { void syncContentScripts() })
ext.permissions.onRemoved?.addListener(() => { void syncContentScripts() })

// Start reading saved state now, so the first popup opens quickly
void vault()
void syncContentScripts()
ext.tabs.onRemoved.addListener((tabId) => { A.forgetTab(tabId); P.forgetTab(tabId) })
