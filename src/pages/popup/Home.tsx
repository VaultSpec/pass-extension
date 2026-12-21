/**
 * The unlocked popup, laid out like a desktop password manager: the account and vault menu, search and New item along
 * the top; a filter and the list on the left, logins for the site you're on first; the chosen item, with Autofill, on
 * the right. A narrow side panel shows one column at a time. Item detail, the editor and the generator are the web
 * app's screens.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check, ChevronsUpDown, Dices, Globe, HeartPulse, Lock, Maximize2, PanelRight, Plus, ScanLine, Search, Settings as Gear, Share2, Star } from 'lucide-react'
import { displayTitle, matches, subtitle, TYPES, typeOf } from '../../../pass-fe/web/src/lib/items'
import type { ItemType, Payload } from '../../../pass-fe/web/src/lib/items'
import { Confirm, IconButton, Logo, useOutside, useToast } from '../../../pass-fe/web/src/ui/kit'
import { ItemIcon, VaultBadge } from '../../../pass-fe/web/src/ui/itemIcons'
import { ItemDetail } from '../../../pass-fe/web/src/screens/ItemDetail'
import { ItemEditor } from '../../../pass-fe/web/src/screens/ItemEditor'
import { Generator } from '../../../pass-fe/web/src/screens/Generator'
import { PasswordHealth } from '../../../pass-fe/web/src/screens/Health'
import { Shared } from '../../../pass-fe/web/src/screens/Shared'
import { NewItemModal } from '../../../pass-fe/web/src/screens/Vaults'
import { useStore } from '../remoteStore'
import type { Item } from '../remoteStore'
import { bestMatch, displayHost, siteOf } from '../../shared/domain'
import { ext, firefoxSidebar, hasSidePanel } from '../../shared/ext'
import type { Settings } from '../../shared/settings'
import { ask } from '../theme'
import { ScanView } from './Scan'
import { SettingsView, WEB_APP } from './SettingsView'
import { vaultGroups } from '../../../pass-fe/web/src/lib/orgs'
import { isReadOnly, longDate } from '../../../pass-fe/web/src/lib/billing'
import { withheldText } from '../../../pass-fe/web/src/lib/recovery'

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

type Filter = 'suggested' | 'all' | 'favorites' | ItemType

type View =
  | { name: 'items' }
  | { name: 'edit'; id: string | null; type: ItemType; prefill?: Partial<Payload> }
  | { name: Screen }

/** What the account menu opens over the list. */
type Screen = 'generator' | 'scan' | 'settings' | 'shared' | 'health'

/** The side panel can be narrower than the two columns need; then the list and the item take turns. */
const NARROW = '(max-width: 619px)'
function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia(NARROW).matches)
  useEffect(() => {
    const m = matchMedia(NARROW)
    const on = () => setNarrow(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return narrow
}

interface Section { label: string; items: Item[]; fill?: boolean; note?: string }

/** What the list shows for a filter and a search: sections, and the same rows in order for the arrow keys. */
function useSections(filter: Filter, query: string, pageUrl: string) {
  const store = useStore()
  const pool = useMemo(() => [...store.visibleItems].sort((a, b) => displayTitle(a.payload).localeCompare(displayTitle(b.payload))), [store.visibleItems])
  const suggested = useMemo(() => pageUrl
    ? pool.filter((i) => typeOf(i.payload) === 'login' && bestMatch(i.payload.urls, pageUrl))
      .sort((a, b) => Number(bestMatch(b.payload.urls, pageUrl) === 'exact') - Number(bestMatch(a.payload.urls, pageUrl) === 'exact'))
    : [], [pool, pageUrl])
  const types = useMemo(() => (Object.keys(TYPES) as ItemType[]).filter((t) => pool.some((i) => typeOf(i.payload) === t)), [pool])

  const sections: Section[] = []
  if (query) {
    // A search looks through everything in the filter, and through every item from Suggestions
    const scope = filter === 'favorites' ? pool.filter((i) => i.payload.favorite)
      : filter === 'all' || filter === 'suggested' ? pool : pool.filter((i) => typeOf(i.payload) === filter)
    const found = scope.filter((i) => matches(i.payload, query))
    const top = found.filter((i) => suggested.includes(i))
    if (top.length) sections.push({ label: `For ${displayHost(pageUrl)}`, items: top, fill: true })
    sections.push({ label: 'Results', items: found.filter((i) => !top.includes(i)) })
  } else if (filter === 'suggested') {
    sections.push({ label: `For ${displayHost(pageUrl)}`, items: suggested, fill: true, note: 'No logins saved for this site.' })
    const favorites = pool.filter((i) => i.payload.favorite && !suggested.includes(i))
    if (favorites.length) sections.push({ label: 'Favorites', items: favorites })
  } else if (filter === 'favorites') {
    sections.push({ label: 'Favorites', items: pool.filter((i) => i.payload.favorite), note: 'Star an item to keep it here.' })
  } else if (filter === 'all') {
    sections.push({ label: 'All items', items: pool })
  } else {
    sections.push({ label: TYPES[filter].label, items: pool.filter((i) => typeOf(i.payload) === filter) })
  }
  const rows = sections.flatMap((s) => s.items)
  return { sections, rows, types, pool }
}

export function Home() {
  const store = useStore()
  const toast = useToast()
  const [ctx, refresh] = usePopupContext()
  const narrow = useNarrow()
  const [view, setView] = useState<View>({ name: 'items' })
  const [selected, setSelected] = useState<string | null>(null)
  // On a narrow panel: whether the chosen item covers the list
  const [opened, setOpened] = useState(false)
  const [query, setQuery] = useState('')
  const [chosenFilter, setFilter] = useState<Filter | null>(null)
  const [picking, setPicking] = useState(false)
  const [unsure, setUnsure] = useState<{ item: Item; message: string } | null>(null)
  const pageUrl = ctx?.tab?.url && siteOf(ctx.tab.url) ? ctx.tab.url : ''
  // Suggestions first when there's a site to suggest for
  const filter: Filter = chosenFilter === 'suggested' && !pageUrl ? 'all' : chosenFilter ?? (pageUrl ? 'suggested' : 'all')
  const { sections, rows, types, pool } = useSections(filter, query, pageUrl)
  const item = selected ? store.items.find((i) => i.id === selected) ?? null : null
  const toList = () => { setView({ name: 'items' }); setOpened(false) }
  /** An item from another screen: found whatever the list was showing. */
  const show = (i: Item) => { setFilter('all'); setQuery(''); setSelected(i.id); setOpened(true); setView({ name: 'items' }) }

  // Like a desktop app, something is always selected while there is something to select
  useEffect(() => {
    if (narrow || view.name !== 'items') return
    if (!selected || !rows.some((r) => r.id === selected)) setSelected(rows[0]?.id ?? null)
  }, [narrow, view.name, rows, selected])

  const fill = async (target: Item, force = false) => {
    if (!ctx?.tab) return
    try {
      await ask({ type: 'popup.fill', tabId: ctx.tab.id, itemId: target.id, force })
      if (!isPanel) window.close()
      else toast('Filled')
    } catch (e) {
      const err = e as Error & { code?: string }
      if (err.code === 'not_matching') setUnsure({ item: target, message: err.message })
      else toast(err.message)
    }
  }
  const canFill = (i: Item | null): i is Item => !!i && !!pageUrl && typeOf(i.payload) === 'login'

  const onSearchKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Enter') return
    if (!rows.length) return
    e.preventDefault()
    const at = rows.findIndex((r) => r.id === selected)
    if (e.key === 'Enter') {
      const target = rows[Math.max(at, 0)]
      if (narrow) { setSelected(target.id); setOpened(true) } else if (canFill(target)) void fill(target)
      return
    }
    const next = e.key === 'ArrowDown' ? Math.min(at + 1, rows.length - 1) : Math.max(at - 1, 0)
    setSelected(rows[next].id)
    document.getElementById(`row-${rows[next].id}`)?.scrollIntoView({ block: 'nearest' })
  }

  const newItem = (type: ItemType) => setView({
    name: 'edit', id: null, type,
    prefill: type === 'login' && pageUrl ? { title: displayHost(pageUrl), urls: [siteOf(pageUrl)!.origin] } : undefined,
  })

  const confirmFill = unsure ? (
    <Confirm title="Fill on this site?" action="Fill Anyway" onClose={() => setUnsure(null)} onConfirm={() => fill(unsure.item, true)}
      message={<>{unsure.message} Only fill it if you trust this page.</>} />
  ) : null

  switch (view.name) {
    case 'generator':
      return (
        <div className="pop"><div className="pop-body">
          <Generator onMenu={toList} onSave={(p) => setView({ name: 'edit', id: null, type: 'login', prefill: { ...p, urls: pageUrl ? [siteOf(pageUrl)!.origin] : [] } })} />
        </div><BackBar onBack={toList} /></div>
      )
    case 'shared':
      return <div className="pop"><div className="pop-body"><Shared onMenu={toList} onOpen={show} /></div><BackBar onBack={toList} /></div>
    case 'health':
      return (
        <div className="pop"><div className="pop-body">
          <PasswordHealth onMenu={toList} onOpen={show} onChange={(i) => { show(i); setView({ name: 'edit', id: i.id, type: typeOf(i.payload) ?? 'login' }) }} />
        </div><BackBar onBack={toList} /></div>
      )
    case 'scan':
      return <div className="pop"><ScanView ctx={ctx} onBack={toList} onDone={(id) => { setSelected(id); setOpened(true); setView({ name: 'items' }) }} /></div>
    case 'settings':
      return <div className="pop"><SettingsView ctx={ctx} onChanged={refresh} onBack={toList} /></div>
  }

  const editing = view.name === 'edit' ? view : null
  const editor = editing ? (
    <ItemEditor key={editing.id ?? 'new'} item={editing.id ? store.items.find((i) => i.id === editing.id) ?? null : null} type={editing.type} prefill={editing.prefill}
      onCancel={() => setView({ name: 'items' })}
      onSaved={(i) => { setSelected(i.id); setOpened(true); setView({ name: 'items' }) }}
      onDeleted={() => { setSelected(null); toList() }} />
  ) : null
  const detail = item ? (
    <ItemDetail key={item.id} item={item} onBack={() => setOpened(false)}
      onEdit={() => setView({ name: 'edit', id: item.id, type: typeOf(item.payload) ?? 'login' })}
      onMoved={(m) => setSelected(m.id)} />
  ) : null

  // A narrow side panel: one column at a time
  if (narrow && (editor || (opened && detail))) {
    return (
      <div className="pop">
        <div className="pop-body">{editor ?? detail}</div>
        {!editor && canFill(item) ? (
          <div className="pop-foot" style={{ padding: 10 }}>
            <button className="btn btn-primary btn-block" style={{ height: 40 }} onClick={() => void fill(item)}>Autofill on {displayHost(pageUrl)}</button>
          </div>
        ) : null}
        {confirmFill}
      </div>
    )
  }

  const filters: { value: Filter; label: string; count: number }[] = [
    ...(pageUrl ? [{ value: 'suggested' as Filter, label: 'Suggestions', count: -1 }] : []),
    { value: 'all', label: 'All items', count: pool.length },
    { value: 'favorites', label: 'Favorites', count: pool.filter((i) => i.payload.favorite).length },
    ...types.map((t) => ({ value: t as Filter, label: TYPES[t].label, count: pool.filter((i) => typeOf(i.payload) === t).length })),
  ]

  return (
    <div className={`pop${narrow ? '' : ' pop-split'}`}>
      <header className="pop-head">
        <AccountMenu ctx={ctx} compact={narrow} onView={(name) => setView({ name })} />
        <div className="search">
          <Search size={16} />
          <input className="input" type="search" placeholder="Search VaultSpec Pass" value={query} onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKey} autoFocus aria-label="Search" aria-controls="items" />
        </div>
        {narrow ? null : <IconButton label="Password generator" onClick={() => setView({ name: 'generator' })}><Dices size={18} /></IconButton>}
        <button className="add-btn" aria-label="New item" title="New item" onClick={() => setPicking(true)}><Plus size={20} strokeWidth={2.25} /></button>
      </header>
      {ctx?.pendingSave ? <SaveBanner ctx={ctx} onDone={refresh} /> : null}
      {ctx && !ctx.allSites && ctx.settings.inlineMenu ? <AccessBanner onDone={refresh} /> : null}
      <div className="split">
        <aside className="split-list">
          <FilterPicker filter={filter} options={filters} onChange={(f) => { setFilter(f); setSelected(null) }} />
          <div className="pop-scroll" id="items">
            <ItemList sections={sections} selectable={!narrow} selected={narrow ? null : selected} query={query}
              onOpen={(i) => { setSelected(i.id); setOpened(true); if (editing) setView({ name: 'items' }) }}
              onFill={(i) => void fill(i)} />
          </div>
        </aside>
        {narrow ? null : (
          <section className="split-detail" aria-label="Item">
            {editor ? <div className="pop-body">{editor}</div> : detail ? (
              <>
                {canFill(item) ? <button className="btn btn-primary btn-sm autofill" onClick={() => void fill(item)}>Autofill</button> : null}
                <div className="pop-body">{detail}</div>
              </>
            ) : (
              <div className="empty split-empty">
                <Logo size={40} />
                <h3>{pool.length ? 'Nothing here' : 'Your vault is empty'}</h3>
                <p className="small">{pool.length ? 'Pick another filter, or search everything.' : 'Add a login with the + button, or save one when you sign in to a site.'}</p>
              </div>
            )}
          </section>
        )}
      </div>
      {picking ? <NewItemModal onClose={() => setPicking(false)} onPick={(type) => { setPicking(false); newItem(type) }} /> : null}
      {confirmFill}
    </div>
  )
}

/** The account, its vaults, and everything else the popup can do — the top-left menu. */
function AccountMenu({ ctx, compact, onView }: { ctx: PopupContext | null; compact: boolean; onView: (name: Screen) => void }) {
  const store = useStore()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const close = useCallback(() => setOpen(false), [])
  useOutside(ref, close, open)
  const current = store.selectedVault ? store.vault(store.selectedVault) : undefined
  const groups = vaultGroups(store)
  const pick = (run: () => void) => () => { setOpen(false); run() }
  return (
    <div className="account" ref={ref}>
      <button className="account-btn" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="account-logo"><Logo size={compact ? 26 : 30} /></span>
        {compact ? null : (
          <span className="grow account-name">
            <span className="truncate">{current ? current.name : 'All vaults'}</span>
            <span className="truncate faint">{store.email}</span>
          </span>
        )}
        <ChevronsUpDown size={15} className="faint" />
      </button>
      {open ? (
        <div className="menu account-menu" role="menu">
          <div className="menu-label">{groups.length > 1 ? 'Personal' : 'Vaults'}</div>
          <button role="menuitemradio" aria-checked={!current} onClick={pick(() => store.selectVault(null))}>
            <VaultBadge all size={26} /><span className="grow">All vaults</span>{!current ? <Check size={16} /> : null}
          </button>
          {groups.map(({ org, vaults }) => (
            <Fragment key={org?.id ?? 'personal'}>
              {org ? <div className="menu-label">{org.name} · its owners can open these</div> : null}
              {vaults.map((v) => (
                <button key={v.id} role="menuitemradio" aria-checked={current?.id === v.id} onClick={pick(() => store.selectVault(v.id))}>
                  <VaultBadge icon={v.icon} size={26} /><span className="grow truncate">{v.name}</span>{current?.id === v.id ? <Check size={16} /> : null}
                </button>
              ))}
            </Fragment>
          ))}
          {store.orgs.filter((o) => o.status === 'active' && o.withheld?.length).map((o) => (
            <p key={o.id} className="menu-note">To open {o.name}’s vaults, {withheldText(o.withheld!)}.</p>
          ))}
          {store.orgs.filter(isReadOnly).map((o) => (
            <p key={o.id} className="menu-note">{o.name}’s vaults are read-only until its plan is paid for. You can still open, copy and fill everything.</p>
          ))}
          {store.orgs.filter((o) => o.status === 'active' && o.delete_at).map((o) => (
            <p key={o.id} className="menu-note" role="status">{o.name} will be deleted on {longDate(o.delete_at!)}, with all its work vaults. Copy anything you need before then.</p>
          ))}
          <hr />
          <button role="menuitem" onClick={pick(() => onView('generator'))}><Dices size={17} />Password generator</button>
          {store.hasShared ? <button role="menuitem" onClick={pick(() => onView('shared'))}><Share2 size={17} />Shared</button> : null}
          <button role="menuitem" onClick={pick(() => onView('health'))}><HeartPulse size={17} />Password Health</button>
          <button role="menuitem" onClick={pick(() => onView('scan'))}><ScanLine size={17} />Scan QR code</button>
          {!isPanel && (hasSidePanel() || firefoxSidebar()) ? <button role="menuitem" onClick={pick(() => void openSidePanel(ctx))}><PanelRight size={17} />Open in side panel</button> : null}
          <button role="menuitem" onClick={pick(() => { void ext.tabs.create({ url: WEB_APP }); if (!isPanel) window.close() })}><Maximize2 size={17} />Open in a tab</button>
          <button role="menuitem" onClick={pick(() => onView('settings'))}><Gear size={17} />Settings</button>
          <hr />
          <button role="menuitem" onClick={pick(() => store.lock())}><Lock size={17} />Lock</button>
        </div>
      ) : null}
    </div>
  )
}

/** Suggestions, All items, Favorites or one kind of item: a native select, dressed like the rest of the column. */
function FilterPicker({ filter, options, onChange }: { filter: Filter; options: { value: Filter; label: string; count: number }[]; onChange: (f: Filter) => void }) {
  return (
    <label className="filter">
      <select value={filter} onChange={(e) => onChange(e.target.value as Filter)} aria-label="Show">
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}{o.count >= 0 ? ` (${o.count})` : ''}</option>)}
      </select>
      <ChevronsUpDown size={15} className="faint" />
    </label>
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

function Row({ item, selected, onOpen, onFill }: { item: Item; selected: boolean; onOpen: () => void; onFill?: () => void }) {
  return (
    <div className="list-row" role="option" id={`row-${item.id}`} aria-selected={selected}>
      <button className="row grow" style={{ gap: 12, textAlign: 'left', minWidth: 0 }} onClick={onOpen}>
        <ItemIcon payload={item.payload} size={32} />
        <span className="grow" style={{ minWidth: 0 }}>
          <span className="title truncate" style={{ display: 'block' }}>{displayTitle(item.payload)}</span>
          <span className="sub truncate" style={{ display: 'block' }}>{subtitle(item.payload) || ' '}</span>
        </span>
        {item.payload.favorite ? <Star size={13} className="fav" fill="currentColor" /> : null}
      </button>
      {onFill ? <button className="fill-btn" onClick={onFill}>Fill</button> : null}
    </div>
  )
}

function ItemList({ sections, selectable, selected, query, onOpen, onFill }:
  { sections: Section[]; selectable: boolean; selected: string | null; query: string; onOpen: (i: Item) => void; onFill: (i: Item) => void }) {
  const store = useStore()
  if (!store.visibleItems.length) {
    return (
      <div className="empty" style={{ paddingTop: 48 }}>
        <Globe size={28} />
        <h3>{store.syncing ? 'Loading your vault…' : 'Your vault is empty'}</h3>
        <p className="small">{store.syncError ?? 'Logins you save show up here, with the ones for the site you’re on first.'}</p>
      </div>
    )
  }
  const any = sections.some((s) => s.items.length)
  return (
    <div role="listbox" aria-label="Items" className="item-list">
      {sections.map((s) => s.items.length || s.note ? (
        <div key={s.label} role="group" aria-label={s.label}>
          <div className="list-section">{s.label}</div>
          {s.items.length ? s.items.map((i) => <Row key={i.id} item={i} selected={selected === i.id} onOpen={() => onOpen(i)} onFill={s.fill && !selectable ? () => onFill(i) : undefined} />)
            : <p className="faint small" style={{ padding: '4px 10px 6px' }}>{s.note}</p>}
        </div>
      ) : null)}
      {query && !any ? <p className="faint small" style={{ padding: '16px 10px' }}>Nothing matches “{query}”.</p> : null}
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
