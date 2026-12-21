# מד נת"צ · Free-Natz

A map-first web app (PWA) that answers one question from where you are and what time it is: does this road have a public-transport lane (נת"צ, "natatz"), and may I drive in it with my vehicle?

The app itself is in Hebrew and right to left. This README is in English.

## Live app

| Address | What it is |
| --- | --- |
| https://free-natz.surge.sh | The live app (surge.sh) |

This repository used to be called `natz-meter`; the old URL redirects here.

## What it does

- **Map first.** The map fills the screen and the status card at the bottom says what applies where you are right now: red means public transport only, green means free to drive (or your vehicle is on the lane's allow list), grey means the lane has no usable hours in the data.
- **Lane details.** Tap a lane on the map to see its name, its weekly hours (Sunday to Thursday, Friday, Saturday) and the state at the selected time, plus flags such as a camera or a planned cancellation when the data has them.
- **Vehicle type.** Settings offers private car, motorcycle, taxi, electric vehicle, van or commercial vehicle, and disabled permit. Each lane record carries the vehicle classes the Ministry allows, so the same lane can be red for a car and green for a taxi.
- **Time preview.** Pick any day and time and the map and card follow, so you can check tomorrow morning before you leave.
- **Destination route.** Type a destination, and the app draws a route and lists the lanes along it with their state. It is informational only and is not turn-by-turn navigation.
- **Saved routes.** Keep up to 8 destinations on the device.
- **Heading-up driving mode.** While you are moving, the map rotates so your direction of travel is up and your position sits in the lower part of the screen, like a navigation app. A compass button turns it on and off, and the map eases back to north-up when you stop.
- **Wrong-lane reports.** From a lane's card you can report that the lane is wrong. The report goes to the app's own backend, or you can share the same text as a message instead. See [Reporting backend](#reporting-backend).
- **Offline and weak signal.** A service worker keeps the app shell and map tiles, the lane data ships inside the bundle, and the app says so when the connection drops. Map tiles that failed to load are retried when the connection comes back. If the GPS fix is older than 30 seconds the card says so, and if accuracy is worse than 60 m it asks you to check the signs instead of guessing.
- **Manual location.** Tapping the map with no lane under your finger sets a manual position, with a "back to GPS" button to return.
- **Dark mode.** Follow the system, or force light or dark in settings.
- **First run.** A terms and privacy screen has to be accepted once, and the choices (vehicle type, consent, theme, saved routes) are stored in the browser's local storage.

## How the status is decided

1. The app reads the current Israeli local time and picks the lane's window list for that day.
2. Nearby lanes are found within a radius of `max(20 m, GPS accuracy)`. While you are moving, the last ~15 seconds of the GPS track are averaged so that a single noisy fix does not move you to the other side of the road, and lanes that run across your direction of travel are dropped. GPS cannot separate two lanes going the same way, so the result is an estimate and the sign on the road always wins.
3. The four nearest lanes are evaluated. If they disagree, or any of them has no hours in the data, the card shows the grey "not clear, check the sign" state rather than a colour that might be wrong.
4. If the lane is active and your vehicle class is on the record's allow list, the lane is green for you.
5. The ministry data has no holiday rules. The app shows a warning line on Jewish holidays and holiday eves, but it does not change the lane status.

## Data

`src/lanes.json` holds 1,005 lane segments from the Ministry of Transport dataset **נתיבי העדפה קיימים** ("existing preferential lanes") published on [data.gov.il](https://data.gov.il), licence CC-BY. Each record is one segment:

| Field | Meaning |
| --- | --- |
| `n` | Segment name, as in the dataset (Hebrew) |
| `ty` | Lane type: dedicated bus lane, lane running against the normal direction, or a right-hand lane (the values are Hebrew strings) |
| `wk` | Active windows Sunday to Thursday, as `[start, end]` minutes after midnight |
| `fr` | Active windows on Friday |
| `sa` | Active windows on Saturday |
| `k` | `1` when the record has hours, `0` when it does not (the app then shows "no information") |
| `v` | Allowed vehicle classes: `t` taxis, `m` motorcycles, `e` electric vehicles, `v` vans, `d` disabled permit, `l` light rail, `b` other buses |
| `c` | Enforcement camera flag |
| `st` | Planned for cancellation |
| `au` | Issuing authority (usually the city) |
| `p` | Geometry, compactly encoded: an array of polylines, each a flat list of delta-encoded integer micro-degrees (1e5) decoded at load by `decodeLane` in `App.tsx` |
| `nt` | Optional free-text note shown on the card |
| `uv` | `1` when the segment's 24/7 hours are suspect/unverified (see below); the app shows "שעות לא מאומתות — בדוק תמרור" |

Hours were re-audited lane by lane against the live data.gov.il dataset (Dec 2026): 1,001 of 1,008 segments matched the source exactly on hours and allowed vehicles; three segments the source now marks cancelled were removed, and segments with missing or ambiguous source hours are flagged in the app as unverified.

A window may wrap past midnight. An empty window list means the lane is not active that day. One segment carries a note saying that its hours come from the ministry dataset only and were not verified against the signage on the road.

The dataset gives straight lines between a segment's start and end. The geometry in `lanes.json` was rebuilt and moved onto the actual roads using OpenStreetMap and aerial imagery, so positions can still be off by a few metres, and the dataset itself may lag reality.

## Project layout

```
src/App.tsx        the whole app: canvas map renderer, GPS handling, lane matching, UI
src/standalone.tsx entry point bundled for the web build
src/main.tsx       alternative entry, for running the app inside a host page
src/lanes.json     lane data (1,005 segments)
src/style.css      styles
src/sw.js          service worker template; __BUILD__ is replaced at build time
build.sh           build script (builds dist/ only, no deploy)
deploy.sh          explicit deploy: builds, then publishes dist/ to surge.sh
manifest.webmanifest  PWA manifest, copied into dist/ by build.sh
scripts/generate-icons.mjs  generates the PWA PNG icons into dist/ at build time
dist/              build output written by build.sh (git-ignored, not committed)
test_sim.tsx       simulation harness for the lane-matching logic (not part of the build)
```

There is no map library. The map is a canvas renderer in `App.tsx` that fetches Esri raster tiles and draws lanes, the route and your position on top.

## Build and deploy

```bash
npm install
bash build.sh
```

`build.sh` runs from the repository directory wherever you cloned it. It bundles `src/standalone.tsx` with esbuild into `dist/app.<build>.js`, copies the stylesheet to `dist/style.<build>.css`, stamps the service worker with the build number, copies `manifest.webmanifest` into `dist/`, generates the PWA icons (`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`) with `scripts/generate-icons.mjs`, writes `dist/index.html`, and deletes the previous hashed assets. It only builds; it does not deploy. `dist/` is git-ignored, so a build never ends up in the repository.

To publish, run the separate, explicit deploy step:

```bash
bash deploy.sh
```

That builds, then deploys `dist/` to both surge.sh addresses with the `surge` CLI, which needs the surge account that owns them. For a fork, host `dist/` anywhere static instead.

`npm test` runs the lane-matching simulation in `test_sim.tsx` with assertions, and `npm run typecheck` type-checks the sources.

## Editing lane data

All lane data lives in `src/lanes.json`, and the record format is described in the [Data](#data) table. To fix a lane, edit its record (hours, allowed vehicles, geometry) and rebuild. The app reads the file at build time, so nothing is fetched at runtime.

## Reporting backend

The in-app report form posts JSON to a Cloudflare Worker: the segment index and name, the first and last point of the segment, your text (up to 300 characters), a timestamp, and, only if you tick the box, your device coordinates and accuracy. The form is only offered when the vehicle is not moving. There is a hidden field to catch bots, and the client allows one report a minute. The worker's code is not part of this repository, and reports are kept for up to 90 days. If the POST fails, or if you choose to share instead, the app hands you the same text through the system share sheet or the clipboard.

To run a fork, set `REPORT_ENDPOINT` in `src/App.tsx` to your own endpoint, or set it to an empty string so the form only offers sharing.

## Attribution and licences

- Map tiles: Esri World Street Map, with the attribution the provider requires: Esri, HERE, Garmin, OpenStreetMap contributors.
- Road data: © OpenStreetMap contributors, ODbL.
- Lane data: Israel Ministry of Transport, data.gov.il, CC-BY.
- Geocoding for the destination search: Nominatim. Routing: the public OSRM demo server. Both are free services with usage policies; heavy use should move to your own instances.

The full attribution line is shown in the app under "About and terms of use", together with the terms screen you accept on first run.

## Privacy

Your location is processed on the device and is not sent to any server. The only data that leaves the device is a wrong-lane report, and only when you press send.

## Disclaimer

This is an independent project and is not affiliated with the Ministry of Transport. The app is informational: it is not legal advice and does not replace the signage on the road, which always prevails. Do not look at the screen while driving. The dataset can be out of date, and holidays and special days are not modelled.


## Suspect 24/7 hours and correction layer (Dec 2026)

The government source carries default `00:00–24:00` hours on some unsurveyed segments (for example Derech Levi Eshkol in Holon), so matching the source is not verification against the signed hours. On 21 Dec 2026 the live `nataz_kayam` dataset (package modified 2026-12-07) was recomputed: a segment is flagged `uv: 1` when it is an urban right/left lane, 24h on weekdays and Saturday, with no legitimacy signal (no BRT, no physical division, no road name, no enforcement, HOV/HOT = 0), `PAINT = ללא`, and `LASTCHANGE` more than two years old. That gave 63 source records, 60 of which are present in `lanes.json` and flagged; the app shows "שעות לא מאומתות — בדוק תמרור" on the status card, lane card, search results and driving mode. Flagged does not mean the hours are known wrong.

`src/corrections.json` lists municipal contradictions found by cross-checking Tel Aviv, Jerusalem, Haifa and Holon lists (Yitzhak Elhanan and Derech Shlomo in Tel Aviv, Begin/Yirmiyahu in Jerusalem, Tzahal and Ben Yehuda/Dizengoff Saturday hours, HaLochamim in Holon). Municipal hours are usually enforcement hours, not signed lane hours, so entries stay pending sign-photo confirmation and never silently overwrite `lanes.json`.

Data-refresh check against the 2026-12-07 source: 857 app segments match source hours exactly by name+authority, 147 use name variants that do not join directly, and one joined segment differs (Yigal Alon northbound: app 07:00–19:00 / Fri 07:00–17:00 vs source 07:00–14:00 both) — left unchanged pending verification, not guessed.
