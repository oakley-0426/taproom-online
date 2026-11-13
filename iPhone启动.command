#!/bin/bash
cd "$(dirname "$0")" || exit 1
bash scripts/iphone-launch.sh start
result=$?
echo
read -r -p '按回车关闭此窗口；已启动的服务会继续运行。' _
exit "$result"
