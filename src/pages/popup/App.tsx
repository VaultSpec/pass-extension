import { useStore } from '../remoteStore'
import { Spinner, ToastProvider } from '../../../pass-fe/web/src/ui/kit'
import { ApproveSignIn, RecoveryKit, SignIn, Unlock, VerifyCode } from '../../../pass-fe/web/src/screens/Auth'
import { Home } from './Home'

/** Sign-in and unlock are the web app's own screens; once unlocked, the popup's list. */
export function App() {
  const store = useStore()
  const phase = store.phase
  let screen
  if (!store.loaded) screen = <div className="pop-loading"><Spinner /></div>
  else switch (phase.name) {
    case 'signIn': screen = <SignIn />; break
    case 'verify': screen = <VerifyCode email={phase.email} totp={phase.totp} />; break
    case 'approve': screen = <ApproveSignIn email={phase.email} number={phase.number} requestId={phase.requestId} expiresAt={phase.expiresAt} />; break
    case 'recoveryKit': screen = <RecoveryKit recoveryKey={phase.recoveryKey} />; break
    case 'unlock': screen = <Unlock key={`${phase.mode}${phase.previous}`} mode={phase.mode} previous={phase.previous} />; break
    case 'unlocked': screen = <Home />; break
  }
  return <ToastProvider>{screen}</ToastProvider>
}
