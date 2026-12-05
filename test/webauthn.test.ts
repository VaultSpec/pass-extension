import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  assertionAuthData, attestationObject, cbor, clientDataJSON, coseKey, derSignature, hex, newKey, registrationAuthData, sign, spki, toHex, unb64url,
} from '../src/shared/webauthn'

const vectors = JSON.parse(readFileSync(new URL('../pass-fe/spec/test-vectors.json', import.meta.url), 'utf8')).passkeys as {
  cbor: { value: never; cbor: string }[]
  vectors: { rp_id: string; credential_id: string; private_key: string; public_x: string; public_y: string; cose_public_key: string
    spki_public_key: string; registration_auth_data: string; attestation_object: string; client_data_hash: string; assertion_auth_data: string; signature: string }[]
}

async function verify(x: Uint8Array, y: Uint8Array, data: Uint8Array, der: Uint8Array) {
  // DER → r ‖ s
  const r = der.slice(4, 4 + der[3]), s = der.slice(6 + der[3])
  const fix = (n: Uint8Array) => { const t = n.slice(n.length - 32); const out = new Uint8Array(32); out.set(t, 32 - t.length); return out }
  const raw = new Uint8Array([...fix(r), ...fix(s)])
  const key = await crypto.subtle.importKey('spki', spki(x, y) as Uint8Array<ArrayBuffer>, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, raw, data as Uint8Array<ArrayBuffer>)
}

describe('passkeys (protocol vectors)', () => {
  it('encodes CBOR canonically', () => {
    for (const v of vectors.cbor) expect(toHex(cbor(v.value))).toBe(v.cbor)
  })

  for (const v of vectors.vectors) {
    it(`builds the same data for ${v.rp_id}`, async () => {
      const x = hex(v.public_x), y = hex(v.public_y)
      expect(toHex(coseKey(x, y))).toBe(v.cose_public_key)
      expect(toHex(spki(x, y))).toBe(v.spki_public_key)
      const reg = await registrationAuthData(v.rp_id, unb64url(v.credential_id), x, y)
      expect(toHex(reg)).toBe(v.registration_auth_data)
      expect(toHex(attestationObject(reg))).toBe(v.attestation_object)
      const auth = await assertionAuthData(v.rp_id)
      expect(toHex(auth)).toBe(v.assertion_auth_data)
      // ECDSA signatures are randomised: check ours verifies, and the reference one does too
      const hash = hex(v.client_data_hash)
      const sig = await sign(unb64url(v.private_key), auth, hash)
      expect(await verify(x, y, new Uint8Array([...auth, ...hash]), sig)).toBe(true)
      expect(await verify(x, y, new Uint8Array([...auth, ...hash]), hex(v.signature))).toBe(true)
    })
  }

  it('makes keys that sign', async () => {
    const k = await newKey()
    const auth = await assertionAuthData('example.com')
    const hash = new Uint8Array(32).fill(7)
    expect(await verify(k.x, k.y, new Uint8Array([...auth, ...hash]), await sign(k.pkcs8, auth, hash))).toBe(true)
  })

  it('DER-encodes signatures with high bits and leading zeros', () => {
    const raw = new Uint8Array(64); raw[0] = 0x80; raw[32] = 0; raw[33] = 1
    const der = derSignature(raw)
    expect(der[0]).toBe(0x30)
    expect(der[3]).toBe(33) // r padded with 0x00
    expect(der[4]).toBe(0)
    expect(der[5 + 32 + 1]).toBe(31) // s with its leading zero dropped
  })

  it('writes clientDataJSON in browser order', () => {
    expect(new TextDecoder().decode(clientDataJSON('webauthn.get', 'abc', 'https://example.com')))
      .toBe('{"type":"webauthn.get","challenge":"abc","origin":"https://example.com","crossOrigin":false}')
  })
})
