/** Pieces shared by the popup and the prompt framed into pages. */
import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { formatCode, parseTotp, totpCode, totpRemaining } from '../../pass-fe/web/src/lib/items'
import type { Payload } from '../../pass-fe/web/src/lib/items'
import { ItemIcon } from '../../pass-fe/web/src/ui/itemIcons'
import type { OtpAccount } from '../shared/otpauth'

export interface LoginChoice { id: string; title: string; username: string; hasTotp: boolean; icon: Payload; note?: string }

/** The account a QR code sets up, with its current code so the user can see it works. */
export function OtpCard({ account }: { account: OtpAccount }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])
  const totp = parseTotp(account.uri)
  return (
    <div className="otp-card">
      <ItemIcon payload={{ type: 'one_time_code', title: account.issuer }} size={34} />
      <div className="grow" style={{ minWidth: 0 }}>
        <div className="truncate" style={{ fontWeight: 650 }}>{account.issuer || 'One-time code'}</div>
        <div className="muted small truncate">{account.account || 'No account name'}</div>
      </div>
      {totp ? (
        <div style={{ textAlign: 'right' }}>
          <div className="code">{formatCode(totpCode(totp, now))}</div>
          <div className="faint tiny">{totpRemaining(totp, now)}s</div>
        </div>
      ) : null}
    </div>
  )
}

/** Where a scanned code goes: one of the site's logins, or a new login (`null`). */
export function TargetPicker({ logins, value, onChange, newLabel }: { logins: LoginChoice[]; value: string | null; onChange: (id: string | null) => void; newLabel: string }) {
  return (
    <div className="group" role="radiogroup">
      {logins.map((l) => (
        <button key={l.id} type="button" className="pick" role="radio" aria-checked={value === l.id} aria-pressed={value === l.id} onClick={() => onChange(l.id)}>
          <span className="radio" />
          <ItemIcon payload={l.icon} size={26} />
          <span className="grow" style={{ minWidth: 0 }}>
            <span className="truncate" style={{ display: 'block', fontWeight: 600, fontSize: 13.5 }}>{l.title}</span>
            <span className="muted truncate" style={{ display: 'block', fontSize: 12 }}>{[l.username, l.note ?? (l.hasTotp ? 'has a code' : '')].filter(Boolean).join(' · ') || ' '}</span>
          </span>
        </button>
      ))}
      <button type="button" className="pick" role="radio" aria-checked={value === null} aria-pressed={value === null} onClick={() => onChange(null)}>
        <span className="radio" />
        <span className="disc" style={{ width: 26, height: 26 }}><Plus size={14} /></span>
        <span className="grow" style={{ fontWeight: 600, fontSize: 13.5 }}>{newLabel}</span>
      </button>
    </div>
  )
}
