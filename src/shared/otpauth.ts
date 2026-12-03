/**
 * One-time-code setup links (otpauth://totp/...) and setup keys. Parsing and code generation are the web app's
 * (lib/items.ts); this adds what a scan needs: the account it names, and a link built from a pasted key.
 */
import { otpauthLabel, parseTotp, totpProblem } from '../../pass-fe/web/src/lib/items'

export interface OtpAccount {
  /** The otpauth:// link to store in the item. */
  uri: string
  issuer: string
  account: string
  digits: number
  period: number
  algorithm: 'SHA1' | 'SHA256' | 'SHA512'
}

export type OtpResult = { ok: true; value: OtpAccount } | { ok: false; error: string }

const fail = (error: string): OtpResult => ({ ok: false, error })

/** A scanned or pasted otpauth:// link, checked. */
export function parseOtpauth(text: string): OtpResult {
  const s = (text ?? '').trim()
  if (!s) return fail('Nothing to read.')
  if (!/^otpauth(-migration)?:\/\//i.test(s)) return fail('This QR code isn’t a one-time-code setup code.')
  const problem = totpProblem(s)
  if (problem) return fail(problem)
  const totp = parseTotp(s)
  if (!totp) return fail('This setup code is missing its secret.')
  const { issuer, account } = otpauthLabel(s)
  return { ok: true, value: { uri: s, issuer, account, digits: totp.digits, period: totp.period, algorithm: totp.algorithm } }
}

/** A setup key typed or pasted from a site ("JBSW Y3DP EHPK 3PXP"), turned into a standard otpauth:// link. */
export function fromSetupKey(key: string, issuer: string, account: string): OtpResult {
  const secret = (key ?? '').toUpperCase().replace(/[\s=-]/g, '')
  if (!secret) return fail('Enter the setup key.')
  if (/^OTPAUTH/i.test(secret)) return parseOtpauth(key)
  if (!/^[A-Z2-7]+$/.test(secret) || !parseTotp(secret)) return fail('A setup key has only the letters A–Z and the digits 2–7.')
  if (secret.length < 16) return fail('That key is too short. Setup keys are usually 16 or 32 characters.')
  const label = encodeURIComponent(issuer ? `${issuer}:${account}` : account || 'Account').replace(/%3A/g, ':')
  const q = new URLSearchParams({ secret })
  if (issuer) q.set('issuer', issuer)
  return parseOtpauth(`otpauth://totp/${label}?${q}`)
}
