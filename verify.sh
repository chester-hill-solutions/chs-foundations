#!/usr/bin/env bash
set -euo pipefail
base=https://raw.githubusercontent.com/chester-hill-solutions/cf-opencode/75d2f81e8458db0871c42ee4554e26510b5d8294/tools/vendor
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

bun run build
compare() {
  local name=$1 file="chester-hill-solutions-$1-$2.tgz"
  curl -fsSL "$base/$file" -o "$tmp/$file"
  (cd "$tmp" && printf '%s  %s\n' "$3" "$file" | shasum -a 256 -c -)
  mkdir "$tmp/$name"
  tar -xzf "$tmp/$file" -C "$tmp/$name" package/dist
  diff -qr "$tmp/$name/package/dist" "packages/$name/dist"
  echo "$name $2: identical dist"
}

compare encoding 0.1.0 fe3ad98286923f2e26167ead18020c3a962fa4872cef26285bff00a24e35b90c
compare telemetry 0.1.0 8786c88bc53721a2002c529796e87ff180bdd561030751fabb1a83cdb06fcfaa
