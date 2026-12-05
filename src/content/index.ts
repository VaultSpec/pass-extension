/**
 * Content script: runs in every frame of sites the user has allowed (or the active tab, when they click Fill or Scan
 * in the toolbar popup).
 *
 * It never sees vault data except values it's told to fill. It:
 *  - finds sign-in, sign-up and code fields and shows the VaultSpec icon in the focused one;
 *  - frames the inline menu (an extension page the site can't read) under the field when the icon or field is clicked;
 *  - fills values the background sends, after checking this frame is still on the origin they were picked for;
 *  - reports sent forms so the background can offer to save the login;
 *  - shows save/scan prompts (another extension page) and lets the user draw a box around a QR code;
 *  - offers cards, identities and IDs (Aadhaar, PAN) in card, address and KYC fields;
 *  - passes passkey requests from the page-world script (webauthn.ts) to the background, and its answers back.
 */
import { detectForms, formOf } from './detect'
import type { DetectedForm, DetectedField } from './detect'
import { fillForm, submitForm } from './fill'
import type { FillValues } from './fill'
import { detailFields, detailRole, fillDetails } from './details'
import type { DetailElement, DetailRole, DetailValues } from './details'
import { ext } from '../shared/ext'
import type { AutofillSettings } from '../shared/settings'
import type { Trigger } from '../shared/autofillPolicy'

declare global { interface Window { __vaultspecPass?: boolean } }

if (!window.__vaultspecPass) {
  window.__vaultspecPass = true
  start()
}

function start() {
  const isTop = window === window.top
  let forms: DetectedForm[] = []
  let inlineMenu = true
  let offerToSave = true
  let autofill: AutofillSettings | null = null
  let active: { field: DetectedField; form: DetectedForm } | null = null
  /** A card, address or ID field with focus (never at the same time as `active`). */
  let detail: { el: DetailElement; role: DetailRole } | null = null
  const anchor = () => active?.field.el ?? detail?.el ?? null

  const send = async <T,>(message: Record<string, unknown>): Promise<T | null> => {
    try {
      const r = await ext.runtime.sendMessage(message) as { ok: boolean; value: T } | undefined
      return r?.ok ? r.value : null
    } catch { return null }
  }

  // ─── Our own elements: one closed shadow root, so the page can't read or restyle them ───

  const host = document.createElement('vaultspec-pass')
  host.style.cssText = 'all: initial !important; position: fixed !important; inset: 0 auto auto 0 !important; width: 0 !important; height: 0 !important; z-index: 2147483647 !important; display: block !important;'
  const root = host.attachShadow({ mode: 'closed' })
  root.innerHTML = `<style>
    .icon { position: fixed; width: 22px; height: 22px; padding: 0; margin: 0; border: 0; border-radius: 6px; cursor: pointer;
      background: transparent; display: none; z-index: 2; box-shadow: none; }
    .icon:hover { filter: brightness(1.1); }
    .icon svg { width: 22px; height: 22px; display: block; }
    iframe { position: fixed; border: 0; border-radius: 16px; background: transparent; color-scheme: normal; display: none; z-index: 3;
      box-shadow: 0 18px 48px rgba(0,0,0,.35), 0 2px 8px rgba(0,0,0,.2); }
    .region { position: fixed; inset: 0; cursor: crosshair; z-index: 5; background: rgba(0,0,0,.35); }
    .region .box { position: fixed; border: 2px solid #ff5a36; background: rgba(255,90,54,.08); box-shadow: 0 0 0 9999px rgba(0,0,0,.35); }
    .region .hint { position: fixed; top: 16px; left: 50%; transform: translateX(-50%); padding: 10px 16px; border-radius: 999px;
      font: 600 14px/1.3 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; color: #fff; background: #1b1b1e; }
  </style>`
  const icon = document.createElement('button')
  icon.className = 'icon'
  icon.type = 'button'
  icon.title = 'VaultSpec Pass'
  icon.setAttribute('aria-label', 'Open VaultSpec Pass')
  icon.innerHTML = `<svg viewBox="0 0 108 108" aria-hidden="true"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF5A36"/><stop offset="1" stop-color="#FF2E7E"/></linearGradient></defs><rect width="108" height="108" rx="24" fill="url(#g)"/><circle cx="54" cy="47" r="12" fill="#fff"/><polygon points="49,52 59,52 63,80 45,80" fill="#fff"/></svg>`
  root.append(icon)
  const menu = document.createElement('iframe')
  menu.setAttribute('allow', 'clipboard-write')
  menu.title = 'VaultSpec Pass'
  root.append(menu)
  const prompt = document.createElement('iframe')
  prompt.title = 'VaultSpec Pass'
  root.append(prompt)
  let mounted = false
  const mount = () => { if (!mounted && document.documentElement) { document.documentElement.append(host); mounted = true } }

  // ─── Finding fields ───

  let scanTimer: number | undefined
  const scan = () => {
    window.clearTimeout(scanTimer)
    scanTimer = window.setTimeout(() => {
      forms = detectForms(document)
      if (active && !forms.some((f) => f.fields.includes(active!.field))) {
        const again = formOf(forms, active.field.el)
        active = again ? { field: again.field, form: again.form } : null
      }
      noticeForms()
    }, 250)
  }
  forms = detectForms(document)
  new MutationObserver(scan).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'autocomplete', 'name', 'style', 'class', 'hidden'] })

  const fieldFor = (el: EventTarget | null) => {
    if (!(el instanceof HTMLInputElement)) return null
    let found = formOf(forms, el)
    if (!found) { forms = detectForms(document); found = formOf(forms, el) }
    return found
  }

  // ─── Icon and menu placement ───

  let menuOpen = false
  const place = () => {
    const el = anchor()
    if (!el) return
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.bottom < 0 || r.top > innerHeight) { icon.style.display = 'none'; return }
    if (inlineMenu) {
      icon.style.display = 'block'
      icon.style.left = `${Math.round(r.right - 22 - Math.min(10, r.height / 4))}px`
      icon.style.top = `${Math.round(r.top + (r.height - 22) / 2)}px`
    }
    if (menuOpen) {
      const width = Math.min(360, innerWidth - 16)
      menu.style.width = `${width}px`
      menu.style.left = `${Math.round(Math.max(8, Math.min(r.left, innerWidth - width - 8)))}px`
      const h = parseInt(menu.style.height || '220', 10)
      const below = r.bottom + 6
      menu.style.top = `${Math.round(below + h > innerHeight && r.top - h - 6 > 0 ? r.top - h - 6 : below)}px`
    }
  }
  let raf = 0
  const replace = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(place) }
  addEventListener('scroll', replace, { capture: true, passive: true })
  addEventListener('resize', replace, { passive: true })

  const hideIcon = () => { icon.style.display = 'none' }
  const closeMenu = () => {
    menuOpen = false
    menu.style.display = 'none'
    menu.removeAttribute('src')
  }

  const showMenu = (token: string) => {
    mount()
    menu.style.height = '220px'
    menu.src = `${ext.runtime.getURL('menu.html')}#${token}`
    menu.style.display = 'block'
    menuOpen = true
    place()
  }
  /** The icon or Alt+↓: always the menu. */
  const openMenu = async () => {
    const reply = active
      ? await send<{ token: string }>({ type: 'cs.menu', role: active.field.role, kind: active.form.kind, passkey: passkeyRequest() })
      : detail ? await send<{ token: string }>({ type: 'cs.menu', role: detail.role, kind: 'details', roles: detailRoles(detail.el) }) : null
    if (reply) showMenu(reply.token)
  }
  const detailRoles = (el: Element) => [...new Set(detailFields(el).map((f) => f.role))]
  /** A click, focus or page load on a field: the background fills, opens the menu, or does nothing (AutoFill mode). */
  let asking = false
  const fieldEvent = async (trigger: Trigger, target: { field: DetectedField; form: DetectedForm }) => {
    if (asking || menuOpen) return
    asking = true
    try {
      const reply = await send<{ menu?: string; filled?: number } | null>({
        type: 'cs.field', trigger, role: target.field.role, kind: target.form.kind, empty: !target.field.el.value, passkey: passkeyRequest(),
      })
      if (reply?.menu && !menuOpen && document.activeElement === target.field.el) showMenu(reply.menu)
    } finally { asking = false }
  }
  /** A card, address or ID field was clicked or focused: the menu opens if VaultSpec Pass has something for it. */
  const detailEvent = async (trigger: Trigger, target: { el: DetailElement; role: DetailRole }) => {
    if (asking || menuOpen) return
    asking = true
    try {
      const reply = await send<{ menu?: string } | null>({ type: 'cs.detailField', trigger, role: target.role, roles: detailRoles(target.el) })
      if (reply?.menu && !menuOpen && document.activeElement === target.el) showMenu(reply.menu)
    } finally { asking = false }
  }

  // Focus from a click is left to the click handler; focus from the keyboard (Tab) can open the menu.
  // Focus nobody asked for (autofocus, scripts) never does.
  let pointerAt = 0, keyAt = 0
  addEventListener('pointerdown', (e) => { if (e.isTrusted) pointerAt = Date.now() }, true)
  addEventListener('keydown', (e) => { if (e.isTrusted && e.key === 'Tab') keyAt = Date.now() }, true)

  document.addEventListener('focusin', (e) => {
    const found = fieldFor(e.target)
    const role = found ? null : detailRole(e.target as Element)
    if (!found && !role) { if (!menuOpen) hideIcon(); return }
    if (menuOpen) closeMenu()
    active = found ? { field: found.field, form: found.form } : null
    detail = role ? { el: e.target as DetailElement, role } : null
    if (!inlineMenu) return
    mount()
    place()
    const now = Date.now()
    if (!(autofill?.openOnFocus && now - keyAt < 800 && now - pointerAt > 800)) return
    if (active) void fieldEvent('focus', active)
    else if (detail && !detail.el.value) void detailEvent('focus', detail)
  }, true)

  document.addEventListener('focusout', (e) => {
    // Keep the icon while focus moves to the menu (our frame) or the icon itself
    if (menuOpen || e.relatedTarget === host) return
    setTimeout(() => { if (!menuOpen && document.activeElement !== anchor() && document.activeElement !== host) hideIcon() }, 150)
  }, true)

  // Clicking an empty sign-in field fills it or opens the menu, depending on the AutoFill mode
  document.addEventListener('click', (e) => {
    if (!inlineMenu || !e.isTrusted) return
    const found = fieldFor(e.target)
    const role = found ? null : detailRole(e.target as Element)
    if (found && !menuOpen && !found.field.el.value) {
      active = { field: found.field, form: found.form }
      detail = null
      void fieldEvent('click', active)
    } else if (role && !menuOpen && !(e.target as DetailElement).value) {
      active = null
      detail = { el: e.target as DetailElement, role }
      void detailEvent('click', detail)
    } else if (!found && !role && menuOpen && e.target !== host) closeMenu()
  }, true)

  // ─── Page load and later steps: fill on page load, and the one-time-code step ───

  let loadTried = false
  const codeFieldsSeen = new WeakSet<HTMLInputElement>()
  const noticeForms = () => {
    if (!inlineMenu || !autofill) return
    // Fill on page load: once per page, top frame, the first visible sign-in form
    if (!loadTried && isTop && autofill.mode === 'pageLoad') {
      const login = forms.find((f) => f.kind === 'login')
      const field = login?.fields.find((x) => x.role === 'username') ?? login?.fields.find((x) => x.role === 'current-password')
      if (login && field) {
        loadTried = true
        void send({ type: 'cs.field', trigger: 'load', role: field.role, kind: login.kind, empty: !field.el.value })
      }
    }
    // The code step: a code field appeared after a login with a code was filled in this tab
    if (autofill.fillCodeStep) {
      for (const f of forms) for (const x of f.fields) {
        if (x.role !== 'totp' || codeFieldsSeen.has(x.el) || x.el.value) continue
        codeFieldsSeen.add(x.el)
        void send({ type: 'cs.codeField' })
      }
    }
  }

  icon.addEventListener('mousedown', (e) => e.preventDefault())
  icon.addEventListener('click', (e) => {
    e.preventDefault(); e.stopPropagation()
    if (!e.isTrusted) return
    if (menuOpen) closeMenu(); else void openMenu()
  })

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && menuOpen) { closeMenu(); anchor()?.focus() }
    if (e.key === 'ArrowDown' && e.altKey && anchor() && document.activeElement === anchor() && inlineMenu && !menuOpen) void openMenu()
  }, true)

  // ─── Filling ───

  const fill = (values: FillValues, opts: { visibleOnly?: boolean; submit?: boolean } = {}) => {
    forms = detectForms(document)
    const wanted = (f: DetectedForm) =>
      (values.totp != null && f.fields.some((x) => x.role === 'totp')) ||
      ((values.password != null || values.username != null) && f.kind !== 'totp') ||
      (values.newPassword != null && f.fields.some((x) => x.role === 'new-password'))
    let target = active && document.contains(active.field.el) ? formOf(forms, active.field.el)?.form ?? null : null
    if (!target || !wanted(target)) {
      const order = ['login', 'signup', 'change-password', 'totp']
      target = forms.filter(wanted).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0] ?? null
    }
    if (!target) return 0
    if (opts.visibleOnly && !target.fields.every((x) => x.el.offsetParent !== null || x.el.getClientRects().length)) return 0
    const n = fillForm(target, values)
    if (n && opts.submit) {
      const form = target
      // Give the page's scripts a moment to take in the values before the form is sent
      setTimeout(() => submitForm(form), 120)
    }
    return n
  }

  // ─── Saving: notice a sign-in being sent ───

  let lastReport = ''
  const report = (form: DetectedForm | null) => {
    if (!offerToSave || !form) return
    const value = (role: string) => form.fields.find((f) => f.role === role)?.el.value ?? ''
    const password = value('current-password'), newPassword = value('new-password'), username = value('username')
    if (!password && !newPassword) return
    const key = `${username}\u0000${password}\u0000${newPassword}`
    if (key === lastReport) return
    lastReport = key
    void send({ type: 'cs.submitted', username, password, newPassword })
  }
  const formFromEvent = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return null
    forms = detectForms(document)
    const formEl = target instanceof HTMLFormElement ? target : target.closest('form')
    if (formEl) return forms.find((f) => f.form === formEl) ?? null
    // Script-driven pages: the form of the field that last had focus
    return active?.form ?? forms.find((f) => f.form === null && f.kind !== 'totp') ?? null
  }
  document.addEventListener('submit', (e) => report(formFromEvent(e.target)), true)
  document.addEventListener('click', (e) => {
    const button = (e.target as Element | null)?.closest?.('button, input[type=submit], input[type=button], [role=button]')
    if (!button) return
    const form = formFromEvent(button)
    if (form && form.kind !== 'totp') report(form)
  }, true)
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement)) return
    const found = fieldFor(e.target)
    if (found && found.form.kind !== 'totp') report(found.form)
  }, true)

  // ─── Save and scan prompts (top frame) ───

  const showPrompt = (token: string) => {
    mount()
    prompt.style.cssText = `display:block; top:12px; right:12px; left:auto; width:${Math.min(380, innerWidth - 24)}px; height:180px;`
    prompt.src = `${ext.runtime.getURL('prompt.html')}#${token}`
  }
  const closePrompt = () => { prompt.style.display = 'none'; prompt.removeAttribute('src') }

  // ─── Drawing a box around a QR code ───

  const selectRegion = () => new Promise<void>((resolve) => {
    mount()
    closeMenu()
    const layer = document.createElement('div')
    layer.className = 'region'
    layer.innerHTML = '<div class="hint">Drag a box around the QR code · Esc to cancel</div>'
    const box = document.createElement('div')
    box.className = 'box'
    box.style.display = 'none'
    layer.append(box)
    root.append(layer)
    let start: { x: number; y: number } | null = null
    const finish = (crop: { x: number; y: number; width: number; height: number } | null) => {
      layer.remove()
      removeEventListener('keydown', esc, true)
      // Let the overlay disappear from the screen before the background takes its screenshot
      requestAnimationFrame(() => requestAnimationFrame(() => {
        setTimeout(() => { void send(crop ? { type: 'cs.region', crop } : { type: 'cs.region', cancelled: true }); resolve() }, 60)
      }))
    }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(null) } }
    addEventListener('keydown', esc, true)
    layer.addEventListener('mousedown', (e) => { e.preventDefault(); start = { x: e.clientX, y: e.clientY }; box.style.display = 'block' })
    layer.addEventListener('mousemove', (e) => {
      if (!start) return
      const x = Math.min(start.x, e.clientX), y = Math.min(start.y, e.clientY)
      Object.assign(box.style, { left: `${x}px`, top: `${y}px`, width: `${Math.abs(e.clientX - start.x)}px`, height: `${Math.abs(e.clientY - start.y)}px` })
    })
    layer.addEventListener('mouseup', (e) => {
      if (!start) return
      const x = Math.min(start.x, e.clientX), y = Math.min(start.y, e.clientY)
      const w = Math.abs(e.clientX - start.x), h = Math.abs(e.clientY - start.y)
      start = null
      if (w < 12 || h < 12) { box.style.display = 'none'; return }
      // Fractions of the viewport: the screenshot is the viewport at the screen's pixel density
      finish({ x: x / innerWidth, y: y / innerHeight, width: w / innerWidth, height: h / innerHeight })
    })
  })

  // ─── Messages from the background ───

  ext.runtime.onMessage.addListener((msg: { type: string; [k: string]: unknown }, sender, reply) => {
    // Only the background talks to content scripts (never a page, never another extension)
    if (sender.id !== ext.runtime.id || sender.tab) return false
    switch (msg.type) {
      case 'ping': reply(true); return false
      case 'fill': {
        if (msg.origin !== location.origin) { reply(0); return false }
        const n = fill(msg.values as FillValues, { visibleOnly: !!msg.visibleOnly, submit: !!msg.submit })
        closeMenu()
        reply(n)
        return false
      }
      case 'fillDetails': {
        if (msg.origin !== location.origin) { reply(0); return false }
        const el = detail && document.contains(detail.el) ? detail.el : null
        const n = fillDetails(detailFields(el), msg.values as DetailValues)
        closeMenu()
        reply(n)
        return false
      }
      case 'passkey.answer': {
        // A passkey picked in the menu, for the site's conditional request (the one this frame still has open)
        const id = String(msg.requestId)
        if (msg.origin !== location.origin || !conditional.has(id)) { reply(false); return false }
        conditional.delete(id)
        toPage({ type: 'reply', id, result: 'credential', credential: msg.credential })
        closeMenu()
        reply(true)
        return false
      }
      case 'menu.close': closeMenu(); anchor()?.focus({ preventScroll: true }); reply(true); return false
      case 'menu.resize': menu.style.height = `${Number(msg.height)}px`; place(); reply(true); return false
      case 'prompt.show': if (isTop) showPrompt(String(msg.token)); reply(isTop); return false
      case 'prompt.close': closePrompt(); reply(true); return false
      case 'prompt.resize': prompt.style.height = `${Number(msg.height)}px`; reply(true); return false
      case 'region.select': if (isTop) void selectRegion(); reply(isTop); return false
    }
    return false
  })

  // ─── Passkeys: requests from the page-world script ───

  const TAG = '__vaultspecPasskey'
  /** The site's open conditional sign-in requests (passkeys offered in the username field), newest last. */
  const conditional = new Map<string, Record<string, unknown>>()
  const passkeyRequest = () => {
    const last = [...conditional].at(-1)
    return last ? { id: last[0], options: last[1] } : undefined
  }
  const toPage = (msg: Record<string, unknown>) => window.postMessage({ [TAG]: msg.type, ...msg }, '*')
  addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data !== 'object' || !(TAG in e.data)) return
    const d = e.data as Record<string, unknown>
    const id = String(d.id ?? '')
    switch (d[TAG]) {
      case 'hello': toPage({ type: 'ready' }); break
      case 'request':
        void send<Record<string, unknown>>({ type: 'cs.passkey', id, kind: d.kind, options: d.options })
          .then((r) => toPage({ type: 'reply', id, ...(r ?? { result: 'fallback' }) }))
        break
      case 'conditional':
        if (d.options && typeof d.options === 'object') conditional.set(id, d.options as Record<string, unknown>)
        break
      case 'cancel':
        if (conditional.delete(id)) break
        void send({ type: 'cs.passkeyCancel', id })
        break
    }
  })
  toPage({ type: 'ready' })

  void send<{ inlineMenu: boolean; offerToSave: boolean; autofill: AutofillSettings }>({ type: 'cs.settings' }).then((s) => {
    if (!s) return
    inlineMenu = s.inlineMenu
    offerToSave = s.offerToSave
    autofill = s.autofill
    noticeForms()
  })
  if (isTop) void send({ type: 'cs.ready' })
}
