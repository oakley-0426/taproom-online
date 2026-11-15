# CI 验证记录（2026-11-15）

基线 online/main 为 ce28d160567100e6b91df727b2d0806a3a28a8e1，候选 codex/github-ci-checks；服务器浅检出的 commit 和根树均与 GitHub 核对一致。新仓无需旧仓历史对象。

## 已执行结果

- 服务器 npm ci 成功（197 packages）；完整基础 67/67（Next typegen + Makefile 原66入口）、独立 TypeScript、历史依据缺失/篡改验证及 CI runner 5/5 自测通过。
- GitHub f21cbe5620b359d9c3b877d1715f047a5cb51348 的 [push 检查](https://github.com/oakley-0426/taproom-online/actions/runs/43700669522) 与 [PR 检查](https://github.com/oakley-0426/taproom-online/actions/runs/43700672789) 均全部成功：基础、TypeScript、构建、数据库及 CI required。
- 数据库完整54入口、96测试文件，没有删减断言或筛掉失败用例。GitHub 两轮数据库均54/54、cleanup passed。所有测试随机库、共享连接和恢复子进程另经只读复审。
- 服务器数据库与构建均从 /usr/local/bin/taproom-test-queue 提交；其最终机器摘要和最新提交复验结果记录在 [PR #1](https://github.com/oakley-0426/taproom-online/pull/1)，与上面的 GitHub 运行分别记录。

## 过程失败与修复

1. 首次服务器安装遇 ENOSPC。本轮不完整 node_modules 清理后重新安装成功；另仅清理七个已确认无进程或软链引用的旧 release npm 下载缓存，未删除源码、Git、运行构建、依赖、数据库或备份。
2. 首轮 GitHub 7e78a73 的数据库安装因旧密钥地址重定向未跟随而失败；基础/类型/构建通过，CI required 如实失败。修正为官方 pgp.mongodb.com 地址并跟随重定向，shell 启用 pipefail；随后 push/PR 全部通过。
3. 复审修正重复运行读取上轮 Mongo 就绪日志的问题：每次 spawn 前删除本轮固定输出位置的旧日志。此修正后的 runner 自测5/5通过，服务器DB使用此修正；最终HEAD由同一工作流继续验证。
4. 基础回归生成的 Python 字节码加入忽略规则，避免影响构建源码身份。

## 测试站和交付边界

从 https://test.naughtymonkey.cn/ 与 /tap-control 核对均 HTTP200；/api/health ready=true。检查时运行 a55a4d5617ac3a8420b3af52737c1427e1e24173 / Build sUNjjEr9RY7VIfZ0o8vWs，clean/test/full，必需服务无缺项，Flash 型号保持。providerVerified=false，不把配置加载当成真实调用验收。

CI 工作流在候选分支已生效，本轮没有应用功能或数据库迁移。测试站同期由其他任务更新，不以旧 main CI 候选覆盖其运行功能；没有重启测试站、合并 main 或正式部署。真实外部提供方调用为零，真实设备与完整 UI 未重新验收。后续 main 检查须待此 PR 合并后生效。
