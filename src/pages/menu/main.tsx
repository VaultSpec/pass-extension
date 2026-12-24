/**
 * The inline menu, framed under a sign-in field. An extension page: the site can't read what it lists.
 * It knows only its session token; the background answers with the logins for the field's site.
 */
import { StrictMode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AlertTriangle, Fingerprint, KeyRound, Lock, ScanLine, Sparkles, X } from 'lucide-react'
import '../../../pass-fe/web/src/styles.css'
import '../ext.css'
import { Logo, Spinner } from '../../../pass-fe/web/src/ui/kit'
import { ItemIcon } from '../../../pass-fe/web/src/ui/itemIcons'
import type { Payload } from '../../../pass-fe/web/src/lib/items'
import { applyTheme, ask, watchVault } from '../theme'

interface State {
  signedIn: boolean; unlocked: boolean; role: string; kind: string; host: string; topHost: string
  crossOrigin: boolean; insecure: boolean; suggestion: string | null
  logins: { id: string; title: string; username: string; hasPassword: boolean; hasTotp: boolean; vault: string; icon: Payload }[]
  /** Passkeys for the site's sign-in request in this field. */
  passkeys: { ref: string; title: string; userName: string; vault: string; icon: Payload }[]
  /** Cards, identities and IDs, in a card, address or ID field. */
  details: { id: string; title: string; subtitle: string; vault: string; icon: Payload }[]
  /** In an SSH key box: what a new key would be called, and the vault it would be saved in. */
  newSSHKey: { title: string; vault: string } | null
}

const token = location.hash.slice(1)

function Menu() {
  const [state, setState] = useState<State | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [allowCross, setAllowCross] = useState(false)
  const [selected, setSelected] = useState(0)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const load = useCallback(() => {
    ask<State>({ type: 'menu.state', token }).then(setState, (e: Error) => setError(e.message))
  }, [])
  useEffect(() => { load(); return watchVault(load) }, [load])

  // Tell the page how tall to make the frame
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const post = () => void ask({ type: 'menu.resize', token, height: el.getBoundingClientRect().height + 2 }).catch(() => {})
    post()
    const ro = new ResizeObserver(post)
    ro.observe(el)
    return () => ro.disconnect()
  }, [state, error])

  const close = () => void ask({ type: 'menu.close', token }).catch(() => {})
  const fill = async (body: { itemId?: string; generated?: string; passkey?: string; newSSHKey?: boolean }) => {
    setBusy(true); setError(null)
    try { await ask({ type: 'menu.fill', token, allowCrossOrigin: allowCross, ...body }) }
    catch (e) { setError((e as Error).message); setBusy(false) }
  }

  const rows: { key: string; run: () => void }[] = []
  for (const k of state?.passkeys ?? []) rows.push({ key: k.ref, run: () => void fill({ passkey: k.ref }) })
  if (state?.suggestion) rows.push({ key: 'gen', run: () => void fill({ generated: state.suggestion! }) })
  for (const l of state?.logins ?? []) rows.push({ key: l.id, run: () => void fill({ itemId: l.id }) })
  for (const d of state?.details ?? []) rows.push({ key: d.id, run: () => void fill({ itemId: d.id }) })
  if (state?.newSSHKey) rows.push({ key: 'new-ssh', run: () => void fill({ newSSHKey: true }) })
  const details = state?.kind === 'details'
  const ssh = state?.role === 'ssh-public-key'
  const passkeyCount = state?.passkeys.length ?? 0

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close()
      else if (e.key === 'ArrowDown') { e.preventDefault(); setSelected((i) => Math.min(rows.length - 1, i + 1)) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); setSelected((i) => Math.max(0, i - 1)) }
      else if (e.key === 'Enter' && rows[selected]) { e.preventDefault(); rows[selected].run() }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const blockedByOrigin = !!state?.crossOrigin && !allowCross
  const what = state?.role === 'totp' ? 'one-time code' : 'login'
  const list = state?.passkeys.length || state?.suggestion || state?.logins.length || state?.details.length || state?.newSSHKey

  return (
    <div ref={ref} className="frame" role="dialog" aria-label="VaultSpec Pass">
      <div className="frame-head">
        <Logo size={18} />
        <span className="name">VaultSpec Pass</span>
        <span className="host grow">{state?.host ?? ''}</span>
        <button className="icon-btn" aria-label="Close" onClick={close}><X size={15} /></button>
      </div>

      {!state && !error ? <div className="frame-note row"><Spinner /> Loading…</div> : null}

      {state?.crossOrigin ? (
        <div className="frame-warn">
          <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
            <AlertTriangle size={15} style={{ flex: 'none', marginTop: 2, color: 'var(--warning)' }} />
            <span>This form comes from <b>{state.host}</b>, framed inside {state.topHost ? <b>{state.topHost}</b> : 'another site'}. Fill it only if you expect that.</span>
          </div>
          {!allowCross ? <button className="link-btn small" style={{ marginTop: 6 }} onClick={() => setAllowCross(true)}>I trust it, show my logins</button> : null}
        </div>
      ) : null}
      {state?.insecure ? <div className="frame-warn">This page isn’t secure (http). Anything you fill can be read on the network.</div> : null}

      {state && !state.unlocked ? (
        <div className="frame-body">
          <div className="row" style={{ gap: 10 }}><Lock size={16} className="muted" /><span>{state.signedIn ? 'VaultSpec Pass is locked.' : `Sign in to VaultSpec Pass to fill ${ssh ? 'SSH keys' : details ? 'cards and details' : 'logins'}.`}</span></div>
          <button className="btn btn-primary btn-sm" onClick={() => void ask({ type: 'menu.unlock' }).catch((e: Error) => setError(e.message))}>
            {state.signedIn ? 'Unlock' : 'Sign In'}
          </button>
        </div>
      ) : null}

      {state && !blockedByOrigin && list ? (
        <div className="frame-list" role="listbox">
          {state.unlocked && state.passkeys.map((k, i) => (
            <button key={k.ref} className="frame-row" role="option" aria-selected={selected === i} onMouseEnter={() => setSelected(i)} disabled={busy}
              onClick={() => void fill({ passkey: k.ref })}>
              <ItemIcon payload={k.icon} size={28} />
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="t truncate" style={{ display: 'block' }}>{k.userName || k.title}</span>
                <span className="s truncate" style={{ display: 'block' }}>Sign in with passkey · {k.title}</span>
              </span>
              <Fingerprint size={14} className="faint" aria-label="Passkey" />
            </button>
          ))}
          {state.suggestion ? (
            <button className="frame-row" role="option" aria-selected={selected === passkeyCount} onMouseEnter={() => setSelected(passkeyCount)} disabled={busy}
              onClick={() => void fill({ generated: state.suggestion! })}>
              <span className="disc" style={{ width: 28, height: 28, color: 'var(--accent-text)' }}><Sparkles size={14} /></span>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="t" style={{ display: 'block' }}>Use a strong password</span>
                <span className="mono muted" style={{ display: 'block' }}>{state.suggestion}</span>
              </span>
            </button>
          ) : null}
          {state.unlocked && state.logins.map((l, i) => {
            const index = i + passkeyCount + (state.suggestion ? 1 : 0)
            return (
              <button key={l.id} className="frame-row" role="option" aria-selected={selected === index} onMouseEnter={() => setSelected(index)} disabled={busy}
                onClick={() => void fill({ itemId: l.id })}>
                <ItemIcon payload={l.icon} size={28} />
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="t truncate" style={{ display: 'block' }}>{l.title}</span>
                  <span className="s truncate" style={{ display: 'block' }}>
                    {state.role === 'totp' ? 'Fill one-time code' : l.username || (l.hasPassword ? 'Password only' : '—')}
                  </span>
                </span>
                {l.hasTotp && state.role !== 'totp' ? <KeyRound size={13} className="faint" aria-label="Has a one-time code" /> : null}
              </button>
            )
          })}
          {state.unlocked && state.details.map((d, i) => (
            <button key={d.id} className="frame-row" role="option" aria-selected={selected === i} onMouseEnter={() => setSelected(i)} disabled={busy}
              onClick={() => void fill({ itemId: d.id })}>
              <ItemIcon payload={d.icon} size={28} />
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="t truncate" style={{ display: 'block' }}>{d.title}</span>
                <span className="s truncate" style={{ display: 'block' }}>{ssh ? `Fill public key · ${d.subtitle || d.vault}` : d.subtitle || d.vault}</span>
              </span>
            </button>
          ))}
          {state.newSSHKey ? (
            <button className="frame-row" role="option" aria-selected={selected === state.details.length} onMouseEnter={() => setSelected(state.details.length)}
              disabled={busy} onClick={() => void fill({ newSSHKey: true })}>
              <span className="disc" style={{ width: 28, height: 28, color: 'var(--accent-text)' }}><KeyRound size={14} /></span>
              <span className="grow" style={{ minWidth: 0 }}>
                <span className="t truncate" style={{ display: 'block' }}>{busy ? 'Making a new key…' : 'New SSH key'}</span>
                <span className="s truncate" style={{ display: 'block' }}>Ed25519 · saved as “{state.newSSHKey.title}” in {state.newSSHKey.vault}</span>
              </span>
            </button>
          ) : null}
        </div>
      ) : null}

      {state?.unlocked && !blockedByOrigin && !list ? (
        <div className="frame-note">{ssh ? 'No vault you can save a new SSH key to.' : details ? 'No cards or details that fit this form.' : `No ${what}s saved for ${state.host}.`}</div>
      ) : null}
      {error ? <div className="frame-note" style={{ color: 'var(--danger)' }} role="alert">{error}</div> : null}

      {details ? null : (
        <div className="frame-foot">
          <button onClick={() => void ask({ type: 'menu.scan', token }).catch((e: Error) => setError(e.message))}><ScanLine size={14} />Scan QR code</button>
        </div>
      )}
    </div>
  )
}

void applyTheme()
createRoot(document.getElementById('root')!).render(<StrictMode><Menu /></StrictMode>)
