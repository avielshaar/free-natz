#!/bin/bash
# Explicit deploy step: build, then publish dist/ to both surge.sh addresses.
# Needs a surge account that owns these domains. Nothing here runs on build.
set -euo pipefail
cd "$(dirname "$0")"

bash build.sh
npx surge dist free-natz.surge.sh
npx surge dist natz-lane-aviel.surge.sh
