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
<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>מד נת"צ | Free-Natz</title><link rel="manifest" href="manifest.webmanifest"><link rel="icon" href="favicon.ico" sizes="any"><link rel="icon" type="image/png" sizes="32x32" href="icon-32.png"><link rel="icon" type="image/png" sizes="16x16" href="icon-16.png"><link rel="apple-touch-icon" sizes="180x180" href="icon-180.png"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#f2f4f7"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#11151b"><link rel="stylesheet" href="style.$V.css"></head><body><div id="root"><div style="position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:#0b0f14;color:#f2f4f7;font-family:system-ui,-apple-system,sans-serif" dir="rtl"><div style="width:76px;height:76px;border-radius:22px;background:linear-gradient(135deg,#1570ef,#12a150);display:flex;align-items:center;justify-content:center;"><svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="3" width="16" height="15" rx="2.5"/><path d="M4 10.5h16"/><path d="M7 14.5h.01M17 14.5h.01"/><path d="M7 18v3M17 18v3"/></svg></div><div style="font-size:28px;font-weight:800">מד נת"צ</div><div style="color:#98a2b3;font-size:15px">טוען נתיבים…</div><div style="width:150px;height:4px;border-radius:99px;background:#1b2534;overflow:hidden"><div style="height:100%;width:45%;border-radius:99px;background:#32d583;animation:bl-load 1.1s ease-in-out infinite alternate"></div></div><style>@keyframes bl-load{from{transform:translateX(120%)}to{transform:translateX(-120%)}}</style></div></div><script src="app.$V.js"></script><script>if("serviceWorker" in navigator)navigator.serviceWorker.register("sw.js")</script></body></html>
EOF
find dist -name 'app.*.js' ! -name "app.$V.js" -delete
find dist -name 'style.*.css' ! -name "style.$V.css" -delete
echo "Built dist/ (build $V). To publish: bash deploy.sh"
