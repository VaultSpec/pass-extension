#!/bin/bash
# Builds the store packages into release/:
#   vaultspec-pass-<version>-chrome.zip    Chrome Web Store upload
#   vaultspec-pass-<version>-firefox.zip   Firefox Add-ons upload
#   vaultspec-pass-<version>-source.zip    source for Firefox's reviewers (this repository and the pass-fe submodule)
# Uses the committed source: commit first. Nothing is uploaded.
set -euo pipefail
cd "$(dirname "$0")/.."

[ -z "$(git status --porcelain --ignore-submodules=none)" ] || { echo "error: commit your changes first: the packages must match a commit" >&2; exit 1; }
git submodule update --init
VERSION=$(node -p "require('./package.json').version")
OUT=release
rm -rf "$OUT" && mkdir -p "$OUT"

npm ci --silent
npm test --silent
STORE=1 npm run build --silent
npx web-ext lint --source-dir dist/firefox >/dev/null

(cd dist/chrome && zip -qrX "../../$OUT/vaultspec-pass-$VERSION-chrome.zip" . -x '.DS_Store')
(cd dist/firefox && zip -qrX "../../$OUT/vaultspec-pass-$VERSION-firefox.zip" . -x '.DS_Store')

# Source: one zip with pass-fe/ inside, as a clone with submodules would have it
tmp=$(mktemp -d)
git archive HEAD | tar -x -C "$tmp"
mkdir -p "$tmp/pass-fe" && git -C pass-fe archive HEAD | tar -x -C "$tmp/pass-fe"
(cd "$tmp" && zip -qrX - .) > "$OUT/vaultspec-pass-$VERSION-source.zip"
rm -rf "$tmp"

echo "Packages for $VERSION ($(git rev-parse --short HEAD), pass-fe $(git -C pass-fe rev-parse --short HEAD)):"
ls -lh "$OUT" | tail -n +2 | awk '{print "  " $5 "\t" $9}'
