/**
 * Store screenshots and promo tiles, made from the end-to-end run's screenshots of the local test site.
 *
 *   node scripts/store-images.mjs          runs `npm run e2e` (screenshots into store/raw), then writes store/*.png
 *   node scripts/store-images.mjs --skip   reuses store/raw from the last run
 *
 * Chrome Web Store sizes: screenshots 1280×800, small promo tile 440×280, marquee 1400×560.
 */
import { chromium } from 'playwright'
import { spawnSync } from 'node:child_process'
import { readFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const RAW = path.join(root, 'store/raw')
const OUT = path.join(root, 'store')
await mkdir(RAW, { recursive: true })

if (!process.argv.includes('--skip')) {
  const run = spawnSync('npm', ['run', 'e2e'], { cwd: root, stdio: 'inherit', env: { ...process.env, SHOTS: RAW } })
  if (run.status !== 0) process.exit(run.status ?? 1)
}

const img = async (name) => `data:image/png;base64,${(await readFile(path.join(RAW, `${name}.png`))).toString('base64')}`
const icon = `data:image/png;base64,${(await readFile(path.join(root, 'pass-fe/brand/vaultspec-pass-icon-rounded-1024.png'))).toString('base64')}`

const css = `
  * { box-sizing: border-box; margin: 0 }
  body { font-family: -apple-system, "SF Pro Display", "Inter", system-ui, sans-serif; color: #18181b; overflow: hidden }
  .stage { position: relative; width: 100vw; height: 100vh; display: flex; align-items: center; gap: 56px; padding: 0 72px;
    background: radial-gradient(1200px 700px at 85% 10%, #ffe3d9 0%, transparent 60%), radial-gradient(900px 600px at 10% 100%, #ffe0ec 0%, transparent 60%), #f6f6f8 }
  .copy { flex: 1; min-width: 0 }
  .brand { display: flex; align-items: center; gap: 12px; font-weight: 650; font-size: 22px; margin-bottom: 28px }
  .brand img { width: 44px; height: 44px }
  h1 { font-size: 50px; line-height: 1.08; letter-spacing: -0.02em; font-weight: 750 }
  h1 em { font-style: normal; background: linear-gradient(90deg, #d83a16, #d41f63); -webkit-background-clip: text; color: transparent }
  p { margin-top: 20px; font-size: 21px; line-height: 1.45; color: #55555c; max-width: 30ch }
  .shots { display: flex; gap: 28px; align-items: flex-start }
  .shot { border-radius: 18px; overflow: hidden; box-shadow: 0 30px 70px -20px rgba(40, 20, 30, .35), 0 0 0 1px rgba(0,0,0,.06); background: #fff }
  .shot img { display: block }
  .page img { width: 100%; }
`

/** A page screenshot, shrunk into a card under a caption. */
const pageShot = (src, title, text) => `
  <div class="stage" style="flex-direction:column;justify-content:flex-start;align-items:center;gap:26px;padding:36px 0 0">
    <div style="display:flex;align-items:center;gap:22px;width:1000px">
      <img src="${icon}" style="width:58px;height:58px">
      <div><h1 style="font-size:38px">${title}</h1><p style="margin-top:6px;font-size:19px;max-width:none">${text}</p></div>
    </div>
    <div class="shot" style="width:1000px;height:625px"><img src="${src}" style="width:1000px"></div>
  </div>`

const popups = (title, text, ...srcs) => `
  <div class="stage">
    <div class="copy"><div class="brand"><img src="${icon}">VaultSpec Pass</div><h1>${title}</h1><p>${text}</p></div>
    <div class="shots">${srcs.map((s) => `<div class="shot"><img src="${s}" style="width:342px"></div>`).join('')}</div>
  </div>`

const tile = (w, h, big) => `
  <div style="width:${w}px;height:${h}px;display:flex;align-items:center;gap:${big ? 40 : 18}px;padding:0 ${big ? 110 : 34}px;
    background:radial-gradient(${w}px ${h * 1.6}px at 90% 0%, #ff5a36 0%, transparent 55%), radial-gradient(${w}px ${h * 1.6}px at 100% 100%, #ff2e7e 0%, transparent 60%), #151517;color:#fff">
    <img src="${icon}" style="width:${big ? 150 : 84}px;height:${big ? 150 : 84}px;filter:drop-shadow(0 12px 24px rgba(0,0,0,.4))">
    <div>
      <div style="font-weight:750;font-size:${big ? 64 : 32}px;letter-spacing:-0.02em;line-height:1.05">VaultSpec Pass</div>
      <div style="margin-top:${big ? 14 : 8}px;font-size:${big ? 28 : 16}px;line-height:1.35;color:rgba(255,255,255,.82);max-width:${big ? 26 : 16}em">
        Passwords and one-time codes, end-to-end encrypted, filled where you sign in.</div>
    </div>
  </div>`

/** The two-column popup (760 px), shown at nearly its own size beside the caption. */
const widePopup = (title, text, src) => `
  <div class="stage" style="gap:48px;padding:0 60px">
    <div class="copy"><div class="brand"><img src="${icon}">VaultSpec Pass</div><h1>${title}</h1><p>${text}</p></div>
    <div class="shot" style="flex:none"><img src="${src}" style="width:740px"></div>
  </div>`

// Chrome shows up to 5 screenshots (the first five here); Firefox takes them all
const shots = [
  ['screenshot-1-fill.png', 1280, 800, pageShot(await img('04-inline-menu'), 'Fill from the field', 'Click a sign-in field to see the logins saved for that site.')],
  ['screenshot-2-autofill.png', 1280, 800, popups('AutoFill, <em>your way</em>', 'Pick from a menu, fill on click, or have sign-in forms filled as the page loads. Even the code step.', await img('12a-settings'))],
  ['screenshot-3-touch-id.png', 1280, 800, popups('Unlock with <em>Touch ID</em>', 'Connect VaultSpec Pass for Mac to unlock with Touch ID, and lock both together.', await img('18-desktop-unlock-button'), await img('16-desktop-connected'))],
  ['screenshot-4-save.png', 1280, 800, pageShot(await img('03-save-prompt'), 'Save as you sign in', 'New and changed passwords are offered for saving, so the vault stays current.')],
  ['screenshot-5-popup.png', 1280, 800, widePopup('Your vault, <em>a click away</em>', 'Logins for the site you’re on come first. Autofill, copy, and see live 2FA codes.', await img('08-item-detail'))],
  ['screenshot-6-scan.png', 1280, 800, pageShot(await img('06-scan-result'), 'Scan the 2FA QR code', 'Add a site’s one-time code to your login from its setup page. No phone needed.')],
  ['screenshot-7-signup.png', 1280, 800, pageShot(await img('05-suggested-password'), 'Strong passwords on sign-up', 'New-password fields get a strong suggestion, filled into both fields.')],
  ['screenshot-8-passkeys.png', 1280, 800, pageShot(await img('22-passkey-save'), 'Passkeys, <em>everywhere</em>', 'Save a site’s passkey in VaultSpec Pass and sign in with it on your phone and computer too.')],
  ['screenshot-9-cards.png', 1280, 800, pageShot(await img('21-kyc-menu'), 'Cards, addresses, <em>Aadhaar and PAN</em>', 'Checkout, address and KYC forms filled from your vault in one click.')],
  ['promo-small-440x280.png', 440, 280, tile(440, 280, false)],
  ['promo-marquee-1400x560.png', 1400, 560, tile(1400, 560, true)],
]

const browser = await chromium.launch({ channel: 'chromium' })
try {
  for (const [name, width, height, body] of shots) {
    const page = await browser.newPage({ viewport: { width, height } })
    await page.setContent(`<!doctype html><html><head><style>${css}</style></head><body>${body}</body></html>`)
    await page.waitForLoadState('networkidle')
    await page.screenshot({ path: path.join(OUT, name) })
    await page.close()
    console.log(`store/${name}`)
  }
} finally { await browser.close() }
