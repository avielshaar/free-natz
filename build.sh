#!/bin/bash
cd /tmp/sa || exit 1
V=$(date +%s)
npx esbuild src/standalone.tsx --bundle --minify --loader:.json=json --jsx=automatic --outfile=dist/app.$V.js --log-level=error || { echo ESBUILD_FAILED; exit 1; }
cp src/style.css dist/style.$V.css || exit 1
sed "s/__BUILD__/$V/g" src/sw.js > dist/sw.js || exit 1
echo "<!doctype html><html lang=\"he\" dir=\"rtl\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>מד נת\"צ | Free-Natz</title><link rel=\"manifest\" href=\"manifest.webmanifest\"><meta name=\"theme-color\" media=\"(prefers-color-scheme: light)\" content=\"#f2f4f7\"><meta name=\"theme-color\" media=\"(prefers-color-scheme: dark)\" content=\"#11151b\"><link rel=\"stylesheet\" href=\"style.$V.css\"></head><body><div id=\"root\"></div><script src=\"app.$V.js\"></script><script>if(\"serviceWorker\" in navigator)navigator.serviceWorker.register(\"sw.js\")</script></body></html>" > dist/index.html
find dist -name 'app.*.js' ! -name "app.$V.js" -delete
find dist -name 'style.*.css' ! -name "style.$V.css" -delete
npx surge dist free-natz.surge.sh 2>&1 | tail -3
npx surge dist natz-lane-aviel.surge.sh 2>&1 | grep -c Success
mkdir -p /downloads/natz/src; cp src/App.tsx src/style.css src/lanes.json src/sw.js /downloads/natz/src/
