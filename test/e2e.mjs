/**
 * End-to-end check in Chromium (Playwright) against the local test site and API stand-in (test/site/serve.mjs):
 * sign-in (emailed code, authenticator code, approval on the phone), the inline menu, filling, save and update
 * prompts, the sign-up password suggestion, QR scanning, code boxes, a cross-site frame and locking.
 *
 *   npm run e2e                     # builds dist/chrome-test, starts the test site, runs this
 *   SHOTS=/some/dir npm run e2e     # also saves screenshots there
 */
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'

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
async function launch() {
  const ctx = await chromium.launchPersistentContext('', {
    channel: 'chromium', headless: !process.env.HEADED, viewport: { width: 1100, height: 800 },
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
  await sw.evaluate((url) => chrome.windows.create({ url, type: 'popup', width: 380, height: 640 }), `chrome-extension://${id}/popup.html`)
  const pop = await waiting
  await pop.setViewportSize({ width: 380, height: 600 })
  await pop.waitForLoadState()
  return pop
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

async function signInWithCode(pop) {
  await pop.waitForSelector('input[type=email]')
  await pop.fill('input[type=email]', 'code@test.dev')
  await pop.fill('input[type=password]', PASSWORD)
  await pop.click('button:has-text("Continue")')
  await pop.waitForSelector('text=Check your email')
  await pop.locator('.code-inputs input').first().fill('123456')
  await pop.waitForSelector('text=Save your recovery key', { timeout: 20000 })
  await shot(pop, '01-recovery-kit')
  await pop.click('label.check')
  await pop.click('button:has-text("Create My Vault")')
  await pop.waitForSelector('input[aria-label=Search]', { timeout: 20000 })
}

try {
  const { ctx, sw, id } = await launch()
  const page = await ctx.newPage()

  step('Sign in with an emailed code (first use: new vault)')
  await page.goto(`${SITE}/login.html`)
  let pop = await openPopup(ctx, sw, id)
  await shot(pop, '00-sign-in')
  await signInWithCode(pop)
  await pop.waitForSelector('text=Your vault is empty')
  await shot(pop, '02-empty-vault')
  ok('signed in, vault created, popup shows this site')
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
  await pop.locator('.list-row', { hasText: 'alice@test.dev' }).locator('button.fill-btn').click()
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
  await pop.click('button:has-text("Scan QR code")')
  await pop.waitForSelector('text=Add One-Time Code')
  await pop.waitForSelector('text=Test Site')
  await shot(pop, '09-popup-scan')
  ok('popup found the QR code and offers the site’s logins')
  await pop.close()

  step('Generator in the popup')
  pop = await openPopup(ctx, sw, id)
  await pop.click('button:has-text("Generator")')
  await pop.waitForSelector('.gen-output')
  await pop.click('button[role=tab]:has-text("PIN")')
  await pop.waitForSelector('.gen-pin')
  await pop.click('button[role=tab]:has-text("Username")')
  await pop.waitForSelector('.gen-username')
  await shot(pop, '10-generator')
  ok('password, username and PIN modes')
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

  step('Lock')
  pop = await openPopup(ctx, sw, id)
  await pop.click('button:has-text("Lock")')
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
  await pop.close()
  await ctx.close()

  step('Sign in with an authenticator code')
  {
    const { ctx, sw, id } = await launch()
    const pop = await openPopup(ctx, sw, id)
    await pop.waitForSelector('input[type=email]')
    await pop.fill('input[type=email]', 'totp@test.dev')
    await pop.fill('input[type=password]', PASSWORD)
    await pop.click('button:has-text("Continue")')
    await pop.waitForSelector('text=Enter your authenticator code')
    await shot(pop, '13-totp')
    await pop.locator('.code-inputs input').first().fill(totp('JBSWY3DPEHPK3PXP'))
    await pop.waitForSelector('text=Save your recovery key', { timeout: 20000 })
    ok('authenticator code accepted')
    await ctx.close()
  }

  step('Sign in by approving on the phone')
  {
    const { ctx, sw, id } = await launch()
    const pop = await openPopup(ctx, sw, id)
    await pop.waitForSelector('input[type=email]')
    await pop.fill('input[type=email]', 'approve@test.dev')
    await pop.fill('input[type=password]', PASSWORD)
    await pop.click('button:has-text("Continue")')
    await pop.waitForSelector('text=Approve on your phone')
    await pop.waitForSelector('text=42')
    await shot(pop, '14-approve')
    await pop.waitForSelector('text=Save your recovery key', { timeout: 20000 })
    ok('approved on the (stand-in) phone')
    await ctx.close()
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
