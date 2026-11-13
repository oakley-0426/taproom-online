#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .runtime
/usr/bin/swiftc -module-cache-path "${TMPDIR:-/tmp}/taproom-swift-module-cache" scripts/material-ocr.swift -o .runtime/material-ocr
echo '本地图片／PDF识别组件已准备好。'
