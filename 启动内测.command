#!/bin/bash
cd "$(dirname "$0")" || exit 1
TAPROOM_NODE=''
for candidate in .runtime/node/node-v*-darwin-*/bin/node; do
 if [[ -x "$candidate" ]]; then TAPROOM_NODE="$PWD/$candidate"; fi
done
if [[ -z "$TAPROOM_NODE" ]]; then TAPROOM_NODE=$(command -v node || true); fi
if [[ -z "$TAPROOM_NODE" ]] || ! "$TAPROOM_NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)' || [[ ! -f .env.local || ! -d node_modules ]]; then
 echo '尚未完成环境配置，请先双击“首次安装.command”。'
 read -r -p '按回车关闭窗口' _
 exit 1
fi
"$TAPROOM_NODE" --env-file=.env.local scripts/launch.mjs
RESULT=$?
if [[ $RESULT -ne 0 ]]; then read -r -p '启动失败，按回车关闭窗口' _; fi
exit "$RESULT"
