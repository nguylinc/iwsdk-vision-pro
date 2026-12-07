#!/usr/bin/env bash
# Builds the Vision Pro port's examples and publishes them with their index to
# Cloudflare Pages: https://iwsdk-vision-pro.pages.dev
#
#   scripts/vision-pro/deploy.sh [--out <dir>] [--no-publish] [example...]
#
# With no examples it builds every one index.html links. Each example's
# node_modules must be installed (npm install in its folder) against the
# packed packages (scripts/build-tgz.sh).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
here="$root/scripts/vision-pro"
out=""
publish=1
examples=()
while [ $# -gt 0 ]; do
  case "$1" in
    --out) out="$2"; shift 2 ;;
    --no-publish) publish=0; shift ;;
    -h|--help) sed -n 2,9p "$0"; exit 0 ;;
    *) examples+=("$1"); shift ;;
  esac
done
if [ ${#examples[@]} -eq 0 ]; then
  mapfile -t examples < <(grep -o 'href="\./[a-z-]*/"' "$here/index.html" | sed 's|href="\./||; s|/"||')
fi
out="${out:-$(mktemp -d /tmp/iwsdk-vision-pro-site.XXXX)}"

for example in "${examples[@]}"; do
  echo "----- building $example"
  (cd "$root/examples/$example" && npx vite build --outDir "$out/$example" --emptyOutDir > "/tmp/iwsdk-vision-pro-build-$example.log" 2>&1) \
    || { tail -20 "/tmp/iwsdk-vision-pro-build-$example.log" >&2; exit 1; }
done
cp "$here/index.html" "$out/index.html"
echo "----- site in $out"

if [ "$publish" -eq 1 ]; then
  # shellcheck disable=SC1091
  source "$HOME/Documents/personal/rinkagu/infra/scripts/shared-env.sh"
  bunx wrangler pages deploy "$out" --project-name iwsdk-vision-pro --branch main --commit-dirty=true
fi
