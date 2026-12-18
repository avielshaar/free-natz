#!/bin/bash
# Build Free-Natz into dist/ from this repository directory.
# This script only builds; it does not deploy. See deploy.sh for publishing.
set -euo pipefail
cd "$(dirname "$0")"

V=$(date +%s)
mkdir -p dist
npx esbuild src/standalone.tsx --bundle --minify --loader:.json=json --jsx=automatic --outfile="dist/app.$V.js" --log-level=error
cp src/style.css "dist/style.$V.css"
sed "s/__BUILD__/$V/g" src/sw.js > dist/sw.js
cp manifest.webmanifest dist/manifest.webmanifest
node scripts/generate-icons.mjs dist
cat > dist/index.html <<EOF
<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>מד נת"צ | Free-Natz</title><link rel="manifest" href="manifest.webmanifest"><link rel="icon" href="favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="icon-32.png"><link rel="icon" type="image/png" sizes="16x16" href="icon-16.png"><link rel="apple-touch-icon" sizes="180x180" href="icon-180.png"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#f2f4f7"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#11151b"><link rel="stylesheet" href="style.$V.css"></head><body><div id="root"></div><script src="app.$V.js"></script><script>if("serviceWorker" in navigator)navigator.serviceWorker.register("sw.js")</script></body></html>
EOF
find dist -name 'app.*.js' ! -name "app.$V.js" -delete
find dist -name 'style.*.css' ! -name "style.$V.css" -delete
echo "Built dist/ (build $V). To publish: bash deploy.sh"
