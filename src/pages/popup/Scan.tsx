/**
 * Scan QR code: reads a two-factor setup QR shown on the page, and adds it to a login as its one-time code.
 * The visible tab is captured (activeTab, from opening the popup) and decoded here; nothing leaves the browser.
 */
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Crop, KeyRound, RefreshCw } from 'lucide-react'
import { displayTitle, subtitle, text, totpsOf, typeOf } from '../../../pass-fe/web/src/lib/items'
import { Button, Confirm, ErrorText, Field, IconButton, Spinner } from '../../../pass-fe/web/src/ui/kit'
import { useStore } from '../remoteStore'
import { bestMatch, displayHost, siteOf } from '../../shared/domain'
import { ext } from '../../shared/ext'
import { fromSetupKey, parseOtpauth } from '../../shared/otpauth'
import type { OtpAccount } from '../../shared/otpauth'
import { decodeQr } from '../../shared/qr'
import { ask } from '../theme'
import { OtpCard, TargetPicker } from '../common'
import type { LoginChoice } from '../common'
import type { PopupContext } from './Home'

type State = { name: 'scanning' } | { name: 'found'; account: OtpAccount } | { name: 'missing'; message: string } | { name: 'key' }

const isPanel = new URLSearchParams(location.search).has('panel')

export function ScanView({ ctx, onBack, onDone }: { ctx: PopupContext | null; onBack: () => void; onDone: (itemId: string) => void }) {
  const [state, setState] = useState<State>({ name: 'scanning' })
  const [attempt, setAttempt] = useState(0)
  const tab = ctx?.tab ?? null

  useEffect(() => {
    if (!ctx) return
    if (!tab || !siteOf(tab.url)) { setState({ name: 'missing', message: 'Open the page that shows the QR code, then scan again.' }); return }
    let stopped = false
    setState({ name: 'scanning' })
    ;(async () => {
      try {
        const shot = await ext.tabs.captureVisibleTab(tab.windowId, { format: 'png' })
        const found = await decodeQr(shot)
        if (stopped) return
        if (!found) return setState({ name: 'missing', message: 'No QR code on the visible part of the page. Scroll it into view, or select it.' })
        const parsed = parseOtpauth(found)
        setState(parsed.ok ? { name: 'found', account: parsed.value } : { name: 'missing', message: parsed.error })
      } catch {
        if (!stopped) setState({ name: 'missing', message: isPanel && !ctx.allSites
          ? 'The side panel can read the page only with access to all sites. Scan from the toolbar button, or allow access in Settings.'
          : 'This page can’t be captured (browser pages and the extension store are off limits).' })
      }
    })()
    return () => { stopped = true }
  }, [ctx, tab, attempt])

  const select = async () => {
    if (!tab) return
    try {
      await ask({ type: 'popup.scanRegion', tabId: tab.id })
      if (!isPanel) window.close()
    } catch (e) { setState({ name: 'missing', message: (e as Error).message }) }
  }

  return (
    <>
      <div className="pop-head">
        <IconButton label="Back" onClick={onBack}><ArrowLeft size={19} /></IconButton>
        <div className="grow" style={{ fontWeight: 700 }}>Scan QR code</div>
        {state.name !== 'scanning' ? <IconButton label="Scan again" onClick={() => setAttempt((n) => n + 1)}><RefreshCw size={16} /></IconButton> : null}
      </div>
      <div className="pop-scroll pad stack" style={{ gap: 14 }}>
        {state.name === 'scanning' ? <div className="empty"><Spinner /><p className="small">Looking for a QR code on {tab ? displayHost(tab.url) : 'the page'}…</p></div> : null}
        {state.name === 'missing' ? (
          <>
            <p className="muted" style={{ fontSize: 14 }}>{state.message}</p>
            <Button variant="secondary" onClick={() => void select()} disabled={!tab}><Crop size={16} />Select the QR code on the page</Button>
            <Button variant="secondary" onClick={() => setState({ name: 'key' })}><KeyRound size={16} />Enter the setup key instead</Button>
          </>
        ) : null}
        {state.name === 'key' ? <SetupKey host={tab ? displayHost(tab.url) : ''} onAccount={(account) => setState({ name: 'found', account })} /> : null}
        {state.name === 'found' ? <AddCode account={state.account} pageUrl={tab?.url ?? ''} onDone={onDone} /> : null}
      </div>
    </>
  )
}

function SetupKey({ host, onAccount }: { host: string; onAccount: (a: OtpAccount) => void }) {
  const [key, setKey] = useState('')
  const [issuer, setIssuer] = useState(host)
  const [account, setAccount] = useState('')
  const [error, setError] = useState<string | null>(null)
  return (
    <form className="stack" style={{ gap: 12 }} onSubmit={(e) => {
      e.preventDefault()
      const r = fromSetupKey(key, issuer.trim(), account.trim())
      if (r.ok) onAccount(r.value); else setError(r.error)
    }}>
      <p className="muted small">Sites show a setup key (or “can’t scan?” link) next to the QR code.</p>
      <Field label="Setup key"><input className="input mono" value={key} onChange={(e) => setKey(e.target.value)} placeholder="JBSW Y3DP EHPK 3PXP" autoFocus spellCheck={false} autoComplete="off" /></Field>
      <Field label="Site"><input className="input" value={issuer} onChange={(e) => setIssuer(e.target.value)} /></Field>
      <Field label="Account (optional)"><input className="input" value={account} onChange={(e) => setAccount(e.target.value)} placeholder="you@example.com" /></Field>
      <ErrorText>{error}</ErrorText>
      <Button disabled={!key.trim()}>Continue</Button>
    </form>
  )
}

/** Chooses the login for a scanned code and saves it there. */
function AddCode({ account, pageUrl, onDone }: { account: OtpAccount; pageUrl: string; onDone: (id: string) => void }) {
  const store = useStore()
  const [query, setQuery] = useState('')
  const site = useMemo(() => store.items.filter((i) => typeOf(i.payload) === 'login' && pageUrl && bestMatch(i.payload.urls, pageUrl)), [store.items, pageUrl])
  // Prefer the login whose username is the account the code is for
  const guess = site.find((i) => account.account && text(i.payload, 'username').toLowerCase() === account.account.toLowerCase()) ?? site[0]
  const [target, setTarget] = useState<string | null>(guess?.id ?? null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [replace, setReplace] = useState<string | null>(null)
  const others = useMemo(() => query.trim()
    ? store.items.filter((i) => typeOf(i.payload) === 'login' && !site.includes(i) && `${displayTitle(i.payload)} ${subtitle(i.payload)}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 8)
    : [], [store.items, site, query])
  const choice = (i: (typeof site)[number]): LoginChoice => ({ id: i.id, title: displayTitle(i.payload), username: text(i.payload, 'username'), hasTotp: totpsOf(i.payload).length > 0, icon: i.payload })
  const add = async (force = false) => {
    setWorking(true); setError(null)
    try {
      const saved = await ask<{ id: string }>({ type: 'totp.add', itemId: target, uri: account.uri, pageUrl, replace: force })
      onDone(saved.id)
    } catch (e) {
      const err = e as Error & { code?: string }
      if (err.code === 'has_totp') setReplace(err.message); else setError(err.message)
    } finally { setWorking(false) }
  }
  return (
    <>
      <OtpCard account={account} />
      <div className="stack" style={{ gap: 8 }}>
        <div className="group-title" style={{ margin: '0 4px' }}>Add it to</div>
        <TargetPicker logins={[...site, ...others].map(choice)} value={target} onChange={setTarget}
          newLabel={`New login${pageUrl ? ` for ${displayHost(pageUrl)}` : ''}`} />
        <input className="input" style={{ height: 36 }} placeholder="Find another login" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Find another login" />
      </div>
      <ErrorText>{error}</ErrorText>
      <Button working={working} onClick={() => void add()}>Add One-Time Code</Button>
      {replace ? <Confirm title="Replace the code?" action="Replace" danger message={replace} onClose={() => setReplace(null)} onConfirm={() => add(true)} /> : null}
    </>
  )
}
