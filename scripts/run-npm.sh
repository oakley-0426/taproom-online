#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Prefer the runtime installed with this project; do not depend on Codex paths.
TAPROOM_NODE=''
for candidate in .runtime/node/node-v*-darwin-*/bin/node; do
 if [[ -x "$candidate" ]]; then TAPROOM_NODE="$PWD/$candidate"; fi
done
if [[ -z "$TAPROOM_NODE" ]]; then TAPROOM_NODE=$(command -v node || true); fi
if [[ -z "$TAPROOM_NODE" ]] || ! "$TAPROOM_NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)'; then
 echo '需要 Node.js 22.13 或更新版本，请先执行 make install。' >&2
 exit 1
fi
export PATH="$(dirname "$TAPROOM_NODE"):$PATH"
command -v npm >/dev/null || { echo '未找到 npm，请执行 make install。' >&2; exit 1; }
if [[ "${1:-}" == --ci ]]; then exec npm ci; fi
if [[ "${1:-}" == restore ]]; then
 shift
 exec npm run restore -- "$@"
fi
[[ $# -eq 1 ]] || { echo '请通过 Makefile 调用此脚本。' >&2; exit 1; }
exec npm run "$1"
