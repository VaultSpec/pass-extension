/**
 * Passkeys as VaultSpec Pass makes and uses them (protocol.md §6, Passkeys; vectors: `passkeys` in test-vectors.json).
 * ES256 only (ECDSA P-256 with SHA-256, through WebCrypto). Attestation is always "none" and the counter always 0.
 */

export const AAGUID = hex('4ae848f4c6454695beb791d35893e63e')
/** User present, user verified, backup eligible, backed up. */
export const ASSERTION_FLAGS = 0x1d
/** The same, plus attested credential data. */
export const REGISTRATION_FLAGS = 0x5d
export const ES256 = -7

// ─── Bytes ──────────────────────────────────────────────────────────────────

export function hex(s: string): Uint8Array {
  const out = new Uint8Array(s.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16)
  return out
}
export const toHex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

export function b64url(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
export function unb64url(text: string): Uint8Array {
  const s = text.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(s + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0))
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}

const buf = (b: Uint8Array) => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
export const sha256 = async (data: Uint8Array) => new Uint8Array(await crypto.subtle.digest('SHA-256', buf(data)))

// ─── CBOR (the subset WebAuthn needs, CTAP2 canonical) ──────────────────────

type Cbor = number | string | Uint8Array | Cbor[] | Map<Cbor, Cbor> | { [k: string]: Cbor }

function head(major: number, n: number): Uint8Array {
  const m = major << 5
  if (n < 24) return Uint8Array.of(m | n)
  if (n < 0x100) return Uint8Array.of(m | 24, n)
  if (n < 0x10000) return Uint8Array.of(m | 25, n >> 8, n & 0xff)
  return Uint8Array.of(m | 26, (n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff)
}

export function cbor(value: Cbor): Uint8Array {
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value)
  if (typeof value === 'string') { const b = new TextEncoder().encode(value); return concat(head(3, b.length), b) }
  if (value instanceof Uint8Array) return concat(head(2, value.length), value)
  if (Array.isArray(value)) return concat(head(4, value.length), ...value.map(cbor))
  const entries = value instanceof Map ? [...value.entries()] : Object.entries(value)
  const pairs = entries.map(([k, v]) => [cbor(k), cbor(v)] as const).sort(([a], [b]) => {
    if (a.length !== b.length) return a.length - b.length
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i]
    return 0
  })
  return concat(head(5, pairs.length), ...pairs.flat())
}

// ─── Keys ───────────────────────────────────────────────────────────────────

/** A new passkey: its PKCS#8 private key and public point. */
export async function newKey(): Promise<{ pkcs8: Uint8Array; x: Uint8Array; y: Uint8Array }> {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
  const pkcs8 = new Uint8Array(await crypto.subtle.exportKey('pkcs8', pair.privateKey))
  const raw = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))
  return { pkcs8, x: raw.slice(1, 33), y: raw.slice(33, 65) }
}

/** COSE_Key: {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}. */
export const coseKey = (x: Uint8Array, y: Uint8Array) => cbor(new Map<Cbor, Cbor>([[1, 2], [3, ES256], [-1, 1], [-2, x], [-3, y]]))

/** SubjectPublicKeyInfo DER, the registration response's getPublicKey(). */
export const spki = (x: Uint8Array, y: Uint8Array) => concat(hex('3059301306072a8648ce3d020106082a8648ce3d030107034200'), Uint8Array.of(4), x, y)

// ─── Registration and assertion ─────────────────────────────────────────────

export async function registrationAuthData(rpId: string, credentialId: Uint8Array, x: Uint8Array, y: Uint8Array) {
  return concat(await sha256(new TextEncoder().encode(rpId)), Uint8Array.of(REGISTRATION_FLAGS, 0, 0, 0, 0), AAGUID,
    Uint8Array.of(credentialId.length >> 8, credentialId.length & 0xff), credentialId, coseKey(x, y))
}

export const attestationObject = (authData: Uint8Array) => cbor({ fmt: 'none', attStmt: {}, authData })

export async function assertionAuthData(rpId: string) {
  return concat(await sha256(new TextEncoder().encode(rpId)), Uint8Array.of(ASSERTION_FLAGS, 0, 0, 0, 0))
}

/** DER ECDSA signature over authData ‖ clientDataHash. */
export async function sign(pkcs8: Uint8Array, authData: Uint8Array, clientDataHash: Uint8Array): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('pkcs8', buf(pkcs8), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, buf(concat(authData, clientDataHash))))
  return derSignature(raw)
}

/** WebCrypto's r ‖ s as the DER SEQUENCE WebAuthn expects. */
export function derSignature(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array) => {
    let i = 0
    while (i < b.length - 1 && b[i] === 0) i++
    const v = b.slice(i)
    return v[0] & 0x80 ? concat(Uint8Array.of(0x02, v.length + 1, 0), v) : concat(Uint8Array.of(0x02, v.length), v)
  }
  const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)))
  return concat(Uint8Array.of(0x30, body.length), body)
}

/** clientDataJSON as browsers write it: type, challenge, origin, crossOrigin. */
export function clientDataJSON(type: 'webauthn.create' | 'webauthn.get', challenge: string, origin: string, crossOrigin = false) {
  return new TextEncoder().encode(JSON.stringify({ type, challenge, origin, crossOrigin }))
}
