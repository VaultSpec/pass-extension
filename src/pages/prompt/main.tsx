/**
 * Prompts framed at the top of a page: "Save this login?" / "Update the password?" after a sign-in, and the result
 * of a QR scan ("Add this one-time code to…"), and a site asking for a passkey ("Save a passkey?", "Sign in with…").
 */
import { StrictMode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, Crop, Fingerprint, KeyRound, Lock, Smartphone, X } from 'lucide-react'
import '../../../pass-fe/web/src/styles.css'
import '../ext.css'
import { Logo, Spinner } from '../../../pass-fe/web/src/ui/kit'
import { ItemIcon } from '../../../pass-fe/web/src/ui/itemIcons'
import type { Payload } from '../../../pass-fe/web/src/lib/items'
import type { OtpAccount } from '../../shared/otpauth'
import { fromSetupKey } from '../../shared/otpauth'
import { applyTheme, ask, watchVault } from '../theme'
import { OtpCard, TargetPicker } from '../common'
import type { LoginChoice } from '../common'
import type { VaultChoice, WorkVault } from '../../shared/workVaults'

type State =
  | { kind: 'save'; unlocked: boolean; vaults: VaultChoice[]; work: WorkVault | null
      pending: { host: string; username: string; action: 'save' | 'update'; itemTitle: string } | null }
  | { kind: 'scan'; unlocked: boolean; host: string; vaults: VaultChoice[]; logins: LoginChoice[]
      result: { ok: true; value: OtpAccount } | { ok: false; error: string } }
  | { kind: 'passkey'; mode: 'create' | 'get'; unlocked: boolean; rpId: string; rpName: string; userName: string
      vaults: VaultChoice[]; work: WorkVault | null; selectedVault: string | null; logins: LoginChoice[]; suggested: string | null
      passkeys: { ref: string; title: string; userName: string; vault: string; icon: Payload }[] }

const token = location.hash.slice(1)

function Prompt() {
  const [state, setState] = useState<State | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const load = useCallback(() => { ask<State>({ type: 'prompt.state', token }).then(setState, (e: Error) => setError(e.message)) }, [])
  useEffect(() => { load(); return watchVault(load) }, [load])
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const post = () => void ask({ type: 'prompt.resize', token, height: el.getBoundingClientRect().height + 2 }).catch(() => {})
    post()
    const ro = new ResizeObserver(post)
    ro.observe(el)
    return () => ro.disconnect()
  }, [state, error, done])
  const close = () => void ask({ type: 'prompt.close', token }).catch(() => {})
  useEffect(() => { if (done) { const t = setTimeout(close, 1800); return () => clearTimeout(t) } }, [done])
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') close() }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])

  return (
    <div ref={ref} className="frame" role="dialog" aria-label="VaultSpec Pass">
      <div className="frame-head">
        <Logo size={18} />
        <span className="name grow">VaultSpec Pass</span>
        <button className="icon-btn" aria-label="Close" onClick={() => {
          if (state?.kind === 'save' && !done) void ask({ type: 'prompt.save', token, action: 'dismiss' }).catch(() => {})
          if (state?.kind === 'passkey' && !done) void ask({ type: 'prompt.passkey', token, action: 'cancel' }).catch(() => {})
          close()
        }}><X size={15} /></button>
      </div>
      {done ? <div className="frame-body"><div className="row" style={{ gap: 8 }}><Check size={16} style={{ color: 'var(--success)' }} />{done}</div></div>
        : !state ? <div className="frame-note">{error ?? <Spinner />}</div>
        : state.kind === 'passkey' ? <PasskeyPrompt state={state} onDone={setDone} />
        : !state.unlocked ? <Locked what={state.kind === 'save' ? 'save this login' : 'add this code'} />
        : state.kind === 'save' ? <SaveLogin state={state} onDone={setDone} />
        : <AddScanned state={state} onDone={setDone} onChanged={load} />}
    </div>
  )
}

function Locked({ what }: { what: string }) {
  const [error, setError] = useState<string | null>(null)
  return (
    <div className="frame-body">
      <div className="row" style={{ gap: 10 }}><Lock size={16} className="muted" /><span>Unlock VaultSpec Pass to {what}.</span></div>
      <button className="btn btn-primary btn-sm" onClick={() => void ask({ type: 'prompt.unlock' }).catch((e: Error) => setError(e.message))}>Unlock</button>
      {error ? <p className="small muted">{error}</p> : null}
    </div>
  )
}

/**
 * A site asked for a passkey: save a new one (on one of the site's logins, or a new login), or sign in with one.
 * "Use another device" hands it to the browser.
 */
function PasskeyPrompt({ state, onDone }: { state: Extract<State, { kind: 'passkey' }>; onDone: (m: string) => void }) {
  const [vaultId, setVaultId] = useState(state.vaults.find((v) => v.id === state.selectedVault)?.id ?? state.vaults[0]?.id ?? '')
  // The login with the same user name (or the site's only login) is picked; else a new login
  const [itemId, setItemId] = useState<string | null>(state.suggested ?? null)
  const picked = useRef(false)
  useEffect(() => { if (!picked.current) setItemId(state.suggested ?? null) }, [state.suggested])
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const create = state.mode === 'create'
  const act = async (action: 'use' | 'save' | 'other', ref?: string) => {
    setWorking(true); setError(null)
    try {
      const r = await ask<{ title?: string; vault?: string } | null>({ type: 'prompt.passkey', token, action, ref, vaultId, itemId })
      if (action === 'save' && r) onDone(r.title ? `Passkey saved to ${r.title}` : `Passkey saved in ${r.vault}`)
      else if (action === 'use' && r) onDone(`Signed in with ${r.title}`)
    } catch (e) { setError((e as Error).message); setWorking(false) }
  }
  const other = (
    <button className="btn btn-ghost" disabled={working} onClick={() => void act('other')}><Smartphone size={14} />Use another device</button>
  )
  return (
    <div className="frame-body">
      <div className="row" style={{ gap: 10, alignItems: 'flex-start' }}>
        <span className="disc" style={{ width: 30, height: 30, flex: 'none', color: 'var(--accent-text)' }}><Fingerprint size={16} /></span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 650, fontSize: 14.5 }}>{create ? `Save a passkey for ${state.rpName}?` : `Sign in to ${state.rpName} with a passkey`}</div>
          <div className="muted small truncate">{create ? state.userName || state.rpId : state.rpId}</div>
        </div>
      </div>
      {!state.unlocked ? (
        <>
          <div className="row" style={{ gap: 8 }}><Lock size={15} className="muted" /><span className="small">Unlock VaultSpec Pass to {create ? 'save it' : 'see your passkeys'}.</span></div>
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" onClick={() => void ask({ type: 'prompt.unlock' }).catch((e: Error) => setError(e.message))}>Unlock</button>
            {other}
          </div>
        </>
      ) : create ? (
        <>
          {state.logins?.length ? (
            <TargetPicker logins={state.logins} value={itemId} newLabel={`New login for ${state.rpName}`}
                          onChange={(id) => { picked.current = true; setItemId(id) }} />
          ) : null}
          {itemId === null && state.vaults.length > 1 ? (
            <VaultChoiceField vaults={state.vaults} work={state.work} value={vaultId} onChange={setVaultId} />
          ) : null}
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            <button className="btn btn-primary" disabled={working || !state.vaults.length} onClick={() => void act('save')}>Save Passkey</button>
            {other}
          </div>
        </>
      ) : state.passkeys.length ? (
        <>
          <div className="group">
            {state.passkeys.map((k) => (
              <button key={k.ref} type="button" className="pick" disabled={working} onClick={() => void act('use', k.ref)}>
                <ItemIcon payload={k.icon} size={26} />
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="truncate" style={{ display: 'block', fontWeight: 600, fontSize: 13.5 }}>{k.userName || k.title}</span>
                  <span className="muted truncate" style={{ display: 'block', fontSize: 12 }}>{k.title}{k.vault ? ` · ${k.vault}` : ''}</span>
                </span>
              </button>
            ))}
          </div>
          <div className="row" style={{ gap: 6 }}>{other}</div>
        </>
      ) : (
        <>
          <div className="small muted">No passkey for {state.rpId} is saved in VaultSpec Pass.</div>
          <div className="row" style={{ gap: 6 }}>{other}</div>
        </>
      )}
      {error ? <p className="error-text">{error}</p> : null}
    </div>
  )
}

/** Where to save. On a work site, a work vault is suggested; it's never chosen without asking. */
function VaultChoiceField({ vaults, work, value, onChange }: { vaults: VaultChoice[]; work: WorkVault | null; value: string; onChange: (id: string) => void }) {
  return (
    <>
      <select className="select" value={value} onChange={(e) => onChange(e.target.value)} aria-label="Vault">
        {vaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
      </select>
      {work && value !== work.id && !work.others.includes(value) ? (
        <div className="row" style={{ gap: 8 }}>
          <span className="small grow">This looks like a work login for {work.org}.</span>
          <button type="button" className="btn btn-ghost" style={{ flex: 'none' }} onClick={() => onChange(work.id)}>Use “{work.name}”</button>
        </div>
      ) : null}
    </>
  )
}

function SaveLogin({ state, onDone }: { state: Extract<State, { kind: 'save' }>; onDone: (m: string) => void }) {
  const [vaultId, setVaultId] = useState(state.vaults[0]?.id ?? '')
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const p = state.pending
  if (!p) return <div className="frame-note">Nothing to save.</div>
  const act = async (action: 'save' | 'update' | 'never' | 'dismiss') => {
    setWorking(true); setError(null)
    try {
      const saved = await ask<{ title: string } | null>({ type: 'prompt.save', token, action, vaultId })
      if (saved) onDone(action === 'update' ? `Password updated in ${saved.title}` : `Saved ${saved.title}`)
      else void ask({ type: 'prompt.close', token })
    } catch (e) { setError((e as Error).message); setWorking(false) }
  }
  return (
    <div className="frame-body">
      <div>
        <div style={{ fontWeight: 650, fontSize: 14.5 }}>{p.action === 'update' ? `Update the password for ${p.itemTitle}?` : `Save this login for ${p.host}?`}</div>
        {p.username ? <div className="muted small">{p.username}</div> : null}
      </div>
      {p.action === 'save' && state.vaults.length > 1 ? (
        <VaultChoiceField vaults={state.vaults} work={state.work} value={vaultId} onChange={setVaultId} />
      ) : null}
      {error ? <p className="error-text">{error}</p> : null}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <button className="btn btn-primary" disabled={working} onClick={() => void act(p.action)}>{p.action === 'update' ? 'Update' : 'Save'}</button>
        <button className="btn btn-ghost" disabled={working} onClick={() => void act('dismiss')}>Not now</button>
        {p.action === 'save' ? <button className="btn btn-ghost" disabled={working} onClick={() => void act('never')}>Never for this site</button> : null}
      </div>
    </div>
  )
}

function AddScanned({ state, onDone, onChanged }: { state: Extract<State, { kind: 'scan' }>; onDone: (m: string) => void; onChanged: () => void }) {
  const r = state.result
  const guess = r.ok ? state.logins.find((l) => r.value.account && l.username.toLowerCase() === r.value.account.toLowerCase()) ?? state.logins[0] : undefined
  const [target, setTarget] = useState<string | null>(guess?.id ?? null)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [replace, setReplace] = useState(false)
  const [key, setKey] = useState('')

  if (!r.ok) {
    return (
      <form className="frame-body" onSubmit={async (e) => {
        e.preventDefault()
        const parsed = fromSetupKey(key, state.host, '')
        if (!parsed.ok) return setError(parsed.error)
        try { await ask({ type: 'prompt.setKey', token, uri: parsed.value.uri }); onChanged() } catch (err) { setError((err as Error).message) }
      }}>
        <div style={{ fontWeight: 650 }}>{r.error}</div>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void ask({ type: 'prompt.reselect', token }).catch((err: Error) => setError(err.message))}>
          <Crop size={14} />Select the QR code again
        </button>
        <div className="muted small">Or enter the setup key the site shows next to the code:</div>
        <div className="row" style={{ gap: 6 }}>
          <input className="input mono" value={key} onChange={(e) => setKey(e.target.value)} placeholder="Setup key" spellCheck={false} autoComplete="off" aria-label="Setup key" />
          <button className="btn btn-primary btn-sm" disabled={!key.trim()}><KeyRound size={14} />Use</button>
        </div>
        {error ? <p className="error-text">{error}</p> : null}
      </form>
    )
  }

  const add = async (force = false) => {
    setWorking(true); setError(null)
    try {
      const saved = await ask<{ title: string }>({ type: 'prompt.addTotp', token, itemId: target, replace: force })
      onDone(`One-time code added to ${saved.title}`)
    } catch (e) {
      const err = e as Error & { code?: string }
      if (err.code === 'has_totp') setReplace(true)
      setError(err.message)
      setWorking(false)
    }
  }
  return (
    <div className="frame-body">
      <div style={{ fontWeight: 650, fontSize: 14.5 }}>Add this one-time code?</div>
      <OtpCard account={r.value} />
      <TargetPicker logins={state.logins} value={target} onChange={(t) => { setTarget(t); setReplace(false); setError(null) }} newLabel={`New login for ${state.host}`} />
      {error ? <p className="error-text">{error}</p> : null}
      <div className="row" style={{ gap: 6 }}>
        {replace
          ? <button className="btn btn-danger" disabled={working} onClick={() => void add(true)}>Replace Code</button>
          : <button className="btn btn-primary" disabled={working} onClick={() => void add()}>Add Code</button>}
        <button className="btn btn-ghost" onClick={() => void ask({ type: 'prompt.close', token })}>Cancel</button>
      </div>
    </div>
  )
}

void applyTheme()
createRoot(document.getElementById('root')!).render(<StrictMode><Prompt /></StrictMode>)
