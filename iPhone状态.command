#!/bin/bash
cd "$(dirname "$0")" || exit 1
bash scripts/iphone-launch.sh status
result=$?
echo
read -r -p '按回车关闭此窗口。' _
exit "$result"
