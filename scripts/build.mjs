/**
 * Builds the extension for Chrome, Firefox and Safari: dist/<browser>/ is a loadable unpacked extension.
 *
 *   node scripts/build.mjs                 # all three
 *   node scripts/build.mjs chrome          # one
 *   PASS_API=… CLOUD_API=… node scripts/build.mjs   # against other servers (e.g. a local backend)
 *   ALL_SITES=1 DIST_NAME=chrome-test …             # test build (see test/e2e.mjs)
 *
 * Three Vite builds share one output: the extension pages (popup/side panel, inline menu, prompt), the background
 * and the content script. The last two are single files with no imports, so every browser can load them.
 */
import { build } from 'vite'
import react from '@vitejs/plugin-react'
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const web = path.resolve(root, 'pass-fe/web/src')
const out = path.join(root, 'dist/.build')
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))

const PASS_API = process.env.PASS_API ?? 'https://pass-api.vaultspec.in'
const CLOUD_API = process.env.CLOUD_API ?? 'https://api.vaultspec.in/v1'
/** Cloud's root, for VaultSpec accounts version 2 (/v2/*): the same server as CLOUD_API, without /v1. */
const ACCOUNT_API = process.env.ACCOUNT_API ?? CLOUD_API.replace(/\/v1\/?$/, '')
const ATTACHMENTS = 'https://*.t3.storageapi.dev'
/** Password Health's breach check, when the user starts it: the first 5 characters of a hash, never a password. */
const BREACHES = 'https://api.pwnedpasswords.com'
const targets = process.argv.slice(2).filter((a) => !a.startsWith('-'))
const browsers = targets.length ? targets : ['chrome', 'firefox', 'safari']

const define = {
  'import.meta.env.VITE_PASS_API': JSON.stringify(PASS_API),
  'import.meta.env.VITE_CLOUD_API': JSON.stringify(CLOUD_API),
  'import.meta.env.VITE_ACCOUNT_API': JSON.stringify(ACCOUNT_API),
  'process.env.NODE_ENV': JSON.stringify('production'),
}
const dedupe = ['@noble/hashes', '@noble/curves', '@noble/post-quantum', '@noble/ciphers', '@serenity-kit/opaque', 'hash-wasm', 'jsqr', 'react', 'react-dom', 'lucide-react', 'fflate', 'uqr']

/** Who can open a vault is managed on the web, like the account's other settings (src/pages/popup/Sharing.tsx). */
const webSharing = {
  name: 'vaultspec-web-sharing',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer) return null
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
    if (resolved && path.resolve(resolved.id) === path.join(web, 'screens/Sharing.tsx')) return path.join(root, 'src/pages/popup/Sharing.tsx')
    return null
  },
}

/** In extension pages, the web screens' store is the background's, reached by messages (src/pages/remoteStore.ts). */
const remoteStore = {
  name: 'vaultspec-remote-store',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer || importer.endsWith('remoteStore.ts')) return null
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
    if (resolved && path.resolve(resolved.id) === path.join(web, 'lib/store.ts')) return path.join(root, 'src/pages/remoteStore.ts')
    return null
  },
}

/** Argon2 runs where the vault is (the background), directly: a service worker can't start the web app's KDF worker. */
const directKdf = {
  name: 'vaultspec-direct-kdf',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (!importer) return null
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true })
    if (resolved && path.resolve(resolved.id) === path.join(web, 'crypto/kdf.ts')) return path.join(root, 'src/background/kdf.ts')
    return null
  },
}

const common = { configFile: false, root, logLevel: 'warn', define, resolve: { dedupe }, publicDir: false }

await rm(out, { recursive: true, force: true })

await build({
  ...common,
  plugins: [remoteStore, webSharing, directKdf, react()],
  base: './',
  build: {
    outDir: out, emptyOutDir: true, target: 'es2022', sourcemap: false, modulePreload: false,
    rollupOptions: { input: { popup: path.join(root, 'popup.html'), menu: path.join(root, 'menu.html'), prompt: path.join(root, 'prompt.html') } },
  },
})

for (const [name, entry] of [['background', 'src/background/index.ts'], ['content', 'src/content/index.ts'], ['webauthn', 'src/content/webauthn.ts']]) {
  await build({
    ...common,
    plugins: [directKdf],
    build: {
      outDir: out, emptyOutDir: false, target: 'es2022', sourcemap: false, copyPublicDir: false,
      lib: { entry: path.join(root, entry), formats: ['iife'], name: `vaultspec_${name}`, fileName: () => `${name}.js` },
    },
  })
}

const origin = (u) => new URL(u).origin
const csp = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  `connect-src 'self' ${[...new Set([PASS_API, CLOUD_API, ACCOUNT_API].map(origin))].join(' ')} ${ATTACHMENTS} ${BREACHES}`,
  "img-src 'self' data: blob: https:",   // a login's icon comes from its own site
  "style-src 'self' 'unsafe-inline'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

async function manifest(browser) {
  const m = {
    manifest_version: 3,
    name: 'VaultSpec Pass',
    short_name: 'Pass',
    version: pkg.version,
    description: 'Passwords, passkeys, one-time codes, cards and IDs from your end-to-end encrypted VaultSpec Pass vault.',
    homepage_url: 'https://pass.vaultspec.me',
    icons: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png', 96: 'icons/icon-96.png', 128: 'icons/icon-128.png' },
    action: { default_popup: 'popup.html', default_title: 'VaultSpec Pass', default_icon: { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png', 48: 'icons/icon-48.png' } },
    permissions: ['activeTab', 'storage', 'scripting'],
    host_permissions: [...new Set([`${origin(PASS_API)}/*`, `${origin(CLOUD_API)}/*`])],
    optional_host_permissions: ['<all_urls>'],
    // Talking to VaultSpec Pass on the computer (Touch ID unlock): asked for when the user connects the app
    optional_permissions: ['nativeMessaging'],
    web_accessible_resources: [{ resources: ['menu.html', 'prompt.html'], matches: ['<all_urls>'] }],
    content_security_policy: { extension_pages: csp },
    commands: { _execute_action: { suggested_key: { default: 'Alt+Shift+V', mac: 'Alt+Shift+V' }, description: 'Open VaultSpec Pass' } },
  }
  if (browser === 'chrome') {
    m.background = { service_worker: 'background.js' }
    m.permissions.push('sidePanel')
    m.side_panel = { default_path: 'popup.html?panel=1' }
    m.minimum_chrome_version = '121'
    m.web_accessible_resources[0].use_dynamic_url = true
    // Development builds keep one extension ID (the desktop app allows it). Store builds get the store's ID.
    if (process.env.STORE !== '1') m.key = (await readFile(path.join(root, 'scripts/dev-key.pub.b64'), 'utf8')).trim()
  } else if (browser === 'firefox') {
    m.background = { scripts: ['background.js'] }
    m.sidebar_action = { default_panel: 'popup.html?panel=1', default_title: 'VaultSpec Pass', default_icon: 'icons/icon-32.png', open_at_install: false }
    m.browser_specific_settings = {
      gecko_android: { strict_min_version: '142.0' },
      gecko: { id: 'pass@vaultspec.me', strict_min_version: '140.0', data_collection_permissions: { required: ['authenticationInfo', 'personallyIdentifyingInfo'] } },
    }
  } else if (browser === 'safari') {
    // Safari asks the user per website, so access to sites is listed up front and granted there
    m.background = { scripts: ['background.js'], persistent: false }
    delete m.optional_host_permissions
    m.host_permissions.push('<all_urls>')
    m.permissions.push('nativeMessaging')
    delete m.optional_permissions
    delete m.commands
  }
  // Test builds only (ALL_SITES=1): access to every site from install, so automated tests needn't click a prompt
  if (process.env.ALL_SITES === '1' && m.optional_host_permissions) {
    m.host_permissions.push('<all_urls>')
    delete m.optional_host_permissions
    m.permissions.push('nativeMessaging')
    delete m.optional_permissions
  }
  return m
}

for (const browser of browsers) {
  // DIST_NAME renames the output folder (the end-to-end test builds dist/chrome-test)
  const dir = path.join(root, 'dist', process.env.DIST_NAME ?? browser)
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  await cp(out, dir, { recursive: true })
  await cp(path.join(root, 'public'), dir, { recursive: true })
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(await manifest(browser), null, 2) + '\n')
  console.log(path.relative(root, dir))
}
await rm(out, { recursive: true, force: true })
