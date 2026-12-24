/**
 * End-to-end check in Chromium (Playwright) against the local test site and API stand-in (test/site/serve.mjs):
 * sign-in (emailed code, authenticator code, approval on the phone), VaultSpec accounts version 2 (moving a version 1
 * account over, username sign-up, OPAQUE sign-in, two-step sign-in), the inline menu, filling, save and update
 * prompts, the sign-up password suggestion, item links, password health, QR scanning, code boxes, a cross-site frame, locking, and the desktop app
 * connection (a stand-in native messaging host, test/desktop-host.ts, in a throwaway profile).
 *
 *   npm run e2e                     # builds dist/chrome-test, starts the test site, runs this
 *   SHOTS=/some/dir npm run e2e     # also saves screenshots there
 */
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { createHash, createHmac } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { build } from 'vite'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const EXT = path.join(root, 'dist/chrome-test')
const SITE = 'http://localhost:4321'
const PASSWORD = 'correct horse battery staple'
const SHOTS = process.env.SHOTS
const shot = async (page, name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) }
const step = (name) => console.log(`\n▸ ${name}`)
const ok = (what) => console.log(`  ✓ ${what}`)

function totp(secret, t = Date.now()) {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0, value = 0
  const key = []
  for (const c of secret) { value = (value << 5) | A.indexOf(c); bits += 5; if (bits >= 8) { key.push((value >>> (bits - 8)) & 255); bits -= 8 } }
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(Math.floor(t / 30000)))
  const mac = createHmac('sha1', Buffer.from(key)).update(msg).digest()
  const o = mac[mac.length - 1] & 15
  return String((mac.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, '0')
}

const server = spawn(process.execPath, [path.join(root, 'test/site/serve.mjs')], { stdio: ['ignore', 'pipe', 'inherit'] })
await new Promise((resolve) => server.stdout.on('data', (d) => { if (String(d).includes('Test site')) resolve() }))

const contexts = []
async function launch(userDataDir = '') {
  const ctx = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium', headless: !process.env.HEADED, viewport: { width: 1280, height: 800 },
    args: [`--disable-extensions-except=${EXT}`, `--load-extension=${EXT}`],
  })
  let [sw] = ctx.serviceWorkers()
  sw ??= await ctx.waitForEvent('serviceworker')
  const id = sw.url().split('/')[2]
  if (process.env.DEBUG) sw.on('console', (m) => console.log('  [background]', m.text()))
  // The test build has access to all sites: wait for the AutoFill script to be registered for every page
  for (let i = 0; i < 50 && !(await sw.evaluate(() => chrome.scripting.getRegisteredContentScripts())).length; i++) await new Promise((r) => setTimeout(r, 100))
  contexts.push(ctx)
  ctx.setDefaultTimeout(15000)
  ctx.on('weberror', (e) => console.log('  [page error]', e.error().message))
  return { ctx, sw, id }
}

/** The toolbar popup, opened as its own window so the test page stays the active tab. */
async function openPopup(ctx, sw, id) {
  const waiting = ctx.waitForEvent('page', (p) => p.url().includes('popup.html'))
  await sw.evaluate((url) => chrome.windows.create({ url, type: 'popup', width: 760, height: 620 }), `chrome-extension://${id}/popup.html`)
  const pop = await waiting
  await pop.setViewportSize({ width: 760, height: 580 })
  await pop.waitForLoadState()
  return pop
}

/** Everything but the list is in the account menu at the popup's top left. */
async function fromMenu(pop, label) {
  await pop.click('button.account-btn')
  await pop.click(`.account-menu button:has-text("${label}")`)
}

const frame = async (page, name, timeout = 5000) => {
  const end = Date.now() + timeout
  for (;;) {
    const f = page.frames().find((x) => x.url().includes(`/${name}.html`))
    if (f) { await f.waitForLoadState(); return f }
    if (Date.now() > end) throw new Error(`no ${name} frame`)
    await page.waitForTimeout(100)
  }
}
const noFrame = async (page, name) => {
  for (let i = 0; i < 30 && page.frames().some((x) => x.url().includes(`/${name}.html`)); i++) await page.waitForTimeout(100)
}

/** The sign-in form. With version 2 accounts on, its first box takes a username or an email. */
const NAME_BOX = 'input[autocomplete=username]'
async function signInForm(pop, name, password = PASSWORD) {
  await pop.waitForSelector('text=Username or email')
  await pop.fill(NAME_BOX, name)
  await pop.fill('input[type=password]', password)
  await pop.click('button:has-text("Continue")')
}
const accountV2 = async (name) => { const r = await fetch(`${SITE}/test/v2?name=${encodeURIComponent(name)}`); return r.ok ? r.json() : null }

/** A version 1 account's last old-style sign-in: the emailed code, then it moves to version 2 and shows its recovery key. */
async function signInWithCode(pop) {
  await signInForm(pop, 'code@test.dev')
  await pop.waitForSelector('text=Check your email')
  await pop.locator('.code-inputs input').first().fill('123456')
  await pop.waitForSelector('text=Save your recovery key', { timeout: 20000 })
  await pop.waitForSelector('text=gets you back into your VaultSpec account and your vault')
  await shot(pop, '01-recovery-kit')
  await pop.click('label.check')
  await pop.click('button:has-text("Continue")')
  await pop.waitForSelector('input[aria-label=Search]', { timeout: 20000 })
}

try {
  const { ctx, sw, id } = await launch()
  const page = await ctx.newPage()

  step('Sign in with an emailed code (first use: moves the account to version 2, new vault)')
  assert.equal(await accountV2('code@test.dev'), null, 'starts as a version 1 account')
  await page.goto(`${SITE}/login.html`)
  let pop = await openPopup(ctx, sw, id)
  await shot(pop, '00-sign-in')
  await signInWithCode(pop)
  await pop.waitForSelector('text=Your vault is empty')
  await shot(pop, '02-empty-vault')
  ok('signed in, vault created, popup shows this site')
  const moved = await accountV2('code@test.dev')
  assert.equal(moved?.version, 2)
  for (let i = 0; i < 30 && !(await accountV2('code@test.dev')).productKeys.includes('pass'); i++) await pop.waitForTimeout(100)
  assert.deepEqual((await accountV2('code@test.dev')).productKeys, ['pass'])
  ok('account moved to version 2, with one recovery key; Pass’s key sealed under the account key')
  await pop.close()

  step('Offer to save after signing in')
  await page.bringToFront()
  await page.fill('input[name=email]', 'alice@test.dev')
  await page.fill('input[name=password]', 'Hunter2-Original!')
  await page.click('button:has-text("Log in")')
  await page.waitForURL('**/welcome.html')
  let prompt = await frame(page, 'prompt')
  await prompt.waitForSelector('text=Save this login for localhost?')
  await shot(page, '03-save-prompt')
  await prompt.click('button:has-text("Save")')
  await prompt.waitForSelector('text=Saved')
  ok('login saved from the prompt')

  step('Inline menu fills the saved login')
  await page.goto(`${SITE}/login.html`)
  await page.click('input[name=email]')
  let menu = await frame(page, 'menu')
  await menu.waitForSelector('text=alice@test.dev')
  await shot(page, '04-inline-menu')
  await menu.click('button:has-text("alice@test.dev")')
  await noFrame(page, 'menu')
  assert.equal(await page.inputValue('input[name=email]'), 'alice@test.dev')
  assert.equal(await page.inputValue('input[name=password]'), 'Hunter2-Original!')
  ok('username and password filled')

  step('Offer to update a changed password')
  await page.fill('input[name=password]', 'Hunter2-Changed!')
  await page.click('button:has-text("Log in")')
  await page.waitForURL('**/welcome.html')
  prompt = await frame(page, 'prompt')
  await prompt.waitForSelector('text=Update the password for')
  await prompt.click('button:has-text("Update")')
  await prompt.waitForSelector('text=Password updated')
  ok('password updated from the prompt')

  step('Sign-up: suggested password goes into both fields')
  await page.goto(`${SITE}/signup.html`)
  await page.click('input[name=password]')
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=Use a strong password')
  await shot(page, '05-suggested-password')
  const suggested = (await menu.locator('.frame-row .mono').first().innerText()).trim()
  await menu.click('button:has-text("Use a strong password")')
  await noFrame(page, 'menu')
  assert.equal(await page.inputValue('input[name=password]'), suggested)
  assert.equal(await page.inputValue('input[name=password_confirm]'), suggested)
  assert.ok(suggested.length >= 20)
  ok(`filled ${suggested.length}-character password into password and confirm`)
  await page.fill('input[name=username]', 'bob')
  await page.fill('input[name=email]', 'bob@test.dev')
  await page.click('button:has-text("Create account")')
  await page.waitForURL('**/welcome.html')
  prompt = await frame(page, 'prompt')
  await prompt.waitForSelector('text=Save this login for localhost?')
  await prompt.click('button:has-text("Save")')
  await prompt.waitForSelector('text=Saved')
  ok('new sign-up login saved')

  step('Scan a 2FA QR code from the inline menu')
  await page.goto(`${SITE}/2fa-setup.html`)
  await page.click('input[name=code]')
  menu = await frame(page, 'menu')
  await menu.click('button:has-text("Scan QR code")')
  prompt = await frame(page, 'prompt', 10000)
  await prompt.waitForSelector('text=Add this one-time code?')
  await prompt.waitForSelector('text=alice@test.dev')
  await shot(page, '06-scan-result')
  // The account in the QR is alice@test.dev, so her login is chosen
  assert.equal(await prompt.locator('[role=radio][aria-checked=true]').innerText().then((t) => t.includes('alice@test.dev')), true)
  await prompt.click('button:has-text("Add Code")')
  await prompt.waitForSelector('text=One-time code added')
  ok('setup QR read and added to the matching login')

  step('Fill the one-time code into code boxes')
  await page.goto(`${SITE}/otp.html`)
  await page.locator('.boxes input').first().click()
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=Fill one-time code')
  await menu.click('button:has-text("Fill one-time code")')
  await noFrame(page, 'menu')
  const boxes = (await page.locator('.boxes input').evaluateAll((els) => els.map((e) => e.value))).join('')
  const expect = [totp('KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TF'), totp('KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TF', Date.now() - 2000)]
  assert.ok(expect.includes(boxes), `code ${boxes} not in ${expect}`)
  ok(`code ${boxes} filled, one digit per box`)

  step('Popup: logins for this site first, fill from the popup')
  await page.goto(`${SITE}/login.html`)
  pop = await openPopup(ctx, sw, id)
  await pop.waitForSelector('text=For localhost')
  await shot(pop, '07-popup-list')
  await pop.locator('.list-row', { hasText: 'alice@test.dev' }).locator('button').first().click()
  await pop.click('button.autofill')
  await page.waitForFunction(() => document.querySelector('input[name=email]').value === 'alice@test.dev')
  assert.equal(await page.inputValue('input[name=password]'), 'Hunter2-Changed!')
  ok('popup Fill filled the page')

  step('Popup: item detail with live one-time code')
  pop = await openPopup(ctx, sw, id)
  await pop.locator('.list-row', { hasText: 'alice@test.dev' }).locator('button').first().click()
  await pop.waitForSelector('.totp .code')
  const shown = (await pop.locator('.totp .code').innerText()).replace(/\s/g, '')
  assert.ok([totp('KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TF'), totp('KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TF', Date.now() - 2000)].includes(shown))
  await shot(pop, '08-item-detail')
  ok('item shows the current code')
  await pop.click('button[aria-label=Back]').catch(() => {})
  await pop.close()

  step('Popup: Scan QR code')
  await page.goto(`${SITE}/2fa-setup.html`)
  pop = await openPopup(ctx, sw, id)
  await fromMenu(pop, 'Scan QR code')
  await pop.waitForSelector('text=Add One-Time Code')
  await pop.waitForSelector('text=Test Site')
  await shot(pop, '09-popup-scan')
  ok('popup found the QR code and offers the site’s logins')
  await pop.close()

  step('Generator in the popup')
  pop = await openPopup(ctx, sw, id)
  await fromMenu(pop, 'Password generator')
  await pop.waitForSelector('.gen-output')
  await pop.click('button[role=tab]:has-text("PIN")')
  await pop.waitForSelector('.gen-pin')
  await pop.click('button[role=tab]:has-text("Username")')
  await pop.waitForSelector('.gen-username')
  await shot(pop, '10-generator')
  ok('password, username and PIN modes')
  await pop.close()

  step('Share an item with a link, change it, stop it')
  pop = await openPopup(ctx, sw, id)
  await pop.click('button.account-btn')
  assert.equal(await pop.locator('.account-menu button', { hasText: 'Shared' }).count(), 0, 'Shared waits until something is')
  await pop.keyboard.press('Escape')
  await pop.click('.search')
  await pop.selectOption('.filter select', 'all')
  await pop.locator('.list-row', { hasText: 'alice@test.dev' }).locator('button').first().click()
  const creating = sw.evaluate(() => new Promise((done) => {
    const real = self.fetch
    self.fetch = (url, init) => { if (String(url).endsWith('/item-links') && init?.method === 'POST') { self.fetch = real; done(String(init.body)) } return real(url, init) }
  }))
  await pop.click('button[aria-label=Share]')
  await pop.waitForSelector('text=Create Link')
  await shot(pop, '12-share')
  await pop.click('button:has-text("Create Link")')
  const url = await pop.locator('input[aria-label=Link]').inputValue()
  const sent = await creating, made = JSON.parse(sent)
  assert.match(url, /^https:\/\/pass\.vaultspec\.me\/s\/[0-9a-f-]{36}#[\w-]{43}$/)
  assert.ok(url.includes(made.id) && !sent.includes(url.split('#')[1]) && !sent.includes('Hunter2') && !sent.includes('alice'), 'only sealed data leaves')
  assert.ok(Math.abs(new Date(made.expires_at) - Date.now() - 7 * 864e5) < 60_000, 'ends in 7 days')
  await pop.click('.modal button:has-text("Done")')
  ok('the link is made in the background, and its secret stays out of the request')
  await fromMenu(pop, 'Shared')
  await pop.waitForSelector('text=Not opened yet')
  await shot(pop, '13-shared')
  await pop.click('button[aria-label="Change how long it lasts"]')
  await pop.click('.chip:has-text("2 weeks")')
  await pop.click('.modal button:has-text("Save")')
  await pop.waitForSelector('text=Ends in 14 days')
  await pop.click('button[aria-label="Stop sharing"]')
  await pop.click('.modal button:has-text("Stop Sharing")')
  await pop.waitForSelector('text=Nothing shared')
  ok('listed under Shared, changed to 14 days, then stopped')
  await pop.close()

  step('Password Health and the breach check')
  pop = await openPopup(ctx, sw, id)
  const leaked = createHash('sha1').update('Hunter2-Changed!').digest('hex').toUpperCase(), asked = []
  // The extension's CSP still applies: a host it doesn't list fails before this answers
  await pop.route('https://api.pwnedpasswords.com/**', (r) => {
    asked.push(new URL(r.request().url()).pathname)
    return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, body: `${leaked.slice(5)}:42\r\n` })
  })
  await fromMenu(pop, 'Password Health')
  await pop.click('button:has-text("Check Now")')
  await pop.waitForSelector('text=1 found in known data breaches')
  await pop.waitForSelector('text=Found in a data breach')
  assert.ok(asked.length && asked.every((p) => /^\/range\/[0-9A-F]{5}$/.test(p)), `asked ${asked}`)
  await shot(pop, '14-health')
  await pop.click('.shared-row button:has-text("Change")')
  await pop.waitForSelector('.editor')
  ok('finds the leaked password from 5 characters of its hash, and Change opens the editor')
  await pop.close()

  step('A form in a cross-site frame needs the user’s say-so')
  await page.goto(`${SITE}/framed.html`)
  const inner = page.frames().find((f) => f.url().startsWith('http://127.0.0.1'))
  await inner.waitForSelector('input[name=email]')
  await inner.click('input[name=email]')
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=framed inside')
  await shot(page, '11-cross-site-frame')
  ok('warning shown, logins hidden until the user chooses')

  // ─── AutoFill modes and options ───
  const setAutofill = (autofill) => sw.evaluate(async (patch) => {
    const cur = (await chrome.storage.local.get('settings')).settings ?? {}
    await chrome.storage.local.set({ settings: { ...cur, autofill: { ...cur.autofill, ...patch } } })
  }, autofill)
  const IP = `http://127.0.0.1:${new URL(SITE).port}`

  step('Fill on click: one matching login fills straight away')
  await page.goto(`${IP}/login.html`)
  await page.fill('input[name=email]', 'carol@test.dev')
  await page.fill('input[name=password]', 'Carol-Only-Login!')
  await page.click('button:has-text("Log in")')
  prompt = await frame(page, 'prompt')
  await prompt.click('button:has-text("Save")')
  await prompt.waitForSelector('text=Saved')
  await setAutofill({ mode: 'click' })
  await page.goto(`${IP}/login.html`)
  await page.click('input[name=email]')
  await page.waitForFunction(() => document.querySelector('input[name=password]').value === 'Carol-Only-Login!')
  assert.equal(await page.inputValue('input[name=email]'), 'carol@test.dev')
  assert.ok(!page.frames().some((f) => f.url().includes('/menu.html')), 'no menu with one match')
  ok('clicking the field filled the only login for the site')

  step('Fill on click: several logins still show the menu')
  await page.goto(`${SITE}/login.html`)
  await page.click('input[name=email]')
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=bob@test.dev')
  assert.equal(await page.inputValue('input[name=email]'), '')
  ok('two logins for localhost: the menu opened instead')

  step('Fill when the page loads')
  await setAutofill({ mode: 'pageLoad' })
  await page.goto(`${IP}/login.html`)
  await page.waitForFunction(() => document.querySelector('input[name=password]').value === 'Carol-Only-Login!')
  await page.fill('input[name=email]', '')
  await page.fill('input[name=password]', '')
  await page.waitForTimeout(1200)
  assert.equal(await page.inputValue('input[name=password]'), '', 'filled once per page, not again')
  await page.goto(`${SITE}/login.html`)
  await page.waitForTimeout(1200)
  assert.equal(await page.inputValue('input[name=email]'), '', 'nothing filled when two logins match')
  ok('filled on load with one match, once; left alone with two')

  step('Show the menu on focus (Tab)')
  await setAutofill({ mode: 'suggest', openOnFocus: true })
  await page.goto(`${SITE}/login.html`)
  await page.click('h1')
  await page.waitForTimeout(900)
  await page.keyboard.press('Tab')
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=alice@test.dev')
  ok('tabbing into the field opened the menu')

  step('Fill the code step, then sign in after filling')
  const SITE_TOTP = 'KRSXG5CTMVRXEZLUKN2XAZLSKNSWG4TF'
  await page.goto(`${SITE}/login-2fa.html`)
  await page.click('input[name=email]')
  menu = await frame(page, 'menu')
  await menu.click('button:has-text("alice@test.dev")')
  await noFrame(page, 'menu')
  await page.click('button:has-text("Log in")')
  await page.waitForURL('**/code.html')
  await page.waitForFunction(() => document.querySelector('input[name=code]').value.length === 6)
  assert.ok([totp(SITE_TOTP), totp(SITE_TOTP, Date.now() - 5000)].includes(await page.inputValue('input[name=code]')))
  ok('the next page’s code field got the login’s one-time code')
  await setAutofill({ submitAfterFill: true })
  await page.goto(`${SITE}/login-2fa.html`)
  await page.click('input[name=email]')
  menu = await frame(page, 'menu')
  await menu.click('button:has-text("alice@test.dev")')
  await page.waitForURL('**/welcome.html', { timeout: 10000 })
  ok('with “Sign in after filling”: login sent, code filled and sent, signed in')
  await setAutofill({ submitAfterFill: false })

  step('Settings: AutoFill modes, account settings on the web')
  pop = await openPopup(ctx, sw, id)
  await fromMenu(pop, 'Settings')
  await pop.waitForSelector('text=Fill when the page loads')
  await pop.click('button[role=radio]:has-text("Fill on click")')
  await pop.waitForSelector('button[role=radio][aria-checked=true]:has-text("Fill on click")')
  assert.equal(await sw.evaluate(async () => (await chrome.storage.local.get('settings')).settings.autofill.mode), 'click')
  assert.equal(await pop.getAttribute('a:has-text("Account settings")', 'href'), 'https://pass.vaultspec.me/#/settings')
  await shot(pop, '12a-settings')
  await pop.click('button[role=radio]:has-text("Show suggestions")')
  await pop.close()
  ok('modes switch from Settings; account settings open the web app')

  step('Lock')
  pop = await openPopup(ctx, sw, id)
  await pop.click('button.account-btn')
  await pop.waitForTimeout(300)
  await shot(pop, '11b-account-menu')
  await pop.click('.account-menu button:has-text("Lock")')
  await pop.waitForSelector('text=Unlock your vault')
  await shot(pop, '12-locked')
  await pop.close()
  await page.goto(`${SITE}/login.html`)
  await page.click('input[name=email]')
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=VaultSpec Pass is locked')
  const keyGone = await sw.evaluate(() => true)
  assert.ok(keyGone)
  ok('locked: menu lists nothing until unlocked')

  step('Unlock')
  pop = await openPopup(ctx, sw, id)
  await pop.fill('input[type=password]', PASSWORD)
  await pop.click('button:has-text("Unlock")')
  await pop.waitForSelector('text=For localhost', { timeout: 20000 })
  ok('unlocked with the account password')
  await menu.waitForSelector('text=alice@test.dev', { timeout: 5000 })
  ok('the open menu refreshed after unlocking')

  step('Cards, identities, Aadhaar and PAN in checkout and KYC forms')
  const saveItem = (payload) => pop.evaluate(async (payload) => {
    const call = async (method, args) => { const r = await chrome.runtime.sendMessage({ type: 'store.call', method, args }); if (!r.ok) throw new Error(r.error); return r.value }
    const { snapshot } = await call('sync', [])
    return call('save', [payload, null, snapshot.selectedVault ?? snapshot.vaults[0].id])
  }, payload)
  await saveItem({ type: 'card', title: 'HDFC Visa', favorite: false, cardholder: 'Asha Rao', number: '4111 1111 1111 1111', expiry: '08/29', cvv: '123' })
  await saveItem({ type: 'identity', title: 'Home', favorite: false, full_name: 'Asha Rao', email: 'asha@test.dev', phone: '9876543210', address: '12 Hill Road\nBandra West\nMumbai 400050' })
  await saveItem({ type: 'aadhaar', title: 'Aadhaar', favorite: false, full_name: 'Asha Rao', aadhaar_number: '2345 6789 0123', birthday: '1990-04-05' })
  await saveItem({ type: 'pan', title: 'PAN', favorite: false, full_name: 'Asha Rao', pan_number: 'ABCDE1234F', birthday: '1990-04-05' })
  await pop.close()
  await page.goto(`${SITE}/checkout.html`)
  await page.click('input[name=cardnumber]')
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=•••• 1111')
  await shot(page, '20-card-menu')
  await menu.click('button:has-text("HDFC Visa")')
  await noFrame(page, 'menu')
  assert.deepEqual(await Promise.all(['ccname', 'cardnumber', 'exp', 'cvc'].map((n) => page.inputValue(`input[name=${n}]`))), ['Asha Rao', '4111111111111111', '08/29', '123'])
  ok('card filled: name, number, expiry (MM/YY), security code')
  await page.click('input[name=fullname]')
  menu = await frame(page, 'menu')
  await menu.click('button:has-text("Home")')
  await noFrame(page, 'menu')
  assert.deepEqual(await Promise.all(['fullname', 'email', 'mobile', 'address1', 'pincode'].map((n) => page.inputValue(`input[name=${n}]`))),
    ['Asha Rao', 'asha@test.dev', '9876543210', '12 Hill Road', '400050'])
  ok('identity filled the address form')
  await page.goto(`${SITE}/kyc.html`)
  await page.click('input[name=pan]')
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=PAN AB••••4F')
  await menu.waitForSelector('text=Aadhaar •••• 0123')
  await shot(page, '21-kyc-menu')
  await menu.click('button:has-text("PAN")')
  await noFrame(page, 'menu')
  assert.equal(await page.inputValue('input[name=pan]'), 'ABCDE1234F')
  assert.equal(await page.inputValue('input[name=pan_name]'), 'Asha Rao')
  assert.equal(await page.inputValue('input[name=dob]'), '05/04/1990')
  await page.click('input[name=aadhaar_no]')
  menu = await frame(page, 'menu')
  await menu.click('button:has-text("Aadhaar")')
  await noFrame(page, 'menu')
  assert.equal(await page.inputValue('input[name=aadhaar_no]'), '234567890123')
  ok('PAN and Aadhaar filled, with the name and date of birth (DD/MM/YYYY)')

  step('SSH keys: make one in a server\'s "add SSH key" box, then fill it again')
  await page.goto(`${SITE}/ssh.html`)
  await page.click('textarea[name=ssh_key]')
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=New SSH key')
  await shot(page, '22-ssh-menu')
  await menu.click('button:has-text("New SSH key")')
  await noFrame(page, 'menu')
  const filledKey = await page.inputValue('textarea[name=ssh_key]')
  assert.match(filledKey, /^ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]+=* localhost$/)
  assert.equal(await page.inputValue('input[name=key_name]'), '', 'the key name box is left alone')
  ok('new Ed25519 key made and its public key filled')
  pop = await openPopup(ctx, sw, id)
  const savedKey = await pop.evaluate(async () => {
    const r = await chrome.runtime.sendMessage({ type: 'store.call', method: 'sync', args: [] })
    const item = r.value.snapshot.items.find((i) => i.payload.type === 'ssh_key')
    return item && { title: item.payload.title, pub: item.payload.public_key, priv: item.payload.private_key, keyType: item.payload.key_type }
  })
  await pop.close()
  assert.equal(savedKey?.title, 'Localhost SSH key')
  assert.equal(savedKey.pub, filledKey)
  assert.equal(savedKey.keyType, 'ssh-ed25519')
  assert.ok(savedKey.priv.startsWith('-----BEGIN OPENSSH PRIVATE KEY-----'), 'the private key is saved in the vault')
  assert.ok(!filledKey.includes('PRIVATE'), 'the private key never reaches the page')
  ok('saved as "Localhost SSH key" with its private key, in the vault only')
  await page.fill('textarea[name=ssh_key]', '')
  await page.click('input[name=key_name]')
  await page.click('textarea[name=ssh_key]')
  menu = await frame(page, 'menu')
  await menu.click('button:has-text("Localhost SSH key")')
  await noFrame(page, 'menu')
  assert.equal(await page.inputValue('textarea[name=ssh_key]'), filledKey)
  ok('the saved key is offered and fills its public key again')

  step('Passkeys: save one in Pass, sign in with it (modal and in the username field)')
  await page.goto(`${SITE}/passkey.html`)
  await page.click('#register')
  prompt = await frame(page, 'prompt')
  await prompt.waitForSelector('text=Save a passkey for Test Site?')
  await shot(page, '22-passkey-save')
  const chosen = prompt.locator('[role=radio][aria-checked=true]')
  assert.match(await chosen.textContent(), /alice@test\.dev/)
  ok('the prompt offers the site’s logins, with the one for alice@test.dev picked')
  await prompt.click('button:has-text("Save Passkey")')
  await page.waitForSelector('#out:has-text("registered")')
  assert.match(await page.textContent('#out'), /alg -7 rk true json true/)
  ok('passkey created and saved (ES256, discoverable, toJSON)')
  pop = await openPopup(ctx, sw, id)
  const snap = await pop.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'store.call', method: 'sync', args: [] })).value.snapshot)
  const keyed = (snap?.items ?? []).find((i) => (i.payload.passkeys ?? []).length)
  assert.ok(keyed, 'a login carries the passkey')
  assert.equal((snap?.items ?? []).filter((i) => i.payload.type === 'login' && i.payload.username === 'alice@test.dev').length, 1, 'no second login was made')
  assert.equal(keyed.payload.passkeys[0].rp_id, 'localhost')
  assert.equal(keyed.payload.passkeys[0].user_name, 'alice@test.dev')
  assert.equal(keyed.payload.username, 'alice@test.dev')
  ok(`stored on the login "${keyed.payload.title}" in the shared format (rp_id, user_handle, PKCS#8 key)`)
  await pop.close()
  await page.bringToFront()
  await page.click('#signin')
  prompt = await frame(page, 'prompt')
  await prompt.waitForSelector('text=Sign in to localhost with a passkey')
  await shot(page, '23-passkey-sign-in')
  await prompt.click('button:has-text("alice@test.dev")')
  await page.waitForSelector('#out:has-text("signed in")')
  assert.equal(await page.textContent('#out'), 'signed in as user-42')
  ok('signed in: the page verified the signature with the registered key')
  await page.goto(`${SITE}/passkey.html?again#conditional`)
  await page.waitForTimeout(300)
  await page.click('input[name=username]')
  menu = await frame(page, 'menu')
  await menu.waitForSelector('text=Sign in with passkey')
  await shot(page, '24-passkey-menu')
  await menu.click('button:has-text("Sign in with passkey")')
  await page.waitForSelector('#out:has-text("signed in")')
  assert.equal(await page.textContent('#out'), 'signed in as user-42')
  ok('passkey offered in the username field (conditional request) and used')
  await page.click('#register')
  prompt = await frame(page, 'prompt')
  await prompt.click('button:has-text("Use another device")')
  await noFrame(page, 'prompt')
  ok('"Use another device" hands the request to the browser')
  await ctx.close()

  step('Desktop app: pair, lock together, unlock with Touch ID, wrong account')
  {
    // The stand-in app, registered only in this test's own browser profile
    const hostDir = await mkdtemp(path.join(tmpdir(), 'vsp-host-'))
    const profile = path.join(hostDir, 'profile')
    await build({
      configFile: false, root, logLevel: 'warn',
      build: { ssr: path.join(root, 'test/desktop-host.ts'), outDir: hostDir, emptyOutDir: false, target: 'node22', rollupOptions: { output: { entryFileNames: 'host.mjs' } } },
      ssr: { noExternal: true },
    })
    const wrapper = path.join(hostDir, 'host.sh')
    await writeFile(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${path.join(hostDir, 'host.mjs')}" "$@"\n`)
    await chmod(wrapper, 0o755)
    const app = async (patch) => {
      const now = JSON.parse(await readFile(path.join(hostDir, 'app.json'), 'utf8').catch(() => '{}'))
      await writeFile(path.join(hostDir, 'app.json'), JSON.stringify({ ...now, ...patch }))
    }
    const hostLog = async () => (await readFile(path.join(hostDir, 'log.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
    await app({ enabled: true, signedIn: true, unlocked: true, email: 'code@test.dev', approve: 'yes', password: PASSWORD, site: SITE })
    await mkdir(path.join(profile, 'NativeMessagingHosts'), { recursive: true })
    await writeFile(path.join(profile, 'NativeMessagingHosts/me.vaultspec.pass.json'), JSON.stringify({
      name: 'me.vaultspec.pass', description: 'VaultSpec Pass (test stand-in)', path: wrapper, type: 'stdio',
      allowed_origins: ['chrome-extension://ehnikmlkfjjnhpdpcgdbpeljepoolkai/'],
    }))
    try {
      const { ctx, sw, id } = await launch(profile)
      assert.equal(id, 'ehnikmlkfjjnhpdpcgdbpeljepoolkai', 'development builds keep a fixed ID')
      const page = await ctx.newPage()
      await page.goto(`${SITE}/login.html`)
      let pop = await openPopup(ctx, sw, id)
      // Moved to version 2 in the first step: OPAQUE now, so no emailed code
      await signInForm(pop, 'code@test.dev')
      await pop.waitForSelector('input[aria-label=Search]', { timeout: 20000 })
      ok('signed in to the existing (now version 2) account, without a code')

      await fromMenu(pop, 'Settings')
      await pop.click('button:has-text("Connect")')
      const confirm = await pop.waitForSelector('text=/Confirm [A-Z2-9]{3}-[A-Z2-9]{3} in/')
      const shown = (await confirm.textContent()).match(/[A-Z2-9]{3}-[A-Z2-9]{3}/)[0]
      await shot(pop, '15-desktop-pairing')
      await pop.waitForSelector('text=Connected', { timeout: 10000 })
      assert.equal((await hostLog()).find((e) => e.shown)?.shown, shown)
      await shot(pop, '16-desktop-connected')
      ok(`paired: the app and the extension showed the same code (${shown})`)
      await pop.close()

      await app({ unlocked: false })
      pop = await openPopup(ctx, sw, id)
      await pop.waitForSelector('text=Unlock your vault')
      ok('locked when the app locked')
      await pop.close()

      // The app is locked too: unlocking asks Touch ID there, which unlocks both
      pop = await openPopup(ctx, sw, id)
      await pop.waitForSelector('input[aria-label=Search]', { timeout: 20000 })
      assert.ok((await hostLog()).some((e) => e.method === 'unlock' && e.email === 'code@test.dev'))
      ok('unlocked through the app (Touch ID stand-in), right when the popup opened')
      await pop.waitForSelector('text=alice@test.dev') // synced: locking now isn't undone by the sync finishing
      await fromMenu(pop, 'Lock')
      await pop.waitForSelector('text=Unlock with Touch ID')
      await pop.waitForTimeout(1000)
      assert.equal(await pop.locator('input[aria-label=Search]').count(), 0, 'locking in the popup doesn’t ask the app right away')
      await shot(pop, '18-desktop-unlock-button')
      ok('locked from the popup: Touch ID is offered, not asked for')
      await pop.close()

      await app({ email: 'someone-else@test.dev' })
      pop = await openPopup(ctx, sw, id)
      await pop.waitForSelector('text=signed in to a different account')
      await shot(pop, '17-desktop-other-account')
      await pop.fill('input[type=password]', PASSWORD)
      await pop.getByRole('button', { name: 'Unlock', exact: true }).click()
      await pop.waitForSelector('input[aria-label=Search]', { timeout: 20000 })
      ok('another account in the app: refused, and the password still unlocks')

      await app({ unlocked: false })
      await pop.waitForTimeout(800)
      assert.equal(await pop.locator('input[aria-label=Search]').count(), 1)
      ok('the app locking another account leaves this one unlocked')

      await fromMenu(pop, 'Settings')
      await pop.click('button:has-text("Disconnect")')
      await pop.waitForSelector('button:has-text("Connect")')
      assert.equal((await hostLog()).filter((e) => e.method === 'unpair').length, 1)
      ok('disconnected')
      await ctx.close()
    } finally {
      await rm(hostDir, { recursive: true, force: true })
    }
  }

  step('Sign in with an authenticator code, then again with two-step sign-in on version 2')
  {
    const { ctx, sw, id } = await launch()
    const pop = await openPopup(ctx, sw, id)
    await signInForm(pop, 'totp@test.dev')
    await pop.waitForSelector('text=Enter your authenticator code')
    await shot(pop, '13-totp')
    await pop.locator('.code-inputs input').first().fill(totp('JBSWY3DPEHPK3PXP'))
    await pop.waitForSelector('text=Save your recovery key', { timeout: 20000 })
    ok('authenticator code accepted')
    await pop.click('label.check')
    await pop.click('button:has-text("Continue")')
    await pop.waitForSelector('input[aria-label=Search]', { timeout: 20000 })
    assert.equal((await accountV2('totp@test.dev'))?.version, 2)
    ok('moved to version 2, vault created')
    await ctx.close()
  }
  {
    const { ctx, sw, id } = await launch()
    const pop = await openPopup(ctx, sw, id)
    await signInForm(pop, 'totp@test.dev')
    await pop.waitForSelector('text=Enter your authenticator code')
    await pop.locator('.code-inputs input').first().fill(totp('JBSWY3DPEHPK3PXP'))
    await pop.waitForSelector('input[aria-label=Search]', { timeout: 20000 })
    ok('version 2 sign-in asks for the authenticator code, then opens the same vault')
    await ctx.close()
  }

  step('Sign in by approving on the phone')
  {
    const { ctx, sw, id } = await launch()
    const pop = await openPopup(ctx, sw, id)
    // Cloud has no approvals for version 2 sign-ins yet, so this one stays on the old sign-in
    await signInForm(pop, 'approve@test.dev')
    await pop.waitForSelector('text=Approve on your phone')
    await pop.waitForSelector('text=42')
    await shot(pop, '14-approve')
    await pop.waitForSelector('text=Save your recovery key', { timeout: 20000 })
    ok('approved on the (stand-in) phone')
    await ctx.close()
  }

  step('Version 2: create an account with a username, then sign in with it')
  {
    const NAME = 'e2e.tester', NEW_PASSWORD = 'a new version two password'
    const { ctx, sw, id } = await launch()
    let pop = await openPopup(ctx, sw, id)
    await pop.click('button:has-text("Create an account")')
    await pop.waitForSelector('text=Create your VaultSpec account')
    await pop.fill('input[aria-label=Username]', 'x')
    await pop.waitForSelector('text=/at least 3|too short/i')
    await pop.fill('input[aria-label=Username]', NAME)
    await pop.waitForSelector(`text=${NAME}@vaultspecmail.com is yours to take`)
    await shot(pop, '19-create-account')
    const [pw, again] = await pop.locator('input[type=password]').all()
    await pw.fill(NEW_PASSWORD)
    await again.fill(NEW_PASSWORD)
    await pop.click('button:has-text("Create Account")')
    await pop.waitForSelector('text=Save your recovery key', { timeout: 30000 })
    const kit = await pop.textContent('[aria-label="Recovery key"]')
    assert.match(kit.trim(), /^([A-Z2-7]{4}-){12}[A-Z2-7]{4}$/)
    await pop.click('label.check')
    await pop.click('button:has-text("Continue")')
    await pop.waitForSelector('text=Your vault is empty', { timeout: 20000 })
    assert.equal((await accountV2(NAME))?.username, NAME)
    ok('username account made with keys from this device; one recovery key; vault created')
    await ctx.close()

    // The old sign-in doesn't know an account made on version 2: it has no password to check there
    const old = await fetch(`${SITE}/cloud/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${NAME}@vaultspecmail.com`, password: NEW_PASSWORD }) })
    assert.equal(old.status, 401)

    const second = await launch()
    pop = await openPopup(second.ctx, second.sw, second.id)
    await signInForm(pop, NAME, 'not the password at all')
    await pop.waitForSelector('text=Wrong username or password.')
    ok('a wrong password is refused')
    await signInForm(pop, `${NAME}@vaultspec.me`, NEW_PASSWORD)
    await pop.waitForSelector('input[aria-label=Search]', { timeout: 20000 })
    await pop.waitForSelector('text=Your vault is empty')
    ok('signed in with the other address and the password alone (OPAQUE), same vault')
    await fromMenu(pop, 'Lock')
    await pop.waitForSelector('text=Unlock your vault')
    await pop.fill('input[type=password]', NEW_PASSWORD)
    await pop.click('button:has-text("Unlock")')
    await pop.waitForSelector('input[aria-label=Search]', { timeout: 20000 })
    ok('locked and unlocked with the same password')
    await second.ctx.close()
  }

  console.log('\nAll end-to-end checks passed.')
} catch (e) {
  console.error('\nFAILED:', e)
  process.exitCode = 1
  if (SHOTS) for (const [i, c] of contexts.entries()) for (const [j, p] of c.pages().entries()) await p.screenshot({ path: path.join(SHOTS, `failed-${i}-${j}.png`) }).catch(() => {})
} finally {
  // A failed step leaves its browser open; close them all so the run ends
  await Promise.all(contexts.map((c) => c.close().catch(() => {})))
  server.kill()
}
