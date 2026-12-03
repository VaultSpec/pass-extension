/** The crypto of the desktop-app connection (docs/desktop-app.md), shared with its tests. */
import { sha256 } from '@noble/hashes/sha2.js'
import * as V from '../../pass-fe/web/src/crypto/vsp'

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

/** The code both the app and the extension show while pairing: 30 bits of a hash of the extension's public key. */
export function pairingCode(publicKey: Uint8Array) {
  const h = sha256(V.concat(V.utf8('vsp:v1:browser-pair:'), publicKey))
  const n = ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0
  let out = ''
  for (let i = 0; i < 6; i++) out += ALPHABET[(n >>> (27 - 5 * i)) & 31]
  return `${out.slice(0, 3)}-${out.slice(3)}`
}

export const unlockAad = (email: string, nonce: string) => `vsp:v1:browser-unlock:${email.toLowerCase()}:${nonce}`

/** Opens the account key the app sealed to this extension's pairing key. */
export async function openUnlock(seed: Uint8Array, answer: { ciphertext: string; sealed: V.Envelope }, email: string, nonce: string) {
  const ss = V.xwingDecapsulate(seed, V.unb64(answer.ciphertext))
  return V.open(V.hkdf(ss, 'vsp:v1:browser-unlock'), answer.sealed, unlockAad(email, nonce))
}

/** The app's side, for tests and stand-ins: seals the account key to a paired extension. */
export async function sealUnlock(publicKey: Uint8Array, accountKey: Uint8Array, email: string, nonce: string) {
  const { ss, ct } = V.xwingEncapsulate(publicKey)
  return { ciphertext: V.b64(ct), sealed: await V.seal(V.hkdf(ss, 'vsp:v1:browser-unlock'), accountKey, unlockAad(email, nonce)) }
}
