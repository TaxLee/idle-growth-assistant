#!/bin/bash

set -e
cd -- "$(dirname -- "$0")"

port=5173
launcher_version='2026-12-10.22'
url="http://127.0.0.1:$port/"
fetch_local() {
  /usr/bin/curl -q --noproxy '*' -fsS --max-time 2 "$1" 2>/dev/null
}

if page=$(fetch_local "$url") || /usr/sbin/lsof -nP -i4TCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
  if [[ $page == *'<title>无限升级·成长助手</title>'* && $page == *'"/@vite/client"'* ]]; then
    printf '旧开发版正在运行。请在原终端按 Control+C 停止后，再双击本文件启动离线版。\n' >&2
    exit 1
  fi
  if [[ $page != *'<title>无限升级·成长助手</title>'* ]] ||
    ! worker=$(fetch_local "${url}sw.js") ||
    [[ $worker != *"const cachePrefix = 'idle-growth-assistant:shell:'"* ||
      $worker == *'__PRECACHE_ENTRIES__'* ]]; then
    printf '端口 %s 已被占用，无法启动成长助手。请停止占用该端口的服务后重试。\n' "$port" >&2
    exit 1
  fi
fi

# Finder may launch Terminal with a shorter PATH than an interactive shell.
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"

supports_node() {
  [[ -n $1 ]] && "$1" -e '
    const [major, minor] = process.versions.node.split(".").map(Number)
    // The app-bundled executable cannot load Vite’s native add-ons on macOS.
    const bundledWithChatGPT = process.execPath.includes("/ChatGPT.app/Contents/Resources/")
    process.exit(major === 24 && minor >= 15 && !bundledWithChatGPT ? 0 : 1)
  ' >/dev/null 2>&1
}

node_bin=
while IFS= read -r candidate; do
  if supports_node "$candidate"; then
    node_bin=$candidate
    break
  fi
done < <(type -ap node)

if [[ -z $node_bin ]]; then
  nvm_dir=${NVM_DIR:-${XDG_CONFIG_HOME:-$HOME/.config}/nvm}
  if [[ ! -s $nvm_dir/nvm.sh ]]; then
    nvm_dir="$HOME/.nvm"
  fi
  if [[ -s $nvm_dir/nvm.sh ]] && . "$nvm_dir/nvm.sh" --no-use && nvm use --silent; then
    node_bin=$(command -v node)
  fi
fi

if ! supports_node "$node_bin"; then
  node_bin="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
fi
if ! supports_node "$node_bin"; then
  printf '启动需要 Node.js 24.x（至少 24.15）。请按 README 安装后重试。\n' >&2
  exit 1
fi
export PATH="$(dirname -- "$node_bin"):$PATH"

vite_cli='node_modules/vite/bin/vite.js'
installed_lock='node_modules/.package-lock.json'
if [[ ! -f $vite_cli || ! -f $installed_lock || package-lock.json -nt $installed_lock ]]; then
  if ! npm_version=$(npm --version 2>/dev/null) || [[ ! $npm_version =~ ^[0-9]+\. ]] ||
    (( ${npm_version%%.*} < 11 )); then
    printf '安装或更新依赖需要 npm 11 或更新版本。请按 README 安装后重试。\n' >&2
    exit 1
  fi
  printf '正在同步项目依赖…\n'
  npm ci
fi

printf '正在构建成长助手 %s…\n' "$launcher_version"
exec "$node_bin" scripts/local-preview.mjs --port "$port" --open --launcher-version "$launcher_version"
