/** VaultSpec Pass on this computer: connecting it (Settings) and unlocking with it (the lock screen). */
import { useCallback, useEffect, useState } from 'react'
import { Fingerprint, Laptop } from 'lucide-react'
import { Spinner, Toggle } from '../../../pass-fe/web/src/ui/kit'
import { ext } from '../../shared/ext'
import type { DesktopStatus } from '../../background/desktop'
import type { Settings, SettingsPatch } from '../../shared/settings'
import { ask } from '../theme'

const isMac = /Mac/.test(navigator.platform)
export const APP_NAME = isMac ? 'VaultSpec Pass for Mac' : 'VaultSpec Pass on this computer'
const UNLOCK_WITH = isMac ? 'Touch ID' : 'your computer'

export function useDesktop() {
  const [status, setStatus] = useState<DesktopStatus | null>(null)
  const refresh = useCallback(() => ask<DesktopStatus>({ type: 'desktop.status' }).then(setStatus, () => setStatus(null)), [])
  useEffect(() => { void refresh() }, [refresh])
  return { status, refresh, setStatus }
}

/** Asking by itself happens once per popup, and not after the user locks in it. */
let autoTried = false

/** The lock screen's “Unlock with Touch ID”. Asked by itself when the popup opens locked. */
export function DesktopUnlock({ auto }: { auto: boolean }) {
  const { status } = useDesktop()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const ready = !!status?.available && status.paired && !!status.app?.signedIn
  const unlock = useCallback(async () => {
    setWorking(true); setError(null)
    try { await ask({ type: 'desktop.unlock' }) } catch (e) { setError((e as Error).message) } finally { setWorking(false) }
  }, [])
  useEffect(() => { if (ready && auto && !autoTried) { autoTried = true; void unlock() } }, [ready, auto, unlock])
  if (!ready) return null
  return (
    <div className="desktop-unlock">
      <button className="btn btn-primary btn-block" disabled={working} onClick={() => void unlock()}>
        {working ? <Spinner /> : <Fingerprint size={17} />}
        {working ? `Waiting for ${APP_NAME}…` : `Unlock with ${UNLOCK_WITH}`}
      </button>
      {error ? <p className="error-text" role="alert">{error}</p> : <p className="muted small">Through {APP_NAME}. Or use your password below.</p>}
    </div>
  )
}

/** Settings ▸ the desktop app: connect (permission, then pairing with a code), lock together, disconnect. */
export function DesktopSection({ settings, set }: { settings: Settings; set: (p: SettingsPatch) => Promise<void> }) {
  const { status, refresh, setStatus } = useDesktop()
  const [pairing, setPairing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const pair = async () => {
    setPairing(true); setError(null)
    try { setStatus(await ask<DesktopStatus>({ type: 'desktop.pair' })) } catch (e) { setError((e as Error).message) } finally { setPairing(false) }
  }
  const connect = () => {
    setError(null)
    if (status?.permission) { void (status.available ? pair() : refresh()); return }
    // The permission prompt needs the click, so ask before anything is awaited
    void ext.permissions.request({ permissions: ['nativeMessaging'] }).then(async (granted) => {
      if (!granted) return
      const st = await ask<DesktopStatus>({ type: 'desktop.status' })
      setStatus(st)
      if (st.available && !st.paired) void pair()
    })
  }
  const disconnect = async () => { setStatus(await ask<DesktopStatus>({ type: 'desktop.unpair' })) }

  let body
  if (!status) body = <div className="set-row"><Spinner /></div>
  else if (status.paired && status.available) {
    body = (
      <>
        <div className="set-row">
          <span className="set-ico"><Fingerprint size={17} /></span>
          <div className="set-text"><span className="set-title">Connected</span>
            <span className="set-desc">{status.app?.signedIn ? `Unlock with ${UNLOCK_WITH} through ${APP_NAME}.` : `Sign in to ${APP_NAME} to unlock with it.`}</span></div>
        </div>
        <div className="set-row">
          <div className="set-text"><span className="set-title">Lock with the app</span>
            <span className="set-desc">Lock here when {APP_NAME} locks.</span></div>
          <Toggle checked={settings.lockWithApp} onChange={(v) => void set({ lockWithApp: v })} label="Lock with the app" />
        </div>
        <button className="set-row" onClick={() => void disconnect()}>
          <div className="set-text"><span className="set-title">Disconnect</span><span className="set-desc">Unlock with your password only.</span></div>
        </button>
      </>
    )
  } else {
    const waitingForApp = status.permission && !status.available
    body = (
      <div className="set-row" style={{ alignItems: 'flex-start' }}>
        <span className="set-ico"><Laptop size={17} /></span>
        <div className="set-text">
          <span className="set-title">{pairing ? `Confirm ${status.code} in ${APP_NAME}` : `Unlock with ${UNLOCK_WITH}`}</span>
          <span className="set-desc">
            {pairing ? `${APP_NAME} asks to connect ${status.browser}. Check it shows the same code.`
              : waitingForApp ? `Open ${APP_NAME} and turn on Settings ▸ Browser extensions, then try again.`
              : `Connect ${APP_NAME} to unlock here with ${UNLOCK_WITH}, and lock together.`}
          </span>
          {error ? <span className="error-text" role="alert">{error}</span> : null}
        </div>
        {pairing ? <Spinner /> : <button className="btn btn-secondary btn-sm" onClick={connect}>{waitingForApp ? 'Try Again' : 'Connect'}</button>}
      </div>
    )
  }
  return (
    <section className="set-section">
      <div className="set-head"><h2>{APP_NAME}</h2></div>
      <div className="group">{body}</div>
    </section>
  )
}
