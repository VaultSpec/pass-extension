/**
 * The unlocked popup, laid out like the web app on a narrow screen: search, logins for this site first, then
 * favourites and everything else. Item detail, the editor and the generator are the web app's screens.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Dices, Globe, Lock, Maximize2, PanelRight, Plus, ScanLine, Search, Settings as Gear, Star } from 'lucide-react'
import { displayTitle, matches, subtitle, typeOf } from '../../../pass-fe/web/src/lib/items'
import type { ItemType, Payload } from '../../../pass-fe/web/src/lib/items'
import { Confirm, IconButton, ItemIcon, Logo, useToast } from '../../../pass-fe/web/src/ui/kit'
import { ItemDetail } from '../../../pass-fe/web/src/screens/ItemDetail'
import { ItemEditor } from '../../../pass-fe/web/src/screens/ItemEditor'
import { Generator } from '../../../pass-fe/web/src/screens/Generator'
import { NewItemModal } from '../../../pass-fe/web/src/screens/Vaults'
import { useStore } from '../remoteStore'
import type { Item } from '../remoteStore'
import { bestMatch, displayHost, siteOf } from '../../shared/domain'
import { ext, firefoxSidebar, hasSidePanel } from '../../shared/ext'
import type { Settings } from '../../shared/settings'
import { ask } from '../theme'
import { ScanView } from './Scan'
import { SettingsView, WEB_APP } from './SettingsView'

export interface PopupContext {
  tab: { id: number; windowId: number; url: string; title: string } | null
  pendingSave: { host: string; username: string; action: 'save' | 'update'; itemTitle: string } | null
  allSites: boolean
  settings: Settings
}

const isPanel = new URLSearchParams(location.search).has('panel')

/** The active tab and what the extension may do there. The side panel follows tab switches. */
export function usePopupContext() {
  const [ctx, setCtx] = useState<PopupContext | null>(null)
  const refresh = useCallback(() => { ask<PopupContext>({ type: 'popup.context' }).then(setCtx).catch(() => {}) }, [])
  useEffect(() => {
    refresh()
    if (!isPanel) return
    const onActivated = () => refresh()
    const onUpdated = (_: number, info: { url?: string; status?: string }) => { if (info.url || info.status === 'complete') refresh() }
    ext.tabs.onActivated.addListener(onActivated)
    ext.tabs.onUpdated.addListener(onUpdated)
    return () => { ext.tabs.onActivated.removeListener(onActivated); ext.tabs.onUpdated.removeListener(onUpdated) }
  }, [refresh])
  return [ctx, refresh] as const
}

type View =
  | { name: 'list' }
  | { name: 'item'; id: string }
  | { name: 'edit'; id: string | null; type: ItemType; prefill?: Partial<Payload> }
  | { name: 'generator' }
  | { name: 'scan' }
  | { name: 'settings' }

export function Home() {
  const store = useStore()
  const toast = useToast()
  const [ctx, refresh] = usePopupContext()
  const [view, setView] = useState<View>({ name: 'list' })
  const [query, setQuery] = useState('')
  const [picking, setPicking] = useState(false)
  const [unsure, setUnsure] = useState<{ item: Item; message: string } | null>(null)
  const pageUrl = ctx?.tab?.url && siteOf(ctx.tab.url) ? ctx.tab.url : ''
  const back = () => setView({ name: 'list' })

  const fill = async (item: Item, force = false) => {
    if (!ctx?.tab) return
    try {
      await ask({ type: 'popup.fill', tabId: ctx.tab.id, itemId: item.id, force })
      if (!isPanel) window.close()
      else toast('Filled')
    } catch (e) {
      const err = e as Error & { code?: string }
      if (err.code === 'not_matching') setUnsure({ item, message: err.message })
      else toast(err.message)
    }
  }

  const confirmFill = unsure ? (
    <Confirm title="Fill on this site?" action="Fill Anyway" onClose={() => setUnsure(null)} onConfirm={() => fill(unsure.item, true)}
      message={<>{unsure.message} Only fill it if you trust this page.</>} />
  ) : null

  switch (view.name) {
    case 'item': {
      const item = store.items.find((i) => i.id === view.id)
      if (!item) { back(); return null }
      const canFill = !!pageUrl && typeOf(item.payload) === 'login'
      return (
        <div className="pop">
          <div className="pop-body">
            <ItemDetail item={item} onBack={back} onEdit={() => setView({ name: 'edit', id: item.id, type: (typeOf(item.payload) ?? 'login') })}
              onMoved={(m) => setView({ name: 'item', id: m.id })} />
          </div>
          {canFill ? (
            <div className="pop-foot" style={{ padding: 10 }}>
              <button className="btn btn-primary btn-block" style={{ height: 40 }} onClick={() => void fill(item)}>Fill on {displayHost(pageUrl)}</button>
            </div>
          ) : null}
          {confirmFill}
        </div>
      )
    }
    case 'edit': {
      const item = view.id ? store.items.find((i) => i.id === view.id) ?? null : null
      return (
        <div className="pop"><div className="pop-body">
          <ItemEditor item={item} type={view.type} prefill={view.prefill}
            onCancel={() => setView(view.id ? { name: 'item', id: view.id } : { name: 'list' })}
            onSaved={(i) => setView({ name: 'item', id: i.id })} onDeleted={back} />
        </div></div>
      )
    }
    case 'generator':
      return (
        <div className="pop"><div className="pop-body">
          <Generator onMenu={back} onSave={(p) => setView({ name: 'edit', id: null, type: 'login', prefill: { ...p, urls: pageUrl ? [siteOf(pageUrl)!.origin] : [] } })} />
        </div><BackBar onBack={back} /></div>
      )
    case 'scan':
      return <div className="pop"><ScanView ctx={ctx} onBack={back} onDone={(id) => setView({ name: 'item', id })} /></div>
    case 'settings':
      return <div className="pop"><SettingsView ctx={ctx} onChanged={refresh} onBack={back} /></div>
  }

  return (
    <div className="pop">
      <div className="pop-head">
        <Logo size={26} />
        <div className="search">
          <Search size={15} />
          <input className="input" type="search" placeholder="Search VaultSpec Pass" value={query} onChange={(e) => setQuery(e.target.value)} autoFocus aria-label="Search" />
        </div>
        <IconButton label="New item" onClick={() => setPicking(true)}><Plus size={18} /></IconButton>
        <IconButton label="Open full page" onClick={() => { void ext.tabs.create({ url: WEB_APP }); if (!isPanel) window.close() }}><Maximize2 size={16} /></IconButton>
      </div>
      <div className="pop-scroll">
        {ctx?.pendingSave ? <SaveBanner ctx={ctx} onDone={refresh} /> : null}
        {ctx && !ctx.allSites && ctx.settings.inlineMenu ? <AccessBanner onDone={refresh} /> : null}
        <ItemList query={query} pageUrl={pageUrl} onOpen={(i) => setView({ name: 'item', id: i.id })} onFill={(i) => void fill(i)} />
      </div>
      <nav className="pop-foot">
        <button className="tab" onClick={() => setView({ name: 'generator' })}><Dices size={18} />Generator</button>
        <button className="tab" onClick={() => setView({ name: 'scan' })}><ScanLine size={18} />Scan QR code</button>
        {!isPanel && (hasSidePanel() || firefoxSidebar()) ? <button className="tab" onClick={() => void openSidePanel(ctx)}><PanelRight size={18} />Side panel</button> : null}
        <button className="tab" onClick={() => setView({ name: 'settings' })}><Gear size={18} />Settings</button>
        <button className="tab" onClick={() => store.lock()}><Lock size={18} />Lock</button>
      </nav>
      {picking ? <NewItemModal onClose={() => setPicking(false)} onPick={(type) => {
        setPicking(false)
        setView({ name: 'edit', id: null, type, prefill: type === 'login' && pageUrl ? { title: displayHost(pageUrl), urls: [siteOf(pageUrl)!.origin] } : undefined })
      }} /> : null}
      {confirmFill}
    </div>
  )
}

async function openSidePanel(ctx: PopupContext | null) {
  const side = (ext as unknown as { sidePanel?: { open(o: { windowId: number }): Promise<void> } }).sidePanel
  try {
    if (side && ctx?.tab) await side.open({ windowId: ctx.tab.windowId })
    else await firefoxSidebar()?.open()
    window.close()
  } catch { /* not available */ }
}

function BackBar({ onBack }: { onBack: () => void }) {
  return <nav className="pop-foot"><button className="tab" onClick={onBack}><ArrowLeft size={18} />Back to items</button></nav>
}

function Row({ item, onOpen, onFill }: { item: Item; onOpen: () => void; onFill?: () => void }) {
  return (
    <div className="list-row" role="listitem">
      <button className="row grow" style={{ gap: 10, textAlign: 'left', minWidth: 0 }} onClick={onOpen}>
        <ItemIcon payload={item.payload} size={30} />
        <span className="grow">
          <span className="title truncate" style={{ display: 'block' }}>{displayTitle(item.payload)}</span>
          <span className="sub truncate" style={{ display: 'block' }}>{subtitle(item.payload) || ' '}</span>
        </span>
        {item.payload.favorite ? <Star size={13} className="fav" fill="currentColor" /> : null}
      </button>
      {onFill ? <button className="fill-btn" onClick={onFill}>Fill</button> : null}
    </div>
  )
}

function ItemList({ query, pageUrl, onOpen, onFill }: { query: string; pageUrl: string; onOpen: (i: Item) => void; onFill: (i: Item) => void }) {
  const store = useStore()
  const sorted = useMemo(() => [...store.items].sort((a, b) => displayTitle(a.payload).localeCompare(displayTitle(b.payload))), [store.items])
  const found = useMemo(() => sorted.filter((i) => matches(i.payload, query)), [sorted, query])
  const suggested = useMemo(() => pageUrl
    ? found.filter((i) => typeOf(i.payload) === 'login' && bestMatch(i.payload.urls, pageUrl))
      .sort((a, b) => Number(bestMatch(b.payload.urls, pageUrl) === 'exact') - Number(bestMatch(a.payload.urls, pageUrl) === 'exact'))
    : [], [found, pageUrl])
  const favorites = query ? [] : found.filter((i) => i.payload.favorite && !suggested.includes(i))
  const rest = found.filter((i) => !suggested.includes(i) && !favorites.includes(i))

  if (!store.items.length) {
    return (
      <div className="empty" style={{ paddingTop: 48 }}>
        <Globe size={28} />
        <h3>{store.syncing ? 'Loading your vault…' : 'Your vault is empty'}</h3>
        <p className="small">{store.syncError ?? 'Logins you save show up here, with the ones for the site you’re on first.'}</p>
      </div>
    )
  }
  return (
    <div role="list" style={{ padding: '4px 6px 16px' }}>
      {pageUrl && !query ? (
        <>
          <div className="list-section">For {displayHost(pageUrl)}</div>
          {suggested.length ? suggested.map((i) => <Row key={i.id} item={i} onOpen={() => onOpen(i)} onFill={() => onFill(i)} />)
            : <p className="faint small" style={{ padding: '4px 8px 6px' }}>No logins saved for this site.</p>}
        </>
      ) : suggested.length ? (
        <>
          <div className="list-section">For {displayHost(pageUrl)}</div>
          {suggested.map((i) => <Row key={i.id} item={i} onOpen={() => onOpen(i)} onFill={() => onFill(i)} />)}
        </>
      ) : null}
      {favorites.length ? <><div className="list-section">Favorites</div>{favorites.map((i) => <Row key={i.id} item={i} onOpen={() => onOpen(i)} />)}</> : null}
      {rest.length ? <><div className="list-section">{query ? 'Results' : 'All items'}</div>{rest.map((i) => <Row key={i.id} item={i} onOpen={() => onOpen(i)} />)}</> : null}
      {query && !found.length ? <p className="faint small" style={{ padding: '16px 8px' }}>Nothing matches “{query}”.</p> : null}
    </div>
  )
}

function SaveBanner({ ctx, onDone }: { ctx: PopupContext; onDone: () => void }) {
  const toast = useToast()
  const p = ctx.pendingSave!
  const act = async (action: 'save' | 'update' | 'dismiss') => {
    try {
      const saved = await ask<{ title: string } | null>({ type: 'popup.savePending', tabId: ctx.tab!.id, action })
      if (saved) toast(action === 'update' ? `Updated ${saved.title}` : `Saved ${saved.title}`)
    } catch (e) { toast((e as Error).message) }
    onDone()
  }
  return (
    <div className="banner accent">
      <div>
        <div className="t">{p.action === 'update' ? `Update the password for ${p.itemTitle}?` : `Save this login for ${p.host}?`}</div>
        {p.username ? <div className="d">{p.username}</div> : null}
      </div>
      <div className="row">
        <button className="btn btn-primary btn-sm" onClick={() => void act(p.action)}>{p.action === 'update' ? 'Update' : 'Save'}</button>
        <button className="btn btn-ghost btn-sm" onClick={() => void act('dismiss')}>Not now</button>
      </div>
    </div>
  )
}

/** Inline menus need access to every site; the toolbar works without it. */
function AccessBanner({ onDone }: { onDone: () => void }) {
  const grant = () => {
    // Must be the first thing in the click: browsers only show the prompt during a user gesture
    void ext.permissions.request({ origins: ['<all_urls>'] }).then(async (granted) => {
      if (granted) await ask({ type: 'permissions.changed' }).catch(() => {})
      onDone()
    })
  }
  return (
    <div className="banner">
      <div>
        <div className="t">Fill from sign-in fields</div>
        <div className="d">Allow VaultSpec Pass on all sites to show your logins in sign-in fields and offer to save new ones. Your vault never leaves the extension.</div>
      </div>
      <div className="row"><button className="btn btn-secondary btn-sm" onClick={grant}>Allow on all sites</button></div>
    </div>
  )
}
