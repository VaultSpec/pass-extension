# VaultSpec Pass for Chrome, Firefox and Safari

The browser extension for VaultSpec Pass: AutoFill in sign-in fields, a popup and side panel laid out like the web app,
and **Scan QR code** to save a site's two-factor setup code as a one-time code on your login.

One Manifest V3 codebase builds for all three browsers. Sign-in, encryption, sync and the item, editor and generator
screens are the web app's own code, from [pass-FE](https://github.com/VaultSpec/pass-FE) (a submodule in `pass-fe/`),
not copies.

## What it does

- **Sign in and unlock** with your VaultSpec account, the same flow as the web app. Version 2 accounts sign in with a
  username, address or email and the password alone (OPAQUE: it never leaves the device), plus an authenticator or
  recovery code when two-step sign-in is on; new accounts are made with a username and get one recovery key. Older
  accounts sign in the old way once (emailed or authenticator code, or approval in VaultSpec Authenticator) and move
  over then.
- **Popup and side panel** (Chrome side panel, Firefox sidebar): search, logins for the current site first, item
  details with copy buttons and live one-time codes, the editor, the generator (password, username and PIN), lock.
- **AutoFill in fields**: the VaultSpec icon appears in sign-in, sign-up and one-time-code fields. Click it (or the
  field, or press Alt+↓) for the logins saved for that site. Picking one fills the username, password and code.
  Sign-up and new-password fields get a strong password suggestion, filled into the password and confirm fields.
- **AutoFill modes** (Settings ▸ AutoFill):
  - *Show suggestions* (default): clicking a sign-in field opens the menu; pick a login to fill.
  - *Fill on click*: with exactly one login for the site, clicking the username or password field fills it. With
    several, the menu opens. The icon in the field always opens the menu.
  - *Fill when the page loads*: a sign-in form with exactly one matching login is filled as the page loads (top
    frame, same site, not over `http`, visible fields, once per page). Otherwise like Fill on click.
  - Options: open the menu when a field is reached with Tab; fill the one-time code on the next step (for 5 minutes
    after filling a login with a code, on the same site and tab); sign in after filling (sends the form; never for
    sign-up suggestions).
- **VaultSpec Pass for Mac** (Settings): connect the extension to the Mac app to unlock with Touch ID or the Mac
  password, and lock when the app locks. Pairing shows the same code in both. See
  [docs/desktop-app.md](docs/desktop-app.md); Windows and Linux apps would use the same connection.
- **Share an item** with a link (from the item): view once, 7, 14 or 21 days, or a date you choose; for anyone with
  the link or named people. **Shared** in the account menu changes or stops links. Who can open a whole vault is
  managed on the web.
- **Password Health** (account menu): weak and reused passwords, and a breach check you start yourself.
- **SSH keys**: in a site's "add SSH key" box, the menu fills the public key of a saved SSH key, or makes a new
  Ed25519 key and saves it with its private key. Only the public key is ever filled.
- **Account settings and the full page** open the web app (pass.vaultspec.me). The popup's Settings keep only the
  extension's own options.
- **Save and update**: after you sign in or sign up with a password the vault doesn't have, a prompt offers to save
  it, or to update the login whose password changed. “Never for this site” turns it off per site.
- **Scan QR code** (popup and inline menu): reads an `otpauth://` QR code on the visible page and shows the account it
  sets up with its current code. Add it to one of the site's logins (the one with the same username is preselected)
  or save it as a new login. If no code is found, drag a box around it, or type the setup key the site shows instead.

## Matching and where it fills

- Logins match by registrable domain (eTLD+1, from the Public Suffix List, private suffixes included), so a login
  for `example.co.uk` is offered on `accounts.example.co.uk` but never on `example.co.uk.evil.net`, and two
  `github.io` sites never share logins. IP addresses, `localhost` and intranet names must match exactly, port included.
- A login saved for `https` is never offered on an `http` page (except on `localhost`). The menu warns on `http` pages.
- The menu fills only the frame it was opened in. A form in a frame from another site shows a warning, and its
  logins only after you choose to trust it. Before filling, the frame checks it's still on the origin the values
  were picked for.

## Security model

- **The vault lives in the background only.** The account key, private keys, vault keys and decrypted items are in
  the background's memory (the service worker in Chrome and Safari, the event page in Firefox). Locking, the auto-lock
  timeout (15 minutes without use by default) and closing the browser drop them. While the vault is unlocked, the
  background keeps itself awake so it doesn't lock every time the browser idles it; once locked, it may stop.
- **Stored on disk:** only what the web app keeps in its storage. That's the session's refresh tokens, your account's
  sealed key material (unreadable without your password) and the sealed generator history. With “Remember this
  device” off, they're kept in session storage, in memory until the browser closes. Content scripts can't read either.
- **Pages never see your vault.** The inline menu and prompts are extension pages framed into the site. The site can't
  read them, and their frame is in a closed shadow root. Content scripts report fields and sent forms, and receive
  only the values you picked to fill.
- **The popup and side panel** show your items, as the web app does. They get item contents from the background but
  never keys.
- **The desktop app** can unlock the extension only after you pair them (comparing a code) and approve each unlock
  there. It hands over the account key sealed to the extension's own pairing key (X-Wing, bound to the account and
  a fresh nonce), so nothing else on the computer can read it. The app never gets anything from the extension.
- **Strict CSP** on every extension page: scripts from the extension only (plus WebAssembly for Argon2), network
  access only to the VaultSpec APIs, the encrypted-file store and Have I Been Pwned (the breach check, which sends the
  first 5 characters of a password's hash), images from HTTPS sites (a login's icon comes from its own site), no
  plugins, no inline scripts.

## Permissions

| Permission | Why |
|---|---|
| `activeTab` | Filling and scanning the tab you opened the popup on, without access to any other site. |
| `scripting` | Putting the AutoFill script into that tab (and, with access to all sites, into every page). |
| `storage` | Settings and the sealed session described above. |
| `sidePanel` (Chrome) | The side panel. |
| Host access to the VaultSpec Pass and VaultSpec Cloud APIs | Signing in and syncing. The background talks to them directly. |
| `nativeMessaging` (optional on Chrome and Firefox, asked for when you click Connect; required on Safari) | Talking to VaultSpec Pass on this computer, to unlock with Touch ID and lock together. |
| Access to all sites (optional, asked for in the popup or Settings; Safari asks per site) | The icon and menu in sign-in fields, save prompts, and scanning from the inline menu or side panel. Without it, fill and scan from the toolbar popup. |

There's no `tabs`, `webRequest`, `cookies`, `history` or `clipboardRead` permission.

## Build

```bash
git clone --recurse-submodules https://github.com/VaultSpec/pass-extension.git
cd pass-extension
npm ci
npm run build            # dist/chrome, dist/firefox, dist/safari
npm run build:chrome     # or :firefox, :safari
npm test                 # unit tests: field detection, URL matching, otpauth parsing
npm run lint:firefox     # web-ext lint on dist/firefox
npm run e2e              # end-to-end in Chromium against a local test site
```

The web app's code is imported from `pass-fe/web/src`; its packages are installed here too, so the submodule needs no
install. In a clone without the submodule, run `git submodule update --init`. To move to a newer web app, check out
the pass-FE commit you want in `pass-fe/` and commit the change here.

**Load it:**
- Chrome: `chrome://extensions` → Developer mode → Load unpacked → `dist/chrome`.
- Firefox: `about:debugging#/runtime/this-firefox` → Load Temporary Add-on → `dist/firefox/manifest.json`
  (or `npx web-ext run --source-dir dist/firefox`).
- Safari (Mac, iPhone and iPad): the apps in VaultSpec/pass-ios bundle `dist/safari` (targets `VaultSpecPassSafariMac`
  and `VaultSpecPassSafari`). Copy a new build there with its `scripts/sync-safari-extension.sh path/to/pass-extension`,
  build the app, and turn the extension on in Safari ▸ Settings ▸ Extensions.

## Trying it locally

`test/site/serve.mjs` serves test pages (log-in, sign-up, a 2FA setup QR, one-time-code boxes, a sign-in form framed
from another site) and an in-memory stand-in for the account and vault APIs with made-up accounts. `npm run e2e`
builds the extension against it and walks through every flow in Chromium. To try it by hand:

```bash
node test/site/serve.mjs
PASS_API=http://localhost:4321/pass CLOUD_API=http://localhost:4321/cloud/v1 npm run build:chrome
```

then load `dist/chrome` and open http://localhost:4321. The accounts and codes are listed at the top of `serve.mjs`.

`npm run e2e` also checks the desktop connection against a stand-in app (`test/desktop-host.ts`), registered only in
the test's own throwaway browser profile.

## Layout

| Path | What |
|---|---|
| `src/background` | The vault (the web store with extension storage), message routing, AutoFill, save prompts, QR scanning |
| `src/content` | Field detection (`detect.ts`), filling (`fill.ts`), the in-page icon, frames and QR box selection |
| `src/pages/popup` | Popup and side panel: the web app's screens plus the site list, Scan QR code and Settings |
| `src/pages/menu`, `src/pages/prompt` | The inline menu and the save/scan prompt, framed into pages |
| `src/pages/remoteStore.ts` | Stands in for the web store in extension pages: mirrors the background's state, forwards actions |
| `src/background/desktop.ts`, `src/shared/pairing.ts` | The desktop app connection: pairing, unlock, locking together |
| `src/shared` | URL matching, otpauth parsing, QR decoding, settings, the AutoFill decision (`autofillPolicy.ts`) |
| `scripts/build.mjs` | Builds the three browsers and writes each one's manifest |
| `pass-fe/` | The pass-FE repository (submodule): the web app code the extension shares |

## Packaging for the stores

```bash
scripts/package.sh                 # release/: Chrome zip, Firefox zip, source zip (for Firefox's reviewers)
node scripts/store-images.mjs      # store/: screenshots and promo tiles, from the end-to-end run
```

The listing text, permission justifications and privacy answers are in [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md), with
Firefox's differences in [store/FIREFOX.md](store/FIREFOX.md). Safari ships inside the VaultSpec Pass apps
([pass-ios](https://github.com/VaultSpec/pass-ios)).
