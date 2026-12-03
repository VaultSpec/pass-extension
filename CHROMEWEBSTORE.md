# Chrome Web Store listing: VaultSpec Pass

> Last updated: 2026-12-03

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
Fill passwords and one-time codes from your end-to-end encrypted VaultSpec Pass vault.

**Category**: Productivity (Tools subcategory if offered)

**Language**: English

**Description** (plain text; the store doesn't render Markdown):

```
VaultSpec Pass fills your passwords and two-factor codes on the sites you use, from your end-to-end encrypted VaultSpec Pass vault.

Fill where you sign in
Click a sign-in field and pick a login. VaultSpec Pass fills the username, password and one-time code. Logins are matched to the site you're on, so a login for example.com is never offered on a look-alike domain.

Fill your way
Choose how AutoFill works: show suggestions when you click a field, fill straight away on click when the site has one login, or fill as the page loads. Optionally fill the one-time code on the next step and sign in after filling.

Unlock with Touch ID
Connect VaultSpec Pass for Mac to unlock the extension with Touch ID or your Mac password, and lock both together. You confirm a matching code in both the first time.

Save as you go
When you sign in or sign up with a password your vault doesn't have, VaultSpec Pass offers to save it, or to update the login whose password changed. Sign-up forms get a strong suggested password.

Add two-factor codes from the setup page
When a site shows a QR code to set up two-factor authentication, click Scan QR code. VaultSpec Pass reads it from the page and adds the code to your login, and shows the current code whenever you need it. No phone needed.

Your vault in the toolbar
Search everything, see the logins for the current site first, copy usernames, passwords and live codes, edit items, and generate passwords, usernames and PINs. Open it in Chrome's side panel to keep it beside the page.

Private by design
Everything in your vault is encrypted on your device before it's synced. VaultSpec can't read your passwords, codes or the sites you've saved. The extension has no ads, analytics or tracking. While VaultSpec Pass is unlocked your vault stays in the extension's memory, and it locks itself after 15 minutes without use (you can change this).

Works with your other devices
Use the VaultSpec account you already use with VaultSpec Pass on iPhone, iPad, Mac, Android and the web. Sign in with your email code, an authenticator code, or approval in VaultSpec Authenticator on your phone.

Access to sites
Out of the box, VaultSpec Pass fills only the tab you open it on. To get the icon and menu in sign-in fields everywhere, allow access to all sites in Settings. You can turn this off at any time.

Open source
VaultSpec Pass is open source under the GPL-3.0: https://github.com/VaultSpec/pass-extension

Help: support@vaultspec.in
```

**Homepage URL**: https://vaultspec.me/pass/

**Support URL**: https://github.com/VaultSpec/pass-extension/issues (or mailto:support@vaultspec.in)

## Graphics

| Asset | Size | File |
|---|---|---|
| Store icon | 128×128 | `public/icons/icon-128.png` |
| Screenshot 1: filling from the field | 1280×800 | `store/screenshot-1-fill.png` |
| Screenshot 2: save prompt | 1280×800 | `store/screenshot-2-save.png` |
| Screenshot 3: scanning a 2FA QR code | 1280×800 | `store/screenshot-3-scan.png` |
| Screenshot 4: popup list and item | 1280×800 | `store/screenshot-4-popup.png` |
| Screenshot 5: sign-up suggestion | 1280×800 | `store/screenshot-5-signup.png` |
| Small promo tile | 440×280 | `store/promo-small-440x280.png` |
| Marquee promo tile | 1400×560 | `store/promo-marquee-1400x560.png` |

The screenshots show the local test site (`test/site`) with made-up accounts. `node scripts/store-images.mjs`
remakes them after UI changes.

## Privacy tab

**Single purpose**:
Fills and saves the user's passwords and one-time codes from their VaultSpec Pass vault on the websites they sign in to.

**Permission justifications**:

| Permission | Justification |
|---|---|
| `activeTab` | When the user opens VaultSpec Pass from the toolbar, it fills the sign-in form or scans the 2FA QR code in that tab. It needs no access to other tabs. |
| `scripting` | Adds the script that finds sign-in fields and fills the login the user picked. It runs in the tab the user opened the extension on, or, if the user allows access to all sites, in pages as they load so the fill menu appears in sign-in fields. |
| `storage` | Keeps the user's settings and the encrypted session (sign-in tokens and the account's encrypted key material, which can't be read without the user's password). |
| `sidePanel` | The user can open VaultSpec Pass in Chrome's side panel to keep their vault beside the page. |
| Host permission: `https://pass-api.vaultspec.in/*`, `https://api.vaultspec.in/*` | VaultSpec's own servers, for signing in and syncing the user's end-to-end encrypted vault. |
| Optional permission: `nativeMessaging` | Asked for only when the user clicks Connect under VaultSpec Pass for Mac in Settings. It lets the extension talk to the VaultSpec Pass app on the same computer, so the user can unlock the extension with Touch ID or the computer password there, and lock both together. Only the account key, sealed to this extension, is passed; nothing goes over the network. |
| Optional host permission: `<all_urls>` | Asked for only when the user turns on the in-field menu (in the popup or Settings). It shows the fill icon and menu in sign-in fields on the sites the user visits, and offers to save logins after they sign in. Without it, the extension fills only from the toolbar. It reads only form fields, never page content in general. |

**Remote code**: No, I am not using remote code. All JavaScript is in the package; WebAssembly (Argon2, for the
password key) is packaged too.

**Data usage**, what to tick:

| Category | Tick? | Why |
|---|---|---|
| Personally identifiable information | **Yes** | The account email address, sent to VaultSpec to sign in. |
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

**Privacy policy URL**: https://vaultspec.me/privacy/. **Add the browser extension section first**: the policy
doesn't cover the extension yet. A draft is in [store/privacy-policy-extension.md](store/privacy-policy-extension.md).

## Distribution

- Visibility: **Public** (or **Unlisted** for a first round with testers: only people with the link can install).
- Regions: all regions.
- Price: free.

## Before submitting

- [ ] The privacy policy on vaultspec.me covers the extension.
- [ ] `version` in `package.json` is higher than the published one.
- [ ] `scripts/package.sh` ran on the commit being released.
- [ ] The Chrome zip is loaded unpacked once and tried against the real service: sign in, fill, save, scan, lock.
- [ ] The contact email is verified in the dashboard.

## Version history

| Version | Date | Changes | Status |
|---|---|---|---|
| 1.0.0 | 2026-12-03 | First release: AutoFill (three modes, code step, sign in after filling), save prompts, Scan QR code, popup and side panel, unlock with VaultSpec Pass for Mac | Draft |

## Review notes

Things reviewers may ask about, with answers:

- **Optional access to all sites**: it isn't asked for at install. It's requested only when the user turns on the
  in-field menu, and the extension works without it.
- **`wasm-unsafe-eval` in the CSP**: it allows packaged WebAssembly (Argon2id, for deriving the password key). No
  code is loaded from anywhere.
- **Native messaging**: optional, requested on the user's click in Settings, and used only to talk to VaultSpec Pass
  for Mac (host `me.vaultspec.pass`), which the user installs separately. The extension works fully without it.
- **Website icons**: the popup shows site icons from Google's favicon service for saved logins (the site's domain
  only), as the web app does.
