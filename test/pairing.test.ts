import { describe, expect, it } from 'vitest'
import * as V from '../pass-fe/web/src/crypto/vsp'
import { openUnlock, pairingCode, sealUnlock, unlockAad } from '../src/shared/pairing'
import vector from '../spec/browser-unlock-vector.json'

const seed = V.unb64(vector.seed)

describe('desktop app pairing and unlock (spec/browser-unlock-vector.json)', () => {
  it('derives the public key and the pairing code', () => {
    expect(V.b64(V.xwingPublicKey(seed))).toBe(vector.publicKey)
    expect(pairingCode(V.unb64(vector.publicKey)).replace('-', '')).toBe(vector.pairingCode)
    expect(pairingCode(V.unb64(vector.publicKey))).toMatch(/^[A-Z2-9]{3}-[A-Z2-9]{3}$/)
  })

  it('binds the account and the nonce', () => {
    expect(unlockAad('Alice@Example.com', vector.nonce)).toBe(vector.aad)
  })

  it('opens the account key the app sealed', async () => {
    const key = await openUnlock(seed, { ciphertext: vector.ciphertext, sealed: vector.sealed as V.Envelope }, vector.email, vector.nonce)
    expect(V.b64(key)).toBe(vector.accountKey)
  })

  it('refuses another account or nonce', async () => {
    const answer = { ciphertext: vector.ciphertext, sealed: vector.sealed as V.Envelope }
    await expect(openUnlock(seed, answer, 'bob@example.com', vector.nonce)).rejects.toThrow()
    await expect(openUnlock(seed, answer, vector.email, 'AAAAAAAAAAAAAAAAAAAAAA')).rejects.toThrow()
  })

  it('round-trips with a fresh encapsulation', async () => {
    const key = crypto.getRandomValues(new Uint8Array(32))
    const answer = await sealUnlock(V.xwingPublicKey(seed), key, 'carol@test.dev', 'bm9uY2U')
    expect(await openUnlock(seed, answer, 'CAROL@test.dev', 'bm9uY2U')).toEqual(key)
  })
})
