#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
iphone_node=''
if command -v node >/dev/null 2>&1; then iphone_node=$(command -v node); fi
if [[ -z "$iphone_node" ]]; then
 for candidate in .runtime/node/node-*/bin/node ../../.runtime/node/node-*/bin/node "$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"; do
  if [[ -x "$candidate" ]]; then iphone_node="$candidate"; break; fi
 done
fi
if [[ -z "$iphone_node" ]]; then echo '未找到已安装的 Node，请先恢复本地开发运行环境。' >&2; exit 1; fi
"$iphone_node" scripts/lifecycle-iphone.mjs "${1:-start}" "${@:2}"
