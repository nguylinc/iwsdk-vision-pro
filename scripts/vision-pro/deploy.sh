#!/usr/bin/env bash
# Builds the Vision Pro port's examples and publishes them with their index to
# Cloudflare Pages: https://iwsdk-vision-pro.pages.dev
#
#   scripts/vision-pro/deploy.sh [--out <dir>] [--no-publish] [--branch <name>] [example...]
#
# --branch publishes a preview at https://<name>.iwsdk-vision-pro.pages.dev
# instead of the main site. With no examples it builds every one index.html
# links (publishing only some replaces the whole site). Each example's
# node_modules must be installed (npm install in its folder) against the
# packed packages (scripts/build-tgz.sh).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
here="$root/scripts/vision-pro"
out=""
publish=1
branch=main
examples=()
while [ $# -gt 0 ]; do
  case "$1" in
    --out) out="$2"; shift 2 ;;
    --no-publish) publish=0; shift ;;
    --branch) branch="$2"; shift 2 ;;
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
# Every page carries the headset logger and recorder, off unless the headset
# debug server answers (headset-debug/server.ts).
bun -e '
const [dir, out, ...examples] = process.argv.slice(1);
const script = (await Bun.file(dir + "/logger.js").text()) + "\n" + (await Bun.file(dir + "/recorder.js").text());
new Function(script);
for (const example of examples) {
  const f = out + "/" + example + "/index.html";
  const html = await Bun.file(f).text();
  if (!html.includes("<head>")) throw new Error("no <head> in " + f);
  await Bun.write(f, html.replace("<head>", "<head><script>" + script + "</script>"));
}
' "$here/headset-debug" "$out" "${examples[@]}"
# Pages are fetched fresh, so a reload on the headset gets the latest build.
printf '/\n  Cache-Control: no-store\n/:example/\n  Cache-Control: no-store\n' > "$out/_headers"
echo "----- site in $out"

if [ "$publish" -eq 1 ]; then
  # shellcheck disable=SC1091
  source "$HOME/Documents/personal/rinkagu/infra/scripts/shared-env.sh"
  bunx wrangler pages deploy "$out" --project-name iwsdk-vision-pro --branch "$branch" --commit-dirty=true
fi
