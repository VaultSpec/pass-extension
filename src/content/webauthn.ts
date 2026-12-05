/**
 * Runs in the page's own world (not the content script's), before the page's scripts, so VaultSpec Pass can answer
 * `navigator.credentials.create()` and `.get()` for passkeys.
 *
 * It holds nothing secret. It hands the site's request to the content script (window.postMessage) and waits:
 *  - "fallback": the browser's own passkey dialog runs, as if Pass weren't there (no matching passkey, the user chose
 *    another device, the request is one Pass doesn't do);
 *  - a credential, made by the background after the user chose it in VaultSpec Pass;
 *  - an error, raised as the DOMException WebAuthn would raise.
 * The background works out the origin from the frame itself, so a page can only ever ask for its own passkeys.
 *
 * Sign-in requests with `mediation: "conditional"` (passkeys offered in the username field) go to the browser as
 * usual; meanwhile the request is kept, and Pass's own passkeys show in its menu on the field. Picking one there
 * cancels the browser's request and answers the site with Pass's.
 */

declare global { interface Window { __vaultspecPasskeys?: boolean } }

type Json = Record<string, unknown>
const TAG = '__vaultspecPasskey'

function b64url(source: BufferSource | null | undefined): string | undefined {
  if (!source) return undefined
  const bytes = source instanceof ArrayBuffer ? new Uint8Array(source) : new Uint8Array(source.buffer, source.byteOffset, source.byteLength)
  let s = ''
  for (const b of bytes) s += String.fromCharCode(b)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
function bytes(text: string): ArrayBuffer {
  const s = text.replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(s + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0)).buffer
}

const descriptors = (list?: PublicKeyCredentialDescriptor[]) =>
  (list ?? []).map((d) => ({ type: d.type, id: b64url(d.id) ?? '', transports: d.transports ?? [] }))

/** The request as plain JSON (buffers as base64url), for the content script and background. */
function creationJson(o: PublicKeyCredentialCreationOptions): Json {
  return {
    rp: { id: o.rp.id, name: o.rp.name },
    user: { id: b64url(o.user.id), name: o.user.name, displayName: o.user.displayName },
    challenge: b64url(o.challenge),
    pubKeyCredParams: (o.pubKeyCredParams ?? []).map((p) => ({ type: p.type, alg: p.alg })),
    timeout: o.timeout,
    excludeCredentials: descriptors(o.excludeCredentials),
    authenticatorSelection: o.authenticatorSelection ? { ...o.authenticatorSelection } : undefined,
    extensions: { credProps: !!(o.extensions as Json | undefined)?.credProps },
  }
}
function requestJson(o: PublicKeyCredentialRequestOptions): Json {
  return {
    challenge: b64url(o.challenge), timeout: o.timeout, rpId: o.rpId,
    allowCredentials: descriptors(o.allowCredentials), userVerification: o.userVerification,
  }
}

function define(target: object, props: Record<string, unknown>) {
  for (const [k, v] of Object.entries(props)) Object.defineProperty(target, k, { value: v, enumerable: true, configurable: true })
  return target
}

/** A PublicKeyCredential the site can use like the browser's own (instanceof, getters, toJSON). */
function credential(r: Json): PublicKeyCredential {
  const rawId = bytes(String(r.id))
  const create = r.kind === 'create'
  const res = r.response as Record<string, string>
  let response: AuthenticatorResponse
  if (create) {
    const proto = typeof AuthenticatorAttestationResponse === 'function' ? AuthenticatorAttestationResponse.prototype : Object.prototype
    response = define(Object.create(proto), {
      clientDataJSON: bytes(res.clientDataJSON), attestationObject: bytes(res.attestationObject),
      getTransports: () => ['hybrid', 'internal'], getAuthenticatorData: () => bytes(res.authenticatorData),
      getPublicKey: () => bytes(res.publicKey), getPublicKeyAlgorithm: () => -7,
      toJSON: () => ({ ...res, publicKeyAlgorithm: -7, transports: ['hybrid', 'internal'] }),
    }) as AuthenticatorResponse
  } else {
    const proto = typeof AuthenticatorAssertionResponse === 'function' ? AuthenticatorAssertionResponse.prototype : Object.prototype
    response = define(Object.create(proto), {
      clientDataJSON: bytes(res.clientDataJSON), authenticatorData: bytes(res.authenticatorData),
      signature: bytes(res.signature), userHandle: res.userHandle ? bytes(res.userHandle) : null,
      toJSON: () => ({ ...res }),
    }) as AuthenticatorResponse
  }
  const extensions = (r.extensions as Json | undefined) ?? {}
  const proto = typeof PublicKeyCredential === 'function' ? PublicKeyCredential.prototype : Object.prototype
  return define(Object.create(proto), {
    id: r.id, rawId, type: 'public-key', authenticatorAttachment: 'platform', response,
    getClientExtensionResults: () => ({ ...extensions }),
    toJSON: () => ({ id: r.id, rawId: r.id, type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: extensions, response: (response as unknown as { toJSON(): Json }).toJSON() }),
  }) as PublicKeyCredential
}

function start() {
  const container = (globalThis as { CredentialsContainer?: typeof CredentialsContainer }).CredentialsContainer
  if (!container || !window.isSecureContext) return
  const proto = container.prototype
  const nativeCreate = proto.create
  const nativeGet = proto.get

  // ─── Talking to the content script ───
  let ready = false
  const whenReady: (() => void)[] = []
  const replies = new Map<string, (r: Json) => void>()
  addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data !== 'object' || !(TAG in e.data)) return
    const d = e.data as Json
    if (d[TAG] === 'ready' && !ready) { ready = true; whenReady.splice(0).forEach((f) => f()) }
    else if (d[TAG] === 'reply') replies.get(String(d.id))?.(d)
  })
  const post = (msg: Json) => window.postMessage({ [TAG]: msg.type, ...msg }, '*')
  post({ type: 'hello' })

  /** Waits for the content script; it loads after the page's first scripts. Gives up (browser dialog) after a while. */
  const bridge = (ms: number) => ready ? Promise.resolve(true) : new Promise<boolean>((resolve) => {
    const t = setTimeout(() => resolve(false), ms)
    whenReady.push(() => { clearTimeout(t); resolve(true) })
  })

  const ask = (msg: Json, signal?: AbortSignal | null) => new Promise<Json>((resolve, reject) => {
    const id = crypto.randomUUID()
    const done = () => { replies.delete(id); signal?.removeEventListener('abort', abort) }
    const abort = () => { done(); post({ type: 'cancel', id }); reject(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError')) }
    replies.set(id, (r) => { done(); resolve(r) })
    signal?.addEventListener('abort', abort)
    post({ ...msg, id })
  })

  const answer = (r: Json): PublicKeyCredential => {
    if (r.result === 'credential') return credential(r.credential as Json)
    throw new DOMException(String(r.message ?? 'The operation either timed out or was not allowed.'), String(r.name ?? 'NotAllowedError'))
  }

  // ─── create() ───
  const create = async function (this: CredentialsContainer, options?: CredentialCreationOptions) {
    const pk = options?.publicKey
    if (!pk || options?.signal?.aborted || !(await bridge(2500))) return nativeCreate.call(this, options)
    let request: Json
    try { request = creationJson(pk) } catch { return nativeCreate.call(this, options) }
    const r = await ask({ type: 'request', kind: 'create', options: request }, options?.signal)
    if (r.result === 'fallback') return nativeCreate.call(this, options)
    return answer(r)
  }

  // ─── get() ───
  const get = async function (this: CredentialsContainer, options?: CredentialRequestOptions) {
    const pk = options?.publicKey
    if (!pk || options?.signal?.aborted) return nativeGet.call(this, options)
    let request: Json
    try { request = requestJson(pk) } catch { return nativeGet.call(this, options) }

    if (options?.mediation === 'conditional') {
      // The browser's own autofill runs as usual; Pass's passkeys show in its menu on the username field
      const controller = new AbortController()
      const siteSignal = options.signal
      siteSignal?.addEventListener('abort', () => controller.abort(siteSignal.reason))
      const id = crypto.randomUUID()
      const ours = new Promise<Json>((resolve) => replies.set(id, resolve))
      void bridge(30_000).then((ok) => { if (ok) post({ type: 'conditional', id, options: request }) })
      // If the browser can't offer passkeys itself (or gives up), Pass's offer stands until the site cancels
      const native = nativeGet.call(this, { ...options, signal: controller.signal }).catch((e: unknown) => {
        if (siteSignal?.aborted) throw e
        return new Promise<never>(() => {})
      })
      const cancelled = new Promise<never>((_, reject) => siteSignal?.addEventListener('abort', () => reject(siteSignal.reason)))
      try {
        const winner = await Promise.race([native.then((c) => ({ native: c })), ours.then((r) => ({ ours: r })), cancelled])
        if ('native' in winner) return winner.native
        controller.abort(new DOMException('Answered by VaultSpec Pass.', 'AbortError'))
        native.catch(() => { /* aborted */ })
        return answer(winner.ours)
      } finally {
        replies.delete(id)
        post({ type: 'cancel', id })
      }
    }

    if (!(await bridge(2500))) return nativeGet.call(this, options)
    const r = await ask({ type: 'request', kind: 'get', options: request }, options?.signal)
    if (r.result === 'fallback') return nativeGet.call(this, options)
    return answer(r)
  }

  // Keep the methods looking native to sites that check
  Object.defineProperty(create, 'name', { value: 'create' })
  Object.defineProperty(get, 'name', { value: 'get' })
  const nativeText = (f: Function) => () => Function.prototype.toString.call(f)
  Object.defineProperty(create, 'toString', { value: nativeText(nativeCreate) })
  Object.defineProperty(get, 'toString', { value: nativeText(nativeGet) })
  Object.defineProperty(proto, 'create', { value: create, writable: true, configurable: true, enumerable: true })
  Object.defineProperty(proto, 'get', { value: get, writable: true, configurable: true, enumerable: true })
}

if (!window.__vaultspecPasskeys) {
  Object.defineProperty(window, '__vaultspecPasskeys', { value: true })
  try { start() } catch { /* leave the browser's own WebAuthn alone */ }
}

export {}
