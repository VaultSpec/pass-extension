import { useRef } from 'react'
import { useStore } from '../remoteStore'
import { copyRules, Spinner, ToastProvider } from '../../../pass-fe/web/src/ui/kit'
import { ApproveSignIn, RecoveryKit, SignIn, Unlock, VerifyCode } from '../../../pass-fe/web/src/screens/Auth'
import { Home } from './Home'
import { DesktopUnlock } from './Desktop'

/** Sign-in and unlock are the web app's own screens; once unlocked, the popup's list. */
export function App() {
  const store = useStore()
  const phase = store.phase
  copyRules.clearAfter = store.rules.clearClipboard
  // Whether the popup opened locked: only then is Touch ID asked for without a click
  const openedLocked = useRef<boolean | null>(null)
  if (store.loaded && openedLocked.current === null) openedLocked.current = phase.name === 'unlock'
  let screen
  if (!store.loaded) screen = <div className="pop-loading"><Spinner /></div>
  else switch (phase.name) {
    case 'signIn': screen = <SignIn />; break
    case 'verify': screen = <VerifyCode email={phase.email} totp={phase.totp} />; break
    case 'approve': screen = <ApproveSignIn email={phase.email} number={phase.number} requestId={phase.requestId} expiresAt={phase.expiresAt} />; break
    case 'recoveryKit': screen = <RecoveryKit recoveryKey={phase.recoveryKey} kind={phase.kind} />; break
    case 'unlock':
      // The desktop app's Touch ID unlock sits above the web app's password screen
      screen = (
        <div className="pop-unlock">
          <DesktopUnlock auto={!!openedLocked.current} />
          <Unlock key={`${phase.mode}${phase.previous}`} mode={phase.mode} previous={phase.previous} />
        </div>
      )
      break
    case 'unlocked': screen = <Home />; break
  }
  return <ToastProvider>{screen}</ToastProvider>
}
