#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
if bash scripts/run-npm.sh internal:lan; then
 exit 0
else
 RESULT=$?
 read -r -p '启动失败，按回车关闭窗口' _ || true
 exit "$RESULT"
fi
