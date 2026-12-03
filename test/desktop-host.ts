/**
 * A stand-in for VaultSpec Pass on the computer, as a native messaging host (docs/desktop-app.md), for the end-to-end
 * test. The test controls it through files in its folder:
 *
 *   app.json        { enabled, signedIn, unlocked, email, approve: 'yes' | 'no', password, site }
 *   pairings.json   paired public keys (written here)
 *   log.jsonl       every request, and the pairing code shown (written here)
 *
 * Where the real app approves with Touch ID, this one answers `approve`. It gets the account key the way the real app
 * holds it: by opening the account (from the test site) with the password.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import * as V from '../pass-fe/web/src/crypto/vsp'
import { argon2Direct } from '../pass-fe/web/src/crypto/argon2'
import { pairingCode, sealUnlock } from '../src/shared/pairing'

const dir = process.env.VSP_HOST_DIR ?? path.dirname(process.argv[1])
const file = (name: string) => path.join(dir, name)
interface App { enabled: boolean; signedIn: boolean; unlocked: boolean; email: string | null; approve: 'yes' | 'no'; password: string; site: string }
const app = (): App => JSON.parse(readFileSync(file('app.json'), 'utf8'))
const setApp = (patch: Partial<App>) => writeFileSync(file('app.json'), JSON.stringify({ ...app(), ...patch }))
const pairings = (): string[] => existsSync(file('pairings.json')) ? JSON.parse(readFileSync(file('pairings.json'), 'utf8')) : []
const log = (entry: unknown) => appendFileSync(file('log.jsonl'), JSON.stringify(entry) + '\n')
const state = () => { const a = app(); return { signedIn: a.signedIn, unlocked: a.signedIn && a.unlocked, email: a.signedIn ? a.email : null } }

function send(msg: unknown) {
  const body = Buffer.from(JSON.stringify(msg))
  const len = Buffer.alloc(4)
  len.writeUInt32LE(body.length)
  process.stdout.write(Buffer.concat([len, body]))
}

class Refused extends Error { constructor(public code: string) { super(code) } }

async function handle(method: string, p: Record<string, string>): Promise<Record<string, unknown>> {
  const a = app()
  if (!a.enabled) throw new Refused('disabled')
  const paired = pairings().includes(p.publicKey)
  switch (method) {
    case 'hello': return { app: 'VaultSpec Pass', version: 'test', paired, state: state() }
    case 'status': return { paired, state: state() }
    case 'pair': {
      log({ shown: pairingCode(V.unb64(p.publicKey)), browser: p.browser })
      await new Promise((r) => setTimeout(r, 1500)) // the user compares the codes
      if (app().approve !== 'yes') throw new Refused('declined')
      writeFileSync(file('pairings.json'), JSON.stringify([...pairings().filter((k) => k !== p.publicKey), p.publicKey]))
      return { paired: true }
    }
    case 'unpair':
      writeFileSync(file('pairings.json'), JSON.stringify(pairings().filter((k) => k !== p.publicKey)))
      return {}
    case 'unlock': {
      if (!paired) throw new Refused('not_paired')
      if (!a.signedIn || !a.email) throw new Refused('not_signed_in')
      if (a.email.toLowerCase() !== p.email) throw new Refused('other_account')
      if (a.approve !== 'yes') throw new Refused('declined')
      if (!a.unlocked) setApp({ unlocked: true }) // Touch ID unlocks the app first
      const account = await (await fetch(`${a.site}/test/account?email=${encodeURIComponent(a.email)}`)).json()
      const master = await argon2Direct(V.normalizePassword(a.password), V.unb64(account.salt), account.kdf)
      const accountKey = await V.open(V.deriveEncKey(master), account.account_key_password, V.AAD.accountKeyPassword)
      return { email: a.email, ...(await sealUnlock(V.unb64(p.publicKey), accountKey, p.email, p.nonce)) }
    }
    case 'watch': {
      let last = ''
      const push = () => { const s = JSON.stringify(state()); if (s !== last) { last = s; send({ event: 'state', state: JSON.parse(s) }) } }
      setTimeout(push, 0)
      setInterval(push, 150)
      return {}
    }
    default: throw new Refused('unknown_method')
  }
}

let buf = Buffer.alloc(0)
process.stdin.on('data', (chunk: Buffer) => {
  buf = Buffer.concat([buf, chunk])
  while (buf.length >= 4 && buf.length >= 4 + buf.readUInt32LE(0)) {
    const len = buf.readUInt32LE(0)
    const msg = JSON.parse(buf.subarray(4, 4 + len).toString())
    buf = buf.subarray(4 + len)
    log({ method: msg.method, email: msg.params?.email })
    handle(msg.method, msg.params ?? {}).then(
      (result) => send({ id: msg.id, result }),
      (e) => send({ id: msg.id, error: { code: e instanceof Refused ? e.code : 'internal', message: String(e?.message ?? e) } }),
    )
  }
})
process.stdin.on('end', () => process.exit(0))
