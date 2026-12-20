import { useState } from 'react'
import { ArrowLeft, ExternalLink, LogOut, Settings as Gear } from 'lucide-react'
import { Confirm, IconButton, Toggle } from '../../../pass-fe/web/src/ui/kit'
import { useStore } from '../remoteStore'
import { ext } from '../../shared/ext'
import { AUTO_LOCK_CHOICES } from '../../shared/settings'
import { lockAfter } from '../../../pass-fe/web/src/lib/recovery'
import type { AutofillMode, Settings, SettingsPatch } from '../../shared/settings'
import { applyTheme, ask } from '../theme'
import type { PopupContext } from './Home'
import { DesktopSection } from './Desktop'

const THEMES: [Settings['theme'], string][] = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]

/** The choices an organisation's policy leaves, and its own time. */
const lockChoices = (most: number | null): [number, string][] => most == null ? AUTO_LOCK_CHOICES
  : [...AUTO_LOCK_CHOICES.filter(([v]) => v > 0 && v < most), AUTO_LOCK_CHOICES.find(([v]) => v === most) ?? [most, `${most} min`]]

export function SettingsView({ ctx, onChanged, onBack }: { ctx: PopupContext | null; onChanged: () => void; onBack: () => void }) {
  const store = useStore()
  const [signingOut, setSigningOut] = useState(false)
  const s = ctx?.settings, most = store.rules.autoLock
  const set = async (patch: SettingsPatch) => { await ask({ type: 'settings.set', patch }).catch(() => {}); onChanged() }
  const inline = (on: boolean) => {
    if (on && !ctx?.allSites) {
      // The permission prompt needs the click, so ask before anything is awaited
      void ext.permissions.request({ origins: ['<all_urls>'] }).then((granted) => set({ inlineMenu: granted }))
    } else void set({ inlineMenu: on })
  }
  /** Fill on click and on page load work in the page, so they need access to all sites, as the in-field menu does. */
  const mode = (m: AutofillMode) => {
    if (m !== 'suggest' && !ctx?.allSites) {
      void ext.permissions.request({ origins: ['<all_urls>'] }).then((granted) => { if (granted) void set({ inlineMenu: true, autofill: { mode: m } }) })
    } else void set({ autofill: { mode: m } })
  }
  if (!s) return null
  const inPage = s.inlineMenu && ctx.allSites
  return (
    <>
      <div className="pop-head">
        <IconButton label="Back" onClick={onBack}><ArrowLeft size={19} /></IconButton>
        <div className="grow" style={{ fontWeight: 700 }}>Settings</div>
      </div>
      <div className="pop-scroll pad stack" style={{ gap: 18 }}>
        <section className="set-section">
          <div className="group">
            <div className="set-row">
              <div className="set-text"><span className="set-title">Appearance</span></div>
              <div className="segmented" role="group" aria-label="Appearance">
                {THEMES.map(([value, label]) => (
                  <button key={value} type="button" aria-pressed={s.theme === value}
                    onClick={() => { void applyTheme(value); void set({ theme: value }) }}>{label}</button>
                ))}
              </div>
            </div>
          </div>
        </section>
        <section className="set-section">
          <div className="set-head"><h2>AutoFill</h2></div>
          <div className="group">
            <div className="set-row">
              <div className="set-text"><span className="set-title">Show in sign-in fields</span>
                <span className="set-desc">{ctx.allSites ? 'The VaultSpec icon and your logins appear in sign-in, sign-up and code fields, and your cards, identities, Aadhaar and PAN in checkout and address forms.' : 'Needs access to all sites. Without it, fill from this window.'}</span></div>
              <Toggle checked={s.inlineMenu && ctx.allSites} onChange={inline} label="Show in sign-in fields" />
            </div>
          </div>
          {inPage ? (
            <>
              <div className="group" role="radiogroup" aria-label="How AutoFill starts">
                {MODES.map(([m, title, desc]) => (
                  <button key={m} type="button" className="pick" role="radio" aria-checked={s.autofill.mode === m} aria-pressed={s.autofill.mode === m}
                    onClick={() => mode(m)} style={{ alignItems: 'flex-start', padding: '10px 12px' }}>
                    <span className="radio" style={{ marginTop: 2 }} />
                    <span className="grow" style={{ minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 600, fontSize: 13.5 }}>{title}</span>
                      <span className="muted" style={{ display: 'block', fontSize: 12, lineHeight: 1.4 }}>{desc}</span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="group">
                <div className="set-row">
                  <div className="set-text"><span className="set-title">Show the menu on focus</span>
                    <span className="set-desc">When you Tab into a sign-in field, not only when you click it.</span></div>
                  <Toggle checked={s.autofill.openOnFocus} onChange={(v) => void set({ autofill: { openOnFocus: v } })} label="Show the menu on focus" />
                </div>
                <div className="set-row">
                  <div className="set-text"><span className="set-title">Fill the code step</span>
                    <span className="set-desc">After filling a login with a one-time code, fill the code when the site asks for it.</span></div>
                  <Toggle checked={s.autofill.fillCodeStep} onChange={(v) => void set({ autofill: { fillCodeStep: v } })} label="Fill the code step" />
                </div>
                <div className="set-row">
                  <div className="set-text"><span className="set-title">Sign in after filling</span>
                    <span className="set-desc">Press the sign-in button for you after a login or code is filled.</span></div>
                  <Toggle checked={s.autofill.submitAfterFill} onChange={(v) => void set({ autofill: { submitAfterFill: v } })} label="Sign in after filling" />
                </div>
              </div>
            </>
          ) : null}
          <div className="group">
            <div className="set-row">
              <div className="set-text"><span className="set-title">Offer to save logins</span>
                <span className="set-desc">After you sign in or sign up with a password VaultSpec Pass doesn’t have.</span></div>
              <Toggle checked={s.offerToSave} onChange={(v) => void set({ offerToSave: v })} label="Offer to save logins" />
            </div>
            {ctx.allSites ? (
              <div className="set-row">
                <div className="set-text"><span className="set-title">Passkeys</span>
                  <span className="set-desc">Save passkeys in VaultSpec Pass and sign in with them on websites. They work on your phone and computer too.</span></div>
                <Toggle checked={s.passkeys} onChange={(v) => void set({ passkeys: v })} label="Passkeys" />
              </div>
            ) : null}
            {s.neverSave.length ? (
              <div className="set-row">
                <div className="set-text"><span className="set-title">Never save on</span><span className="set-desc">{s.neverSave.join(', ')}</span></div>
                <button className="btn btn-secondary btn-sm" onClick={() => void set({ neverSave: [] })}>Clear</button>
              </div>
            ) : null}
          </div>
        </section>
        <section className="set-section">
          <div className="set-head"><h2>Security</h2></div>
          <div className="group">
            <div className="set-row">
              <div className="set-text"><span className="set-title">Lock after</span><span className="set-desc">{most == null ? 'Without use.' : `Without use. Your organisation asks for ${most} minute${most === 1 ? '' : 's'} at most.`} The vault always locks when the browser closes.</span></div>
              <select className="select set-select" value={lockAfter(s.autoLock, most)} onChange={(e) => void set({ autoLock: Number(e.target.value) })} aria-label="Lock after">
                {lockChoices(most).map(([v, label]) => <option key={v} value={v}>{label}</option>)}
              </select>
            </div>
          </div>
        </section>
        <DesktopSection settings={s} set={set} />
        <section className="set-section">
          <div className="set-head"><h2>Account</h2><p>{store.email}</p></div>
          <div className="group">
            <a className="set-row" href={`${WEB_APP}/#/settings`} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>
              <span className="set-ico"><Gear size={17} /></span>
              <div className="set-text"><span className="set-title">Account settings</span><span className="set-desc">Password, two-factor, vaults, devices, import and export, on the web</span></div>
              <ExternalLink size={16} className="set-chevron" />
            </a>
            <a className="set-row" href={WEB_APP} target="_blank" rel="noreferrer" style={{ color: 'inherit', textDecoration: 'none' }}>
              <span className="set-ico"><ExternalLink size={17} /></span>
              <div className="set-text"><span className="set-title">Open full page</span><span className="set-desc">VaultSpec Pass on the web</span></div>
              <ExternalLink size={16} className="set-chevron" />
            </a>
            <button className="set-row danger" onClick={() => setSigningOut(true)}>
              <span className="set-ico"><LogOut size={17} /></span>
              <div className="set-text"><span className="set-title">Sign out</span><span className="set-desc">Removes your account from this browser.</span></div>
            </button>
          </div>
        </section>
      </div>
      {signingOut ? <Confirm title="Sign out?" action="Sign Out" danger onClose={() => setSigningOut(false)}
        message="You’ll need your password and a code from your email or authenticator app to sign in again."
        onConfirm={() => store.signOut()} /> : null}
    </>
  )
}

export const WEB_APP = 'https://pass.vaultspec.me'

const MODES: [AutofillMode, string, string][] = [
  ['suggest', 'Show suggestions', 'Click or Tab into a sign-in field to see your logins for the site, then pick one.'],
  ['click', 'Fill on click', 'Clicking a sign-in field fills it when one login matches the site. With more, you pick.'],
  ['pageLoad', 'Fill when the page loads', 'Sign-in forms are filled as soon as they appear when one login matches. Only on secure pages, never inside another site.'],
]
