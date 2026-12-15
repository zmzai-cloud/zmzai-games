#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
target=${GAMES_HOST:-root@149.88.84.189}
base=/var/www/games
revision=$(date -u +%Y%m%d%H%M%S)-$$
release="$base/releases/$revision"
node --check public/app.js
node ops/build.mjs
ssh "$target" "mkdir -p '$base/releases' && mkdir '$release'"
rsync -rtcz --chmod=Du=rwx,Dgo=rx,Fu=rw,Fgo=r --link-dest="$base/current" dist/ "$target:$release/"
# Precompress large offline games once and share identical files between releases.
ssh "$target" bash -s -- "$base" "$release" <<'REMOTE'
set -euo pipefail
base=$1
release=$2
cd "$release"
find play -name '*.html' -size +128k -print0 | while IFS= read -r -d '' game; do
  if [[ "$game" -ef "$base/current/$game" && -f "$base/current/$game.gz" ]]; then
    ln "$base/current/$game.gz" "$game.gz"
  else
    gzip -6 -c "$game" > "$game.gz"
  fi
done
ln -s "$release" "$base/current-$$"
mv -Tf "$base/current-$$" "$base/current"
readlink "$base/current"
REMOTE
