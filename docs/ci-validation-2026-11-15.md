# CI 验证记录（2026-11-15）

基线 online/main 为 ce28d160567100e6b91df727b2d0806a3a28a8e1，候选 codex/github-ci-checks；服务器浅检出的 commit 和根树均与 GitHub 核对一致。未借用旧仓历史使检查通过。

已实际完成 npm ci（197 packages）、Next typegen、TypeScript 检查、历史依据缺失/篡改检查与 CI runner 5 项自测。完整基础、数据库和构建矩阵正在执行，最终结果将补记；不能据此称为全部通过。

首次安装遇服务器 ENOSPC：本轮不完整 node_modules 清理后重新安装成功；另仅清理七个已确认无进程或软链引用的旧 release npm 下载缓存，未删除源码、Git、运行构建、依赖、数据库或备份。

本轮不合并 main、不部署正式服务。测试站处于其他任务更新中，CI 候选不覆盖其已更新功能。真实外部提供方调用为零；真实设备与完整 UI 未重新验收。
