import { describe, expect, it } from 'vitest'
import { fromSetupKey, parseOtpauth } from '../src/shared/otpauth'
import { parseTotp, totpCode } from '../pass-fe/web/src/lib/items'

describe('otpauth parsing', () => {
  it('reads issuer, account and parameters', () => {
    const r = parseOtpauth('otpauth://totp/ACME%20Co:jane@example.com?secret=JBSWY3DPEHPK3PXP&issuer=ACME%20Co&digits=8&period=60&algorithm=SHA256')
    expect(r).toMatchObject({ ok: true, value: { issuer: 'ACME Co', account: 'jane@example.com', digits: 8, period: 60, algorithm: 'SHA256' } })
  })

  it('prefers the issuer parameter and falls back to the label', () => {
    expect(parseOtpauth('otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP')).toMatchObject({ ok: true, value: { issuer: 'GitHub', account: 'me' } })
    expect(parseOtpauth('otpauth://totp/me?secret=JBSWY3DPEHPK3PXP')).toMatchObject({ ok: true, value: { issuer: '', account: 'me' } })
  })

  it('rejects what it can’t use', () => {
    expect(parseOtpauth('https://example.com')).toMatchObject({ ok: false })
    expect(parseOtpauth('otpauth://hotp/x?secret=JBSWY3DPEHPK3PXP&counter=1')).toMatchObject({ ok: false, error: expect.stringContaining('HOTP') })
    expect(parseOtpauth('otpauth-migration://offline?data=abc')).toMatchObject({ ok: false, error: expect.stringContaining('Google Authenticator') })
    expect(parseOtpauth('otpauth://totp/x?secret=not!base32')).toMatchObject({ ok: false })
    expect(parseOtpauth('otpauth://totp/x')).toMatchObject({ ok: false })
  })

  it('builds a link from a pasted setup key', () => {
    const r = fromSetupKey('jbsw y3dp ehpk 3pxp', 'Example', 'me@example.com')
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.value.uri).toBe('otpauth://totp/Example:me%40example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example')
    expect(r.value).toMatchObject({ issuer: 'Example', account: 'me@example.com', digits: 6, period: 30 })
    expect(fromSetupKey('abc', '', '')).toMatchObject({ ok: false })
    expect(fromSetupKey('JBSWY3DP!EHPK3PXP', '', '')).toMatchObject({ ok: false })
  })

  it('makes the RFC 6238 test codes', () => {
    // RFC 6238 appendix B, SHA-1 secret "12345678901234567890"
    const t = parseTotp('otpauth://totp/x?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&digits=8')!
    expect(totpCode(t, 59_000)).toBe('94287082')
    expect(totpCode(t, 1111111109_000)).toBe('07081804')
  })
})
