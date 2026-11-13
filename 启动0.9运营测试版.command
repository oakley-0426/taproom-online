#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
operations_node=''
for candidate in .runtime/node/node-v*-darwin-*/bin/node; do
  if [[ -x "$candidate" ]]; then operations_node="$PWD/$candidate"; fi
done
if [[ -z "$operations_node" ]]; then operations_node=$(command -v node || true); fi
if [[ -z "$operations_node" ]] || ! "$operations_node" -e 'const [major,minor]=process.versions.node.split(".").map(Number);process.exit(major>22||(major===22&&minor>=13)?0:1)'; then
  echo '需要Node.js 22.13或更新版本。请先按README准备本机运行环境。' >&2
  exit 1
fi
"$operations_node" --import tsx scripts/v09-operations-test.mjs start --use-saved-service-sources
open 'http://127.0.0.1:3159/tap-control'
