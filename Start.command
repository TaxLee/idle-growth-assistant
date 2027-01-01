#!/bin/bash
set -eu
cd -- "$(dirname -- "$0")"
launcher_version='2027-01-02.2'
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin"

start_with_node() {
  local candidate="$1"
  if [[ -x "$candidate" ]] && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)' >/dev/null 2>&1; then
    exec "$candidate" scripts/launch.mjs --release "$launcher_version"
  fi
}
while IFS= read -r candidate; do
  start_with_node "$candidate" </dev/null
done < <(type -ap node 2>/dev/null || true)
for candidate in "$HOME"/.nvm/versions/node/v24*/bin/node; do
  start_with_node "$candidate"
done
echo "找不到可用的 Node.js。请安装 Node.js 24 后重新打开。"
exit 1
