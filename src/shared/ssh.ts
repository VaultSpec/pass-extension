// A copy of pass-fe's web/src/crypto/ssh.ts, until this extension's pass-fe pin moves past it; then import that instead.
//
// SSH keys in the browser: making new key pairs in OpenSSH's own format, and reading pasted keys enough to show their
// public key, type and fingerprint. Same format and checks as PassCore's SSHKeys.swift, so a key made here reads the
// same in ssh-keygen and in the Apple apps. Private keys never leave the item they're saved in.
import { ed25519 } from '@noble/curves/ed25519.js'
import { p256, p384, p521 } from '@noble/curves/nist.js'
import { sha256 } from '@noble/hashes/sha2.js'

export type SSHAlgorithm = 'ed25519' | 'ecdsa-p256' | 'ecdsa-p384' | 'ecdsa-p521' | 'rsa-2048' | 'rsa-3072' | 'rsa-4096'
export type SSHFamily = 'Ed25519' | 'ECDSA' | 'RSA'

export const SSH_FAMILIES: { family: SSHFamily; sizes: { algorithm: SSHAlgorithm; size: string }[]; preferred: SSHAlgorithm }[] = [
  { family: 'Ed25519', sizes: [{ algorithm: 'ed25519', size: '256' }], preferred: 'ed25519' },
  { family: 'ECDSA', preferred: 'ecdsa-p256', sizes: [
    { algorithm: 'ecdsa-p256', size: 'P-256' }, { algorithm: 'ecdsa-p384', size: 'P-384' }, { algorithm: 'ecdsa-p521', size: 'P-521' }] },
  { family: 'RSA', preferred: 'rsa-4096', sizes: [
    { algorithm: 'rsa-2048', size: '2048' }, { algorithm: 'rsa-3072', size: '3072' }, { algorithm: 'rsa-4096', size: '4096' }] },
]

export const familyOf = (a: SSHAlgorithm): SSHFamily => a === 'ed25519' ? 'Ed25519' : a.startsWith('ecdsa') ? 'ECDSA' : 'RSA'

/** One line on when to pick each key type (the same words as the Apple apps). */
export const SSH_HINTS: Record<SSHAlgorithm, string> = {
  'ed25519': 'Recommended. Short, fast and supported by GitHub, GitLab and OpenSSH 6.5 or later.',
  'ecdsa-p256': 'For servers and security policies that require NIST curves (FIPS). P-256 is the most widely supported.',
  'ecdsa-p384': 'For policies that require a stronger NIST curve, such as CNSA. Supported by GitHub, GitLab and OpenSSH.',
  'ecdsa-p521': "The strongest NIST curve. Some services, including AWS, don't accept it.",
  'rsa-2048': 'For old servers and devices only. Prefer 3072 or 4096 where you can.',
  'rsa-3072': "OpenSSH's default RSA size. For servers that don't accept Ed25519.",
  'rsa-4096': "For older servers and devices that don't accept Ed25519.",
}

export const SSH_ERRORS = {
  notAKey: "That isn't a private key. Paste the whole file, including the BEGIN and END lines.",
  damaged: 'This key is damaged or incomplete.',
  multipleKeys: "Files with more than one key aren't supported.",
  putty: "PuTTY keys can't be read. Convert it first: puttygen key.ppk -O private-openssh -o key",
  generation: "Couldn't generate the key.",
} as const

export class SSHKeyError extends Error {}

export interface SSHKeyPair { privateKey: string; publicKey: string; fingerprint: string; keyType: string }
/** What a pasted private key says about itself. `publicKey` is null when the format doesn't include it. */
export interface ParsedSSHKey { keyType: string | null; bits: number | null; encrypted: boolean; publicKey: string | null }

const enc = new TextEncoder()
const dec = new TextDecoder()
const MAGIC = enc.encode('openssh-key-v1\0')
const BEGIN = '-----BEGIN OPENSSH PRIVATE KEY-----'
const END = '-----END OPENSSH PRIVATE KEY-----'

// MARK: Wire format

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const uint32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0); return b }
const str = (v: Uint8Array | string) => { const b = typeof v === 'string' ? enc.encode(v) : v; return concat(uint32(b.length), b) }
/** An SSH mpint: big-endian, no extra leading zeros, and a zero byte in front when the top bit is set. */
const mpint = (n: Uint8Array) => {
  let i = 0
  while (i < n.length && n[i] === 0) i++
  const digits = n.subarray(i)
  return str(digits.length && digits[0] & 0x80 ? concat(new Uint8Array([0]), digits) : digits)
}
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i])

class Reader {
  private at = 0
  constructor(private readonly data: Uint8Array) {}
  take(n: number) {
    if (n < 0 || this.at + n > this.data.length) throw new SSHKeyError(SSH_ERRORS.damaged)
    const out = this.data.subarray(this.at, this.at + n)
    this.at += n
    return out
  }
  uint32() { return new DataView(this.take(4).slice().buffer).getUint32(0) }
  string() { return this.take(this.uint32()) }
}

const b64 = (bytes: Uint8Array) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return btoa(s) }
const unb64 = (text: string) => {
  const bin = atob(text)
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}
const unb64url = (text: string) => unb64(text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - text.length % 4) % 4))

const typeOf = (blob: Uint8Array) => dec.decode(new Reader(blob).string())

function bitsOf(blob: Uint8Array): number | null {
  try {
    const r = new Reader(blob)
    const type = dec.decode(r.string())
    if (type === 'ssh-ed25519') return 256
    if (type === 'ssh-rsa') {
      r.string()
      const n = r.string()
      let i = 0
      while (i < n.length && n[i] === 0) i++
      if (i === n.length) return 0
      return (n.length - i - 1) * 8 + (32 - Math.clz32(n[i]))
    }
    if (type.startsWith('ecdsa-sha2-nistp')) return Number(type.slice('ecdsa-sha2-nistp'.length)) || null
    return null
  } catch { return null }
}

const publicLine = (blob: Uint8Array, comment = '') => `${typeOf(blob)} ${b64(blob)}${comment ? ` ${comment}` : ''}`

function wrap(text: string, width: number) {
  const lines: string[] = []
  for (let i = 0; i < text.length; i += width) lines.push(text.slice(i, i + width))
  return lines
}

// MARK: Generating

function pair(blob: Uint8Array, fields: Uint8Array, comment: string): SSHKeyPair {
  const check = uint32(crypto.getRandomValues(new Uint32Array(1))[0])
  let section = concat(check, check, fields, str(comment))
  const pad = (8 - section.length % 8) % 8
  if (pad) section = concat(section, Uint8Array.from({ length: pad }, (_, i) => i + 1))
  const body = concat(MAGIC, str('none'), str('none'), str(new Uint8Array()), uint32(1), str(blob), str(section))
  return {
    privateKey: [BEGIN, ...wrap(b64(body), 70), END].join('\n') + '\n',
    publicKey: publicLine(blob, comment),
    fingerprint: fingerprintOfBlob(blob),
    keyType: typeOf(blob),
  }
}

const CURVES = { 'ecdsa-p256': ['nistp256', p256], 'ecdsa-p384': ['nistp384', p384], 'ecdsa-p521': ['nistp521', p521] } as const

/** A new random key in OpenSSH's format. RSA takes a moment; the rest are instant. */
export async function generateSSHKey(algorithm: SSHAlgorithm, comment: string): Promise<SSHKeyPair> {
  try {
    if (algorithm === 'ed25519') {
      const seed = ed25519.utils.randomSecretKey()
      const pub = ed25519.getPublicKey(seed)
      const blob = concat(str('ssh-ed25519'), str(pub))
      return pair(blob, concat(blob, str(concat(seed, pub))), comment)
    }
    if (algorithm in CURVES) {
      const [curve, impl] = CURVES[algorithm as keyof typeof CURVES]
      const scalar = impl.utils.randomSecretKey()
      const blob = concat(str(`ecdsa-sha2-${curve}`), str(curve), str(impl.getPublicKey(scalar, false)))
      return pair(blob, concat(blob, mpint(scalar)), comment)
    }
    const modulusLength = Number(algorithm.slice('rsa-'.length))
    const key = await crypto.subtle.generateKey(
      { name: 'RSASSA-PKCS1-v1_5', modulusLength, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify'])
    const jwk = await crypto.subtle.exportKey('jwk', key.privateKey)
    const [n, e, d, p, q, qi] = [jwk.n, jwk.e, jwk.d, jwk.p, jwk.q, jwk.qi].map((v) => unb64url(v ?? ''))
    const blob = concat(str('ssh-rsa'), mpint(e), mpint(n))
    // OpenSSH's order: n, e, d, iqmp (q⁻¹ mod p, the JWK's qi), p, q
    return pair(blob, concat(str('ssh-rsa'), ...[n, e, d, qi, p, q].map(mpint)), comment)
  } catch {
    throw new SSHKeyError(SSH_ERRORS.generation)
  }
}

// MARK: Reading

/**
 * Restores the line breaks of a key pasted on one line, so it reads and exports like the original file. Text that
 * already has line breaks, or isn't a key, comes back unchanged.
 */
export function normalizeSSHKey(text: string): string {
  const stripped = text.trim()
  const parts = stripped.split('-----')
  if (/[\r\n]/.test(stripped) || !stripped.startsWith('-----BEGIN ') || parts.length !== 5) return text
  const tokens = parts[2].split(/\s+/).filter(Boolean)
  const headers: string[] = []
  while (tokens.length >= 2 && tokens[0].endsWith(':')) headers.push(`${tokens.shift()} ${tokens.shift()}`)
  const width = parts[1] === 'BEGIN OPENSSH PRIVATE KEY' ? 70 : 64
  return [`-----${parts[1]}-----`, ...headers, ...(headers.length ? [''] : []), ...wrap(tokens.join(''), width), `-----${parts[3]}-----`]
    .join('\n') + '\n'
}

function pemBody(text: string, label: string): { der: Uint8Array; headers: string[] } {
  const begin = `-----BEGIN ${label}-----`, end = `-----END ${label}-----`
  const start = text.indexOf(begin), stop = text.indexOf(end)
  if (start < 0 || stop < start) throw new SSHKeyError(SSH_ERRORS.notAKey)
  const lines = text.slice(start + begin.length, stop).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const headers = lines.filter((l) => l.includes(':'))
  try { return { der: unb64(lines.filter((l) => !l.includes(':')).join('')), headers } } catch { throw new SSHKeyError(SSH_ERRORS.damaged) }
}

function parseOpenSSH(data: Uint8Array): ParsedSSHKey {
  const r = new Reader(data)
  if (!equal(r.take(MAGIC.length), MAGIC)) throw new SSHKeyError(SSH_ERRORS.damaged)
  const cipher = dec.decode(r.string())
  r.string(); r.string()
  if (r.uint32() !== 1) throw new SSHKeyError(SSH_ERRORS.multipleKeys)
  const blob = r.string()
  const type = typeOf(blob)
  const section = r.string()
  if (cipher !== 'none') return { keyType: type, bits: bitsOf(blob), encrypted: true, publicKey: publicLine(blob) }
  const p = new Reader(section)
  if (p.uint32() !== p.uint32() || dec.decode(p.string()) !== type) throw new SSHKeyError(SSH_ERRORS.damaged)
  if (type === 'ssh-ed25519') {
    const pub = p.string(), secret = p.string()
    if (secret.length !== 64 || !equal(secret.subarray(32), pub) || !equal(concat(str('ssh-ed25519'), str(pub)), blob)
      || !equal(ed25519.getPublicKey(secret.subarray(0, 32)), pub)) throw new SSHKeyError(SSH_ERRORS.damaged)
  } else if (type === 'ssh-rsa') {
    const n = p.string(), e = p.string()
    for (let i = 0; i < 4; i++) p.string()
    if (!equal(concat(str('ssh-rsa'), str(e), str(n)), blob)) throw new SSHKeyError(SSH_ERRORS.damaged)
  } else if (type.startsWith('ecdsa-sha2-')) {
    const curve = p.string(), point = p.string()
    p.string()
    if (!equal(concat(str(type), str(curve), str(point)), blob)) throw new SSHKeyError(SSH_ERRORS.damaged)
  } else {
    return { keyType: type, bits: bitsOf(blob), encrypted: false, publicKey: publicLine(blob) }
  }
  return { keyType: type, bits: bitsOf(blob), encrypted: false, publicKey: publicLine(blob, dec.decode(p.string())) }
}

/** Reads a pasted private key; throws SSHKeyError for anything that isn't a whole, readable key. */
export function parseSSHKey(text: string): ParsedSSHKey {
  const trimmed = normalizeSSHKey(text).trim()
  if (trimmed.startsWith('PuTTY-User-Key-File')) throw new SSHKeyError(SSH_ERRORS.putty)
  if (trimmed.includes(BEGIN)) {
    try { return parseOpenSSH(pemBody(trimmed, 'OPENSSH PRIVATE KEY').der) } catch (e) {
      throw e instanceof SSHKeyError ? e : new SSHKeyError(SSH_ERRORS.damaged)
    }
  }
  // Older PEM files: the type is known, but the public key isn't read here, so the user pastes it alongside
  for (const label of ['RSA PRIVATE KEY', 'EC PRIVATE KEY', 'ENCRYPTED PRIVATE KEY', 'PRIVATE KEY']) {
    if (!trimmed.includes(`-----BEGIN ${label}-----`)) continue
    const { headers } = pemBody(trimmed, label)
    const encrypted = label === 'ENCRYPTED PRIVATE KEY' || headers.some((h) => h.startsWith('Proc-Type:') && h.includes('ENCRYPTED'))
    const keyType = label === 'RSA PRIVATE KEY' ? 'ssh-rsa' : label === 'EC PRIVATE KEY' ? 'ecdsa' : null
    return { keyType, bits: null, encrypted, publicKey: null }
  }
  throw new SSHKeyError(SSH_ERRORS.notAKey)
}

/** The binary key in an authorized_keys line ("ssh-ed25519 AAAA… comment"), or null if it isn't one. */
export function publicBlob(line: string): Uint8Array | null {
  const parts = line.trim().split(/\s+/)
  if (parts.length < 2) return null
  try {
    const blob = unb64(parts[1])
    return typeOf(blob) === parts[0] ? blob : null
  } catch { return null }
}

const fingerprintOfBlob = (blob: Uint8Array) => 'SHA256:' + b64(sha256(blob)).replace(/=+$/, '')

/** "SHA256:…" as `ssh-keygen -l` prints it. */
export function sshFingerprint(publicKey: string): string | null {
  const blob = publicBlob(publicKey)
  return blob ? fingerprintOfBlob(blob) : null
}

/** The SSH type name of an authorized_keys line ("ssh-ed25519"), or null. */
export const sshKeyType = (publicKey: string) => { const b = publicBlob(publicKey); return b ? typeOf(b) : null }

/** "Ed25519", "RSA 4096", "ECDSA P-256": for display. */
export function describeSSHKey(keyType: string | null, bits: number | null): string | null {
  if (!keyType) return null
  if (keyType === 'ssh-ed25519') return 'Ed25519'
  if (keyType === 'ssh-rsa') return bits ? `RSA ${bits}` : 'RSA'
  if (keyType.startsWith('ecdsa-sha2-nistp')) return `ECDSA P-${keyType.slice('ecdsa-sha2-nistp'.length)}`
  if (keyType === 'ecdsa') return 'ECDSA'
  if (keyType.startsWith('sk-')) return 'Security Key'
  return keyType
}

export const describePublicKey = (publicKey: string) => {
  const blob = publicBlob(publicKey)
  return blob ? describeSSHKey(typeOf(blob), bitsOf(blob)) : null
}

/** Whether a public key belongs to the private key; null when the private key doesn't say what its public key is. */
export function sshKeysMatch(parsed: ParsedSSHKey, publicKey: string): boolean | null {
  const own = parsed.publicKey ? publicBlob(parsed.publicKey) : null
  if (!own) return null
  const other = publicBlob(publicKey)
  return other ? equal(own, other) : false
}

export type SSHKeyStatus = { tone: 'ok' | 'warning' | 'problem'; text: string }

/** What the editor says under an SSH key's fields; null when both are empty. Same wording as the Apple apps. */
export function sshKeyStatus(privateKey: string, publicKey: string): SSHKeyStatus | null {
  const priv = privateKey.trim(), pub = publicKey.trim()
  if (!priv && !pub) return null
  if (!priv) {
    if (!publicBlob(pub)) return { tone: 'problem', text: "That isn't a public key. It should start with ssh-ed25519, ssh-rsa or ecdsa-sha2-." }
    return { tone: 'ok', text: [describePublicKey(pub) ?? 'Public key', sshFingerprint(pub)].filter(Boolean).join(' · ') }
  }
  let parsed: ParsedSSHKey
  try { parsed = parseSSHKey(priv) } catch (e) { return { tone: 'problem', text: e instanceof Error ? e.message : SSH_ERRORS.damaged } }
  if (pub) {
    const match = sshKeysMatch(parsed, pub)
    if (match === false) return { tone: 'problem', text: "This public key doesn't belong to the private key." }
    if (match === null && !publicBlob(pub)) return { tone: 'problem', text: "That isn't a public key." }
  }
  if (parsed.encrypted) {
    return { tone: 'warning', text: !parsed.publicKey && !pub
      ? "This key is encrypted. Save its passphrase below, and paste its public key, which the file doesn't include."
      : 'This key is encrypted. Save its passphrase below too.' }
  }
  const line = pub || parsed.publicKey || ''
  if (!line) return { tone: 'warning', text: `${describeSSHKey(parsed.keyType, parsed.bits) ?? 'SSH'} key. Paste its public key below too: Pass doesn't read it from this format.` }
  return { tone: 'ok', text: [describeSSHKey(parsed.keyType, parsed.bits) ?? 'SSH key', sshFingerprint(line)].filter(Boolean).join(' · ') }
}
