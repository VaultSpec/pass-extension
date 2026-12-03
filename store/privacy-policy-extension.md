# Draft: browser extension section for the VaultSpec Pass privacy policy

To add to https://vaultspec.me/privacy/ before the extension is published. It follows that page's existing sections.

## In "Signed-in devices", add to the list of device names

- Browser extension: the browser's name, for example "Chrome extension" or "Firefox extension".

## New section: "Browser extension"

The VaultSpec Pass browser extension for Chrome, Firefox and Safari uses the same account and encryption as the
apps. In addition:

- **Your vault stays in the extension.** While Pass is unlocked, your decrypted items are kept in the extension's
  memory, never on disk, and are cleared when you lock it, when it locks itself after the time you choose, or when
  you close the browser. The extension stores its settings, and your sign-in session and encrypted account keys, in
  the browser's extension storage. With "Remember this device" off, the session is kept only until the browser closes.
- **Sign-in fields.** If you allow access to all sites, the extension looks at the forms on the pages you visit to
  find sign-in, sign-up and one-time-code fields. Without it, it does this only in the tab you open Pass on. It reads
  the username and password you type only when you send a form with a password, to offer to save or update the
  login. That stays in the extension's memory for a few minutes and is saved, encrypted, only if you choose Save.
  Websites can't see your vault or the extension's menus.
- **Scan QR code** takes a picture of the visible part of the current tab to read a two-factor setup code. The
  picture is read on your device and isn't stored or sent anywhere.
- **Sites you choose not to save logins for** are kept in the extension's storage on that browser only.
- **Website icons**: like the web app, the extension asks Google's icon service for the icons of the websites of
  your saved logins. Google receives the domain and your IP address, but no other vault data.

The extension has no advertising, analytics or tracking, and talks only to our servers (pass-api.vaultspec.in and
api.vaultspec.in), our encrypted attachment storage, and Google's icon service.

## In "What the apps send to others", change "Website icons (web app)" to "Website icons (web app and browser extension)"
