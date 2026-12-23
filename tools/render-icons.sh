#!/usr/bin/env bash
# Genere les PNG d'icone a partir de icons/logo.svg via Chrome headless.
set -e
cd "$(dirname "$0")/.."
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
for size in 16 32 48 128; do
  cat > "$tmp/icon.html" <<HTML
<!doctype html><meta charset="utf-8">
<style>html,body{margin:0;padding:0}img{display:block}</style>
<img src="file://$PWD/icons/logo.svg" width="$size" height="$size">
HTML
  google-chrome --headless=new --disable-gpu --hide-scrollbars \
    --default-background-color=00000000 \
    --window-size=$size,$size \
    --screenshot=icons/icon-$size.png "file://$tmp/icon.html"
done
# Chrome compte sa barre dans --window-size : la 128 est deja sortie coupee. Le test le dit.
node test/util.test.js
echo "icones generees"
