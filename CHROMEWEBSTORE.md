# Chrome Web Store listing: VaultSpec Pass

> Last updated: 2026-12-05

Everything to paste into the Chrome Web Store Developer Dashboard. Packages: `scripts/package.sh` (into `release/`).
Images: `node scripts/store-images.mjs` (into `store/`). Firefox: [store/FIREFOX.md](store/FIREFOX.md).

## Registering as a Chrome Web Store developer (once)

1. **Pick the Google account that will own the listing.** It owns the item for good, and moving an item to another
   account later means asking support. A dedicated VaultSpec account (rather than a personal Gmail) is best. Turn on
   2-Step Verification for it: the dashboard requires it.
2. Open the Developer Dashboard at https://chrome.google.com/webstore/devconsole and sign in with that account.
3. Accept the developer agreement and pay the one-time **US$5** registration fee (by card, through Google Payments).
4. In **Account**:
   - **Publisher name**: `VaultSpec`. It's shown on the listing.
   - **Contact email**: support@vaultspec.in. Google sends a link to verify it, and you can't publish until it's
     verified. Google sends review results and policy notices here, so it must be read.
   - **Trader status**: VaultSpec publishes as a business, so declare **trader**. EU rules then show your business
     address and contact on the listing; have them ready.
   - Optional, recommended: **verify vaultspec.me** (through Google Search Console, from the same account). The listing
     then shows a verified-publisher link to the site.
5. Optional: to let others manage the listing, create a **group publisher** (backed by a Google Group) and transfer
   the item to it.

## Submitting

1. Run `scripts/package.sh`, which writes `release/vaultspec-pass-<version>-chrome.zip`.
2. Go to Dashboard ▸ **New item** and upload the zip.
3. Fill in **Store listing**, **Privacy** and **Distribution** from the sections below, then **Submit for review**.
   Untick "publish automatically" if you want to choose when it goes live.
4. Each later version needs a higher `version` in `package.json`.

Review usually takes a few days. Extensions that can ask for access to all sites, and password managers in general,
get a closer look and can take longer.

## Store listing

**Name**: VaultSpec Pass

**Summary** (132 max, from the manifest):
Passwords, passkeys, one-time codes, cards and IDs from your end-to-end encrypted VaultSpec Pass vault.

**Category**: Productivity (Tools subcategory if offered)

**Language**: English

**Description** (plain text; the store doesn't render Markdown):

```
Your passwords, passkeys and two-factor codes, right where you sign in.

VaultSpec Pass brings your vault into Chrome. Click into a sign-in field and your logins for that site are right there. Pick one and the username, password and one-time code are filled in for you. No copying, no switching to your phone.

Passkeys that go everywhere
When a site offers a passkey, save it in VaultSpec Pass. Sign in with it here, and on your iPhone, Android phone and Mac too: it syncs end-to-end encrypted with the rest of your vault. Sites that offer passkeys in the username field show yours in the VaultSpec menu. Prefer a security key or your phone? Choose "Use another device".

Cards, addresses, Aadhaar and PAN
Checkout, address and KYC forms fill from your vault: card number, expiry and security code, your name, email, phone and address, and Indian Aadhaar and PAN numbers, with the name and date of birth next to them.

SSH keys for your servers
Adding an SSH key to a server or code host? Click the key box and fill the public key of one you've saved, or make a new Ed25519 key right there. It's saved in your vault with its private key, which never goes into the page.

Make AutoFill work your way
• Show suggestions: click a field and choose a login (the default).
• Fill on click: if the site has just one login, clicking the field fills it straight away.
• Fill when the page loads: sign-in forms are ready before you touch them.
You can also have the menu open when you Tab into a field, fill the code on the next step, and sign in automatically after filling.

Unlock with Touch ID
Using VaultSpec Pass for Mac? Connect the two and unlock the extension with Touch ID or your Mac password. Lock the app and the extension locks too.

Save as you go
Sign in with a new password and VaultSpec Pass offers to save it. Change a password and it offers to update the login. Creating an account? You'll get a strong password, filled into both fields.

Two-factor without the phone
When a site shows a QR code to set up two-factor, click Scan QR code. The code is added to your login, and from then on it's filled for you with the password.

Everything in the toolbar
Search your vault, see this site's logins first, copy live codes, edit items, and generate passwords, usernames and PINs. Prefer it beside the page? Open it in the side panel.

Only the right site
Logins are matched to the real website, so a login for your bank is never offered on a look-alike domain. Plain http pages get a warning.

Share one item safely
Send a login, card or note with a link that opens once, or for up to 90 days. Let anyone with the link open it, or only the people you name, and stop it whenever you like.

Fix weak passwords
Password Health shows which passwords are weak or reused, and checks for ones found in known data breaches when you ask it to.

Private by design
Your vault is encrypted on your device before anything is synced, so VaultSpec can't read your passwords, codes or even which sites you've saved. While unlocked, your vault lives only in the extension's memory. It locks itself after 15 minutes of no use, or whenever you choose. No ads, no analytics, no tracking.

One account everywhere
Use the same VaultSpec account as VaultSpec Pass on iPhone, iPad, Mac, Windows, Linux, Android and the web. Sign in with your VaultSpec username, or the email you signed up with before. Your password never leaves your device, not even to sign in.

Your choice of access
Out of the box, VaultSpec Pass only touches the tab you open it on. Turn on access to all sites in Settings for AutoFill in every sign-in field, and turn it off whenever you like.

Open source under GPL-3.0: https://github.com/VaultSpec/pass-extension
Questions? support@vaultspec.in
```

**Homepage URL**: https://vaultspec.me/pass/

**Support URL**: https://github.com/VaultSpec/pass-extension/issues (or mailto:support@vaultspec.in)

## Graphics

| Asset | Size | File |
|---|---|---|
| Store icon | 128×128 | `public/icons/icon-128.png` |
| Screenshot 1: filling from the field | 1280×800 | `store/screenshot-1-fill.png` |
| Screenshot 2: AutoFill modes | 1280×800 | `store/screenshot-2-autofill.png` |
| Screenshot 3: unlock with Touch ID | 1280×800 | `store/screenshot-3-touch-id.png` |
| Screenshot 4: save prompt | 1280×800 | `store/screenshot-4-save.png` |
| Screenshot 5: popup list and item | 1280×800 | `store/screenshot-5-popup.png` |
| Screenshot 8: saving a passkey | 1280×800 | `store/screenshot-8-passkeys.png` |
| Screenshot 9: cards, Aadhaar and PAN | 1280×800 | `store/screenshot-9-cards.png` |
| Extra: scanning a 2FA QR code, sign-up suggestion | 1280×800 | `store/screenshot-6-scan.png`, `store/screenshot-7-signup.png` |

Chrome takes 5 screenshots: from 1.1, use 1 (fill), 8 (passkeys), 9 (cards and IDs), 2 (AutoFill modes) and 5 (popup).
Firefox takes them all.
| Small promo tile | 440×280 | `store/promo-small-440x280.png` |
| Marquee promo tile | 1400×560 | `store/promo-marquee-1400x560.png` |

The screenshots show the local test site (`test/site`) with made-up accounts. `node scripts/store-images.mjs`
remakes them after UI changes.

## Privacy tab

**Single purpose**:
Fills and saves the user's passwords, passkeys and one-time codes from their VaultSpec Pass vault on the websites they sign in to, and fills their saved cards, addresses and ID details into web forms.

**Permission justifications**:

| Permission | Justification |
|---|---|
| `activeTab` | When the user opens VaultSpec Pass from the toolbar, it fills the sign-in form or scans the 2FA QR code in that tab. It needs no access to other tabs. |
| `scripting` | Adds the script that finds sign-in, card and address fields and fills the item the user picked. It runs in the tab the user opened the extension on, or, if the user allows access to all sites, in pages as they load so the fill menu appears in those fields. With access to all sites it also adds a small script to secure pages that lets sites ask VaultSpec Pass for a passkey (navigator.credentials); a passkey is only saved or used after the user chooses it in VaultSpec Pass's prompt, and the user can turn passkeys off in Settings. |
| `storage` | Keeps the user's settings and the encrypted session (sign-in tokens and the account's encrypted key material, which can't be read without the user's password). |
| `sidePanel` | The user can open VaultSpec Pass in Chrome's side panel to keep their vault beside the page. |
| Host permission: `https://pass-api.vaultspec.in/*`, `https://api.vaultspec.in/*` | VaultSpec's own servers, for signing in and syncing the user's end-to-end encrypted vault. |
| Optional permission: `nativeMessaging` | Asked for only when the user clicks Connect under VaultSpec Pass for Mac in Settings. It lets the extension talk to the VaultSpec Pass app on the same computer, so the user can unlock the extension with Touch ID or the computer password there, and lock both together. Only the account key, sealed to this extension, is passed; nothing goes over the network. |
| Optional host permission: `<all_urls>` | Asked for only when the user turns on the in-field menu (in the popup or Settings). It shows the fill icon and menu in sign-in, card and address fields on the sites the user visits, offers to save logins after they sign in, and offers the user's passkeys when a site asks for one. Without it, the extension fills only from the toolbar. It reads only form fields, never page content in general. |

**Remote code**: No, I am not using remote code. All JavaScript is in the package; WebAssembly (Argon2, for the
password key) is packaged too.

**Data usage**, what to tick:

| Category | Tick? | Why |
|---|---|---|
| Personally identifiable information | **Yes** | The account's username or email address, sent to VaultSpec to sign in, and the email addresses of people the user limits a shared link to. |
| Health information | No | |
| Financial and payment information | No | Items such as cards are encrypted on the device; VaultSpec can't read them. |
| Authentication information | **Yes** | The user's account sign-in, and the passwords and codes they save, which are encrypted on the device before syncing. |
| Personal communications | No | |
| Location | No | |
| Web history | No | Only the addresses of logins the user saves, inside the encrypted vault. |
| User activity | No | |
| Website content | No | QR screenshots for Scan QR code are read on the device and discarded. |

Then tick all three certifications: not sold to third parties; not used or transferred for purposes unrelated to the
single purpose; not used to determine creditworthiness or for lending.

**Privacy policy URL**: https://vaultspec.me/privacy/ (covers the extension under “Browser extension”).

## Distribution

- Visibility: **Public** (or **Unlisted** for a first round with testers: only people with the link can install).
- Regions: all regions.
- Price: free.

## Before submitting

- [x] The privacy policy on vaultspec.me covers the extension.
- [ ] `version` in `package.json` is higher than the published one.
- [ ] `scripts/package.sh` ran on the commit being released.
- [ ] The Chrome zip is loaded unpacked once and tried against the real service: sign in, fill, save, scan, lock.
- [ ] The contact email is verified in the dashboard.

## Version history

| Version | Date | Changes | Status |
|---|---|---|---|
| 1.0.0 | 2026-12-03 | First release: AutoFill (three modes, code step, sign in after filling), save prompts, Scan QR code, popup and side panel, unlock with VaultSpec Pass for Mac | Submitted |
| 1.1.0 | 2026-12-05 | Passkeys on websites (save, sign in, in the username field; same format as the apps); fill cards, identities, Aadhaar and PAN into checkout, address and KYC forms | Packaged |
| 1.2.0 | 2026-12-07 | A wider, two-column popup: the account and vault menu, search and New item on top; Suggestions, All items, Favorites or one kind of item and the list on the left; the chosen item with Autofill on the right | Packaged |
| 1.3.0 | 2026-12-09 | Appearance setting (System, Light, Dark); save a passkey to one of the site's logins, or a new login | Packaged |
| 1.4.0 | 2026-12-21 | Share an item with a link, and change or stop links under Shared; Password Health with a breach check the user starts; new item, card and bank icons; other sites' icons come from the site itself instead of Google | Never packaged: ships in 1.5.0 |
| 1.5.0 | 2026-12-24 | VaultSpec accounts version 2: sign up with a username, sign in with a username, address or email without the password leaving the device (OPAQUE), one recovery key for the account and the vault, older accounts moved over at their next sign-in; fill an SSH public key, or make a new Ed25519 key, in a site's "add SSH key" box; plus everything in 1.4.0 | Not packaged yet |

## Review notes

Things reviewers may ask about, with answers:

- **Optional access to all sites**: it isn't asked for at install. It's requested only when the user turns on the
  in-field menu, and the extension works without it.
- **`wasm-unsafe-eval` in the CSP**: it allows packaged WebAssembly: Argon2id, for deriving the password key, and
  OPAQUE (`@serenity-kit/opaque`), the sign-in where the password never leaves the device. No code is loaded from
  anywhere.
- **Native messaging**: optional, requested on the user's click in Settings, and used only to talk to VaultSpec Pass
  for Mac (host `me.vaultspec.pass`), which the user installs separately. The extension works fully without it.
- **Passkeys**: with access to all sites, a script in the page's own world (`webauthn.js`, packaged, registered
  with `scripting.registerContentScripts`) answers `navigator.credentials.create/get`. It holds nothing secret: the
  request goes to the background, which takes the origin from the frame itself, and nothing is saved or signed until
  the user picks it in VaultSpec Pass's prompt. "Use another device" hands the request back to the browser.
- **Breach check**: when the user presses Check Now in Password Health, the popup asks Have I Been Pwned
  (`api.pwnedpasswords.com`) about the first 5 characters of each password's SHA-1 hash and compares the answers on
  the device. Passwords and whole hashes never leave it. It needs no host permission.
- **Website icons** (`img-src https:` in the CSP): for a saved login with no built-in logo, the extension loads
  `/apple-touch-icon.png` or `/favicon.ico` from that login's own website, without a referrer. No icon service or other
  third party is involved, and nothing from the vault is sent. Versions up to 1.3.0 used Google's favicon service.
- **Sharing an item**: the user can make a link to a copy of one item. The copy is encrypted in the extension and the
  key is only in the link, so VaultSpec can't read it. If the user limits the link to certain people, their email
  addresses are sent to VaultSpec, which emails them a code to open it.
- **VaultSpec accounts version 2** (1.5.0): sign-in uses OPAQUE against `api.vaultspec.in/v2`, already covered by the
  host permission, so the account password is never sent. New accounts get their keys and a recovery key on the
  device. An older account signs in the old way once (emailed or authenticator code) and is moved over then.
- **SSH keys** (1.5.0): only an SSH key's public half is ever filled into a page. A new key is made in the extension
  and saved to the vault with its private key, which stays there.
