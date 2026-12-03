/**
 * Prompts framed at the top of a page: "Save this login?" / "Update the password?" after a sign-in, and the result
 * of a QR scan ("Add this one-time code to…").
 */
import { StrictMode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Check, Crop, KeyRound, Lock, X } from 'lucide-react'
import '../../../pass-fe/web/src/styles.css'
import '../ext.css'
import { Logo, Spinner } from '../../../pass-fe/web/src/ui/kit'
import type { OtpAccount } from '../../shared/otpauth'
import { fromSetupKey } from '../../shared/otpauth'
import { applyTheme, ask, watchVault } from '../theme'
import { OtpCard, TargetPicker } from '../common'
import type { LoginChoice } from '../common'

type State =
  | { kind: 'save'; unlocked: boolean; vaults: { id: string; name: string }[]
      pending: { host: string; username: string; action: 'save' | 'update'; itemTitle: string } | null }
  | { kind: 'scan'; unlocked: boolean; host: string; vaults: { id: string; name: string }[]; logins: LoginChoice[]
      result: { ok: true; value: OtpAccount } | { ok: false; error: string } }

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
          close()
        }}><X size={15} /></button>
      </div>
      {done ? <div className="frame-body"><div className="row" style={{ gap: 8 }}><Check size={16} style={{ color: 'var(--success)' }} />{done}</div></div>
        : !state ? <div className="frame-note">{error ?? <Spinner />}</div>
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
        <select className="select" value={vaultId} onChange={(e) => setVaultId(e.target.value)} aria-label="Vault">
          {state.vaults.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
        </select>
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
