#!/usr/bin/env bash
# Builds the Android app (APK) from this repository: the web app as it is, inside a Capacitor shell.
# Used by .github/workflows/apk.yml; works the same on any computer with Node 24, JDK 21 and the Android SDK.
#   tools/apk/build.sh           → android/app/build/outputs/apk/release/ricette-<version>.apk (signed if the key is set)
# Signing key (the same one every time, or Android refuses to install an update over the app):
#   RICETTE_KEYSTORE=/path/ricette.jks RICETTE_KEYSTORE_PASSWORD=… tools/apk/build.sh
# Without it you get a debug APK (fine to try, but every computer has its own debug key).
set -euo pipefail
cd "$(dirname "$0")/../.."

VERSION=$(sed -n "s/^const APP_VERSION = '\(.*\)';/\1/p" js/app.js)
[ -n "$VERSION" ] || { echo "APP_VERSION not found in js/app.js" >&2; exit 1; }
# v58.3 → 5803, v60 → 6000: grows with every version, so Android accepts each APK as an update
MAJOR=$(echo "$VERSION" | sed -E 's/^v([0-9]+).*/\1/')
MINOR=$(echo "$VERSION" | sed -nE 's/^v[0-9]+\.([0-9]+).*/\1/p')
CODE=$(( MAJOR * 100 + ${MINOR:-0} ))
echo "Ricette $VERSION (versionCode $CODE)"

npm ci --no-audit --no-fund
node tools/apk/www.mjs
npx cap sync android

cd android
if [ -n "${RICETTE_KEYSTORE:-}" ]; then TASK=assembleRelease; KIND=release; else TASK=assembleDebug; KIND=debug; echo "No signing key: building a debug APK" >&2; fi
./gradlew --no-daemon "$TASK" -PricetteVersionName="$VERSION" -PricetteVersionCode="$CODE"
OUT=app/build/outputs/apk/$KIND
SRC=$(ls "$OUT"/*.apk | head -1)
SUFFIX=""; if [ "$KIND" = debug ]; then SUFFIX=-debug; fi # not inside $(…): set -e would stop a release build here
DEST="$OUT/ricette-$VERSION$SUFFIX.apk"
mv "$SRC" "$DEST"
echo "APK: android/$DEST"
[ -n "${GITHUB_OUTPUT:-}" ] && { echo "apk=android/$DEST"; echo "version=$VERSION"; echo "kind=$KIND"; } >> "$GITHUB_OUTPUT"
exit 0
