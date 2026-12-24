/**
 * A local test site and a stand-in for the VaultSpec Cloud and Pass APIs, for trying the extension end to end
 * without real accounts. Nothing here is a real service: the API keeps everything in memory and accepts made-up
 * accounts only.
 *
 *   node test/site/serve.mjs            # http://localhost:4321
 *   PASS_API=http://localhost:4321/pass CLOUD_API=http://localhost:4321/cloud/v1 npm run build
 *
 * Test accounts (password "correct horse battery staple" for all; sign-in codes are printed here):
 *   code@test.dev     emailed code: 123456
 *   totp@test.dev     authenticator code for secret JBSWY3DPEHPK3PXP
 *   approve@test.dev  approval on the phone; this server approves it after a few seconds
 * Pages: /login.html, /login-2fa.html (then /code.html), /signup.html, /2fa-setup.html (QR), /otp.html (code boxes), /framed.html (cross-site frame)
 */
import { createServer } from 'node:http'
import { createHmac, randomUUID } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderSVG } from 'uqr'

const here = path.dirname(fileURLToPath(import.meta.url))
const PORT = Number(process.env.PORT ?? 4321)
const PASSWORD = 'correct horse battery staple'
const TOTP_SECRET = 'JBSWY3DPEHPK3PXP'
const SITE_SECRET = 'KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TF'

// ─── A TOTP (RFC 6238), to check the authenticator account's codes ───
function base32(s) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0, value = 0
  const out = []
  for (const c of s.replace(/=+$/, '')) { value = (value << 5) | A.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8 } }
  return Buffer.from(out)
}
function totp(secret, t = Date.now()) {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(t / 30000)))
  const mac = createHmac('sha1', base32(secret)).update(msg).digest()
  const o = mac[mac.length - 1] & 15
  return String(((mac.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0')
}

// ─── Stand-in VaultSpec Cloud ───
const cloudUsers = new Map([
  ['code@test.dev', { password: PASSWORD, mode: 'code' }],
  ['totp@test.dev', { password: PASSWORD, mode: 'totp' }],
  ['approve@test.dev', { password: PASSWORD, mode: 'approve' }],
])
const cloudTokens = new Map() // token -> email
const approvals = new Map() // id -> { email, pollToken, polls }

function cloudTokensFor(email) {
  const accessToken = `ca_${randomUUID()}`, refreshToken = `cr_${randomUUID()}`
  cloudTokens.set(accessToken, email); cloudTokens.set(refreshToken, email)
  return { email, accessToken, refreshToken }
}

async function cloud(method, route, body, res) {
  const fail = (status, error, message) => send(res, status, { error, message })
  if (method === 'POST' && route === '/auth/register') {
    if (!cloudUsers.has(body.email)) cloudUsers.set(body.email, { password: body.password, mode: 'code' })
    console.log(`[cloud] code for ${body.email}: 123456`)
    return send(res, 202, {})
  }
  if (method === 'POST' && route === '/auth/login') {
    const u = cloudUsers.get(body.email)
    if (!u || u.password !== body.password) return fail(401, 'invalid_credentials', 'Wrong email or password')
    if (u.mode === 'approve' && body.approval) {
      const id = randomUUID(), pollToken = randomUUID()
      approvals.set(id, { email: body.email, pollToken, polls: 0 })
      return send(res, 200, { status: 'approval_pending', requestId: id, number: 42, pollToken, expiresAt: new Date(Date.now() + 120_000).toISOString() })
    }
    if (u.mode === 'totp') return send(res, 200, { status: 'totp_required' })
    console.log(`[cloud] code for ${body.email}: 123456`)
    return send(res, 200, { status: 'code_sent' })
  }
  if (method === 'POST' && route === '/auth/approval') {
    const a = approvals.get(body.id)
    if (!a || a.pollToken !== body.pollToken) return fail(410, 'approval_expired', 'Expired')
    // "The phone" approves on the third check
    if (++a.polls < 3) return send(res, 200, { status: 'pending' })
    approvals.delete(body.id)
    return send(res, 200, { status: 'approved', ...cloudTokensFor(a.email) })
  }
  if (method === 'POST' && route === '/auth/login/verify') {
    const u = cloudUsers.get(body.email)
    if (!u || u.password !== body.password) return fail(401, 'invalid_credentials', 'Wrong email or password')
    const ok = u.mode === 'totp' ? [totp(TOTP_SECRET), totp(TOTP_SECRET, Date.now() - 30000)].includes(body.code) : body.code === '123456'
    if (!ok) return fail(401, 'invalid_code', 'Wrong code')
    return send(res, 200, cloudTokensFor(body.email))
  }
  if (method === 'POST' && route === '/auth/refresh') {
    const email = cloudTokens.get(body.refreshToken)
    if (!email) return fail(401, 'unauthorized', 'Sign in again')
    cloudTokens.delete(body.refreshToken)
    return send(res, 200, cloudTokensFor(email))
  }
  return fail(404, 'not_found', 'No such call')
}

// ─── Stand-in Pass API (zero-knowledge: it only stores what the client sealed) ───
const passAccounts = new Map() // email -> account
const sessions = new Map() // token -> { email, refresh }
const vaults = new Map() // id -> { owner, record }
const items = new Map() // id -> record
const links = new Map() // id -> { owner, record }
let revision = 1

function session(email) {
  const access = `pa_${randomUUID()}`, refresh = `pr_${randomUUID()}`
  sessions.set(access, { email }); sessions.set(refresh, { email, refresh: true })
  return { access_token: access, refresh_token: refresh, expires_in: 900, account: passAccounts.get(email) }
}

async function pass(method, route, body, res, req) {
  const fail = (status, error, message) => send(res, status, { error, message })
  if (method === 'POST' && route === '/auth/cloud') {
    const email = cloudTokens.get(body.cloud_token)
    if (!email) return fail(401, 'unauthorized', 'Cloud token refused')
    if (!passAccounts.has(email)) return send(res, 200, { status: 'setup_required', email, session: null })
    return send(res, 200, { status: 'signed_in', email, session: session(email) })
  }
  if (method === 'POST' && route === '/auth/setup') {
    const email = cloudTokens.get(body.cloud_token)
    if (!email) return fail(401, 'unauthorized', 'Cloud token refused')
    if (passAccounts.has(email)) return fail(409, 'exists', 'Already set up')
    passAccounts.set(email, {
      user_id: randomUUID(), email, kdf: body.kdf, salt: body.salt, public_keys: body.public_keys,
      account_key_password: body.account_key_password, private_keys: body.private_keys, key_version: 1, unlock_mode: 'account',
    })
    return send(res, 200, session(email))
  }
  if (method === 'POST' && route === '/auth/refresh') {
    const s = sessions.get(body.refresh_token)
    if (!s?.refresh) return fail(401, 'unauthorized', 'Sign in again')
    sessions.delete(body.refresh_token)
    return send(res, 200, session(s.email))
  }
  const auth = sessions.get((req.headers.authorization ?? '').replace(/^Bearer /, ''))
  if (!auth || auth.refresh) return fail(401, 'unauthorized', 'Sign in again')
  const me = passAccounts.get(auth.email)
  if (method === 'POST' && route === '/auth/logout') return send(res, 204)
  if (method === 'GET' && route.startsWith('/sync')) {
    const mine = [...vaults.values()].filter((v) => v.owner === me.user_id).map((v) => v.record)
    const ids = new Set(mine.map((v) => v.id))
    return send(res, 200, { revision, full: true, vaults: mine, items: [...items.values()].filter((i) => ids.has(i.vault_id) && !i.deleted) })
  }
  if (method === 'POST' && route === '/vaults') {
    const record = { id: body.id, role: 'owner', metadata: body.metadata, wrapped_key: body.wrapped_key, revision: ++revision, deleted: false }
    vaults.set(body.id, { owner: me.user_id, record })
    return send(res, 200, record)
  }
  const item = /^\/vaults\/([^/]+)\/items\/([^/?]+)/.exec(route)
  if (item && method === 'PUT') {
    const [, vaultId, itemId] = item
    if (vaults.get(vaultId)?.owner !== me.user_id) return fail(404, 'not_found', 'No such vault')
    const current = items.get(itemId)
    if ((current?.version ?? 0) !== body.expected_version) return fail(409, 'version_conflict', 'Changed elsewhere')
    const record = { id: itemId, vault_id: vaultId, data: body.data, version: (current?.version ?? 0) + 1, revision: ++revision, deleted: false, updated_at: new Date().toISOString() }
    items.set(itemId, record)
    return send(res, 200, record)
  }
  if (item && method === 'DELETE') {
    items.delete(item[2]); ++revision
    return send(res, 204)
  }
  if (method === 'GET' && route === '/shared') return send(res, 200, { links: [...links.values()].filter((l) => l.by === me.user_id).map((l) => l.record), vaults: [] })
  if (method === 'POST' && route === '/item-links') {
    const { id, vault_id, item_id, owner, once, emails, expires_at } = body
    if (vaults.get(vault_id)?.owner !== me.user_id || !items.has(item_id)) return fail(404, 'not_found', 'No such item')
    const record = { id, vault_id, item_id, owner, once, emails, views: 0, viewed_at: null, created_at: new Date().toISOString(), expires_at, status: 'active' }
    links.set(id, { by: me.user_id, record })
    return send(res, 200, record)
  }
  const link = /^\/item-links\/([^/?]+)$/.exec(route)
  if (link && links.get(link[1])?.by === me.user_id) {
    if (method === 'PATCH') return send(res, 200, Object.assign(links.get(link[1]).record, { once: body.once, expires_at: body.expires_at }))
    if (method === 'DELETE') { links.delete(link[1]); return send(res, 204) }
  }
  if (method === 'GET' && route === '/attachments/usage') return send(res, 200, { used: 0, limit: 1 << 30, max_file_size: 25 << 20 })
  if (method === 'GET' && route === '/auth/sessions') return send(res, 200, [])
  return fail(404, 'not_found', 'No such call')
}

// ─── Test site ───
const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta name="viewport" content="width=device-width, initial-scale=1"><style>
body { font: 16px/1.5 system-ui, sans-serif; max-width: 560px; margin: 40px auto; padding: 0 20px; color: #222; }
form { display: grid; gap: 12px; } label { display: grid; gap: 4px; font-weight: 600; font-size: 14px; }
input { font: inherit; padding: 10px 12px; border: 1px solid #bbb; border-radius: 8px; } button { font: inherit; padding: 10px; border-radius: 8px; border: 0; background: #2457ff; color: #fff; font-weight: 600; }
.boxes { display: flex; gap: 8px; } .boxes input { width: 44px; text-align: center; font-size: 22px; }
nav a { margin-right: 12px; } code { background: #f1f1f4; padding: 2px 6px; border-radius: 6px; }
</style></head><body><nav><a href="/login.html">Log in</a><a href="/signup.html">Sign up</a><a href="/2fa-setup.html">2FA setup</a><a href="/otp.html">Code</a><a href="/framed.html">Framed</a></nav>${body}</body></html>`

const PAGES = {
  '/login.html': () => page('Log in · Test Site', `<h1>Log in to Test Site</h1>
<form method="post" action="/welcome.html"><label>Email <input type="email" name="email" autocomplete="username"></label>
<label>Password <input type="password" name="password" autocomplete="current-password"></label><button>Log in</button></form>`),
  '/signup.html': () => page('Sign up · Test Site', `<h1>Create your Test Site account</h1>
<form method="post" action="/welcome.html" id="signup"><label>Username <input name="username"></label><label>Email <input type="email" name="email"></label>
<label>Password <input type="password" name="password"></label><label>Confirm password <input type="password" name="password_confirm"></label>
<button>Create account</button></form>`),
  '/2fa-setup.html': () => {
    const uri = `otpauth://totp/Test%20Site:alice@test.dev?secret=${SITE_SECRET}&issuer=Test%20Site`
    return page('Two-factor setup · Test Site', `<h1>Set up two-factor authentication</h1>
<p>Scan this QR code with your authenticator app.</p><div style="width:220px">${renderSVG(uri)}</div>
<p>Can’t scan it? Enter this key: <code>${SITE_SECRET.match(/.{4}/g).join(' ')}</code></p>
<form method="post" action="/welcome.html"><label>Enter the 6-digit code <input name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></label><button>Verify</button></form>`)
  },
  '/otp.html': () => page('Verify · Test Site', `<h1>Enter your code</h1>
<form method="post" action="/welcome.html"><div class="boxes">${'<input inputmode="numeric" maxlength="1" aria-label="Digit">'.repeat(6)}</div><button>Verify</button></form>`),
  '/framed.html': () => page('Framed · Test Site', `<h1>A sign-in form from another site</h1>
<p>The form below is served by <code>127.0.0.1:${PORT}</code>, a different site from this page.</p>
<iframe src="http://127.0.0.1:${PORT}/login.html" style="width:100%;height:420px;border:1px solid #ccc;border-radius:8px"></iframe>`),
  '/login-2fa.html': () => page('Log in · Test Site', `<h1>Log in (two steps)</h1>
<form method="post" action="/code.html"><label>Email <input type="email" name="email" autocomplete="username"></label>
<label>Password <input type="password" name="password" autocomplete="current-password"></label><button>Log in</button></form>`),
  '/code.html': () => page('Two-factor code · Test Site', `<h1>Enter the code from your authenticator</h1>
<form method="post" action="/welcome.html"><label>Code <input name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></label><button>Verify</button></form>`),
  '/welcome.html': () => page('Welcome · Test Site', `<h1>Welcome!</h1><p>You’re signed in (not really: this is a test page).</p>`),
  '/checkout.html': () => page('Checkout · Test Site', `<h1>Checkout</h1>
<form id="pay"><label>Name on card <input name="ccname" autocomplete="cc-name"></label><label>Card number <input name="cardnumber" autocomplete="cc-number" inputmode="numeric"></label>
<label>Expiry <input name="exp" placeholder="MM / YY" autocomplete="cc-exp"></label><label>CVV <input name="cvc" autocomplete="cc-csc" maxlength="4"></label></form>
<h2>Delivery address</h2>
<form id="ship"><label>Full name <input name="fullname"></label><label>Email <input type="email" name="email"></label><label>Phone <input type="tel" name="mobile"></label>
<label>Address line 1 <input name="address1"></label><label>Pincode <input name="pincode"></label></form>`),
  '/kyc.html': () => page('KYC · Test Site', `<h1>Complete your KYC</h1>
<form id="kyc"><label>Name as on PAN <input name="pan_name"></label><label>PAN <input name="pan" maxlength="10"></label>
<label>Aadhaar number <input name="aadhaar_no" maxlength="12"></label><label>Date of birth <input name="dob" placeholder="DD/MM/YYYY"></label><button type="button">Verify</button></form>`),
  // A server's "add SSH key" form, shaped like a hosting panel's
  '/ssh.html': () => page('SSH keys · Test Site', `<h1>Add SSH key</h1>
<form id="ssh" onsubmit="return false"><label>SSH key content <textarea name="ssh_key" rows="4"></textarea></label><label>Name <input name="key_name"></label><button>Save</button></form>`),
  // Passkeys: registers, then signs in, checking the signature with the registered public key (as a server would)
  '/passkey.html': () => page('Passkeys · Test Site', `<h1>Passkeys</h1>
<form onsubmit="return false"><label>Username <input name="username" autocomplete="username webauthn"></label></form>
<p><button id="register" type="button">Create a passkey</button> <button id="signin" type="button">Sign in with a passkey</button></p>
<pre id="out"></pre>
<script>
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
const out = (t) => { document.getElementById('out').textContent = t }
const challenge = () => crypto.getRandomValues(new Uint8Array(32))
const der2raw = (der) => { const d = new Uint8Array(der); const rl = d[3], r = d.slice(4, 4 + rl), s = d.slice(6 + rl); const f = (n) => { const t = n.slice(-32), o = new Uint8Array(32); o.set(t, 32 - t.length); return o }; return new Uint8Array([...f(r), ...f(s)]) }
async function verify(cred, want) {
  const saved = JSON.parse(sessionStorage.getItem('passkey') || 'null')
  const r = cred.response
  const client = JSON.parse(new TextDecoder().decode(r.clientDataJSON))
  if (client.type !== 'webauthn.get' || client.origin !== location.origin || client.challenge !== b64u(want)) return 'bad clientData ' + JSON.stringify(client)
  const key = await crypto.subtle.importKey('spki', Uint8Array.from(atob(saved.key), (c) => c.charCodeAt(0)), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
  const hash = await crypto.subtle.digest('SHA-256', r.clientDataJSON)
  const data = new Uint8Array([...new Uint8Array(r.authenticatorData), ...new Uint8Array(hash)])
  const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, der2raw(r.signature), data)
  return ok && cred.id === saved.id && cred instanceof PublicKeyCredential ? 'signed in as ' + new TextDecoder().decode(r.userHandle) : 'bad signature'
}
document.getElementById('register').onclick = async () => {
  try {
    const c = await navigator.credentials.create({ publicKey: { rp: { name: 'Test Site' }, user: { id: new TextEncoder().encode('user-42'), name: 'alice@test.dev', displayName: 'Alice' },
      challenge: challenge(), pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey: 'required' }, extensions: { credProps: true } } })
    const spki = c.response.getPublicKey()
    sessionStorage.setItem('passkey', JSON.stringify({ id: c.id, key: btoa(String.fromCharCode(...new Uint8Array(spki))) }))
    const att = JSON.parse(JSON.stringify(c.toJSON()))
    out('registered ' + c.id + ' alg ' + c.response.getPublicKeyAlgorithm() + ' rk ' + c.getClientExtensionResults().credProps?.rk + ' json ' + !!att.response.attestationObject)
  } catch (e) { out('error ' + e.name + ': ' + e.message) }
}
document.getElementById('signin').onclick = async () => {
  const ch = challenge()
  try { out(await verify(await navigator.credentials.get({ publicKey: { challenge: ch, userVerification: 'preferred' } }), ch)) }
  catch (e) { out('error ' + e.name + ': ' + e.message) }
}
// Passkeys offered in the username field
if (location.hash === '#conditional') {
  const ch = challenge()
  navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: ch } }).then((c) => verify(c, ch)).then(out, (e) => out('error ' + e.name + ': ' + e.message))
}
</script>`),
}

// ─── HTTP ───
function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(status === 204 ? '' : JSON.stringify(body ?? {}))
}

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  let raw = ''
  for await (const chunk of req) raw += chunk
  let body = {}
  try { body = raw && req.headers['content-type']?.includes('json') ? JSON.parse(raw) : {} } catch { /* not JSON */ }
  try {
    if (url.pathname.startsWith('/cloud/v1/')) return await cloud(req.method, url.pathname.slice('/cloud/v1'.length), body, res)
    // For the stand-in desktop app (test/desktop-host.ts), which holds the account key as the real app does
    if (url.pathname === '/test/account') return send(res, passAccounts.has(url.searchParams.get('email')) ? 200 : 404, passAccounts.get(url.searchParams.get('email')) ?? {})
    if (url.pathname.startsWith('/pass/')) return await pass(req.method, url.pathname.slice('/pass'.length) + url.search, body, res, req)
    const render = PAGES[url.pathname === '/' ? '/login.html' : url.pathname]
    if (render) { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(render()) }
    res.writeHead(404).end('Not found')
  } catch (e) {
    console.error(e)
    send(res, 500, { error: 'server_error', message: String(e) })
  }
}).listen(PORT, () => {
  console.log(`Test site and API stand-in on http://localhost:${PORT}`)
  console.log(`Authenticator code for totp@test.dev right now: ${totp(TOTP_SECRET)}`)
})

