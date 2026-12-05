# Firefox Add-ons (AMO) listing: VaultSpec Pass

## Registering (once)

1. Create a free Mozilla account at https://addons.mozilla.org (Log in ▸ Sign up). Turn on two-step authentication:
   AMO requires it to submit.
2. Open the Developer Hub (https://addons.mozilla.org/developers/) and accept the distribution agreement.

## Submitting

1. Run `scripts/package.sh`. It writes `release/vaultspec-pass-<version>-firefox.zip` and `-source.zip`.
2. Developer Hub ▸ **Submit a New Add-on** ▸ **On this site** (listed). Upload the Firefox zip and tick both Firefox
   and Firefox for Android.
3. **Source code**: answer "Yes" (the code is bundled and minified) and upload the source zip. Put this in **Notes to
   reviewer**:

```
Build: Node 22 or later, npm 10 or later.
  unzip vaultspec-pass-<version>-source.zip -d src && cd src
  npm ci
  npm run build:firefox
The add-on is dist/firefox. pass-fe/ is the VaultSpec Pass web app (github.com/VaultSpec/pass-FE), whose sign-in, encryption and screens the add-on shares.

Trying it: sign-in needs a VaultSpec account (free; create one in VaultSpec Pass at https://pass.vaultspec.me). npm run e2e runs every feature in Chromium against a local test site.

Access to all sites is optional, asked for only when the user turns on the in-field menu.

Passkeys (1.1): with access to all sites, dist/firefox/webauthn.js (built from src/content/webauthn.ts) is registered in the page's MAIN world to answer navigator.credentials.create/get. It holds nothing secret and only relays to the background (src/background/passkeys.ts), which takes the origin from the sender frame and acts only after the user chooses in VaultSpec Pass's prompt.
```

**Updates** (1.1 and later): `npx web-ext sign --channel listed --upload-source-code release/vaultspec-pass-<version>-source.zip`
from `dist/firefox`, with your own AMO API key, or upload the Firefox zip under the add-on ▸ **Upload New Version**. Add the
new screenshots (`store/screenshot-8-passkeys.png`, `store/screenshot-9-cards.png`) and the new description on the listing.

4. Listing: use the name, summary and description from [../CHROMEWEBSTORE.md](../CHROMEWEBSTORE.md), with "Chrome's
   side panel" changed to "Firefox's sidebar". Category: **Privacy & Security** (plus Productivity). Licence: GPL-3.0.
   Homepage, support email and privacy policy as for Chrome. Screenshots: the `store/screenshot-*.png` files
   (AMO accepts 1280×800).
5. Submit. AMO reviews listed add-ons after they're signed; human review of the source can take days to weeks.

The manifest already has the add-on ID (`pass@vaultspec.me`) and the data-collection declaration Firefox asks for
(authentication information and personally identifying information, both required for the add-on to work).
