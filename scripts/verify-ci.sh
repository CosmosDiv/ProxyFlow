#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
if [[ $(uname -s) != Darwin || $(uname -m) != arm64 ]]; then
  printf '%s\n' 'This verification script uses the official macOS arm64 test assets.' >&2
  exit 1
fi

pw_work=$(mktemp -d "${TMPDIR:-/tmp}/proxy-workflow-ci.XXXXXX")
trap 'rm -rf "$pw_work"' EXIT

download() {
  local url=$1 digest=$2 name=$3
  curl --fail --silent --show-error --location --retry 2 --max-time 180 \
    --output "$pw_work/$name" "$url"
  (cd "$pw_work" && printf '%s  %s\n' "$digest" "$name" | shasum -a 256 -c -)
}

download https://github.com/sub-store-org/Sub-Store/releases/download/2.44.46/sub-store.bundle.js \
  42b7531c5252bda4ae4f9f322fb1d396a98a46777fa9fefcd3479df9c28473a8 sub-store.bundle.cjs
download https://github.com/sub-store-org/Sub-Store-Front-End/releases/download/2.34.6/dist.zip \
  76d19dc3fcef5ee6faeefba43e44c9a983fdabad85ff792d0372da6c4d648c5f frontend.zip
download https://github.com/MetaCubeX/mihomo/releases/download/v1.19.34/mihomo-darwin-arm64-v1.19.34.gz \
  1a7a20eca63fbbaec90137717465bfde488d0db2a3a79b8fadebf9b2545b6e4c mihomo.gz

unzip -q "$pw_work/frontend.zip" -d "$pw_work/frontend"
gzip -dc "$pw_work/mihomo.gz" > "$pw_work/mihomo"
chmod +x "$pw_work/mihomo"
export PW_SUBSTORE_BUNDLE="$pw_work/sub-store.bundle.cjs"
export PW_SUBSTORE_FRONTEND="$pw_work/frontend/dist"
export PW_MIHOMO="$pw_work/mihomo"
export PW_CHROME=${PW_CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}
if [[ ! -x $PW_CHROME ]]; then
  printf 'Set PW_CHROME to a Chrome executable. Current path: %s\n' "$PW_CHROME" >&2
  exit 1
fi

npm audit --package-lock-only --include=dev
npm ci --include=dev --no-audit
npm run package

# Use the actual 0.5.0 sources when history is available. Never relabel a new build as old.
previous_commit=d15d0f64caa405522d15e17f14c0edad4c6e7b07
if [[ -z ${PW_PREVIOUS_DIST:-} ]] && git cat-file -e "$previous_commit^{commit}" 2>/dev/null; then
  mkdir "$pw_work/previous"
  git archive "$previous_commit" | tar -xf - -C "$pw_work/previous"
  (cd "$pw_work/previous" && npm ci --include=dev --no-audit --offline && npm run build)
  export PW_PREVIOUS_DIST="$pw_work/previous/dist"
fi

pw_version=$(node -p "require('./package.json').version")
pw_candidate="ProxyFlow-$pw_version-candidate"
(cd dist && shasum -a 256 -c "$pw_candidate.tar.gz.sha256")
tar -xzf "dist/$pw_candidate.tar.gz" -C "$pw_work"
(
  cd "$pw_work/$pw_candidate"
  shasum -a 256 -c SHA256SUMS
  npm ci --include=dev --no-audit --offline
  npm test
  node scripts/bench-pipeline.mjs
  # Exercise the exact script and HTML in the archive before rebuilding them.
  node scripts/check-install.mjs --quick
  PW_PREVIOUS_DIST= node scripts/check-install.mjs
  if [[ -n ${PW_PREVIOUS_DIST:-} ]]; then node scripts/check-install.mjs; fi
  node scripts/check-workbench.mjs
  node scripts/check-experience.mjs
  node scripts/check-standard.mjs
  node scripts/check-reliability.mjs
  node scripts/check-ux-051.mjs
  node scripts/check-capacity.mjs
  node scripts/test-integration.mjs --browser
  node scripts/test-front-empty-reject.mjs
  node scripts/test-chain.mjs
  node scripts/test-protocol-chain.mjs
  shasum -a 256 -c SHA256SUMS >/dev/null
  npm run package
)
cmp "dist/$pw_candidate.tar.gz" "$pw_work/$pw_candidate/dist/$pw_candidate.tar.gz"
printf '%s\n' 'The independently rebuilt candidate matches byte for byte.'
