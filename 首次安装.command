#!/bin/bash
cd "$(dirname "$0")" || exit 1
bash scripts/setup-macos.sh
RESULT=$?
if [[ $RESULT -ne 0 ]]; then
 echo '请保存上方报错交给程序员，解决后可重新双击安装。'
 read -r -p '按回车关闭窗口' _
fi
exit "$RESULT"
