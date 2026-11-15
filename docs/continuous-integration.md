# 自动检查

push 到 main 或 codex/**、面向 main 的 pull_request（含草稿更新）、手动 workflow_dispatch 会运行 CI。四个独立托管 Ubuntu 作业分别执行 basic、typecheck、build、database，fail-fast=false；最终 CI required 只在四项全部成功时通过。安装失败、测试失败、取消和跳过都不会冒充成功。没有自动合并或部署步骤。

使用 Node 22.23.4、npm ci 和仓库锁文件。Actions 固定到官方发布提交，contents:read，checkout 不保留凭据；不注入业务 secrets，不使用 pull_request_target。

## 运行与覆盖

服务器检出不得包含实际 .env 或 .npmrc。依赖用 npm ci 安装。基础入口及数据库入口均从 Makefile 和 package.json 实时解析，拒绝无法理解的配方，新增入口会自动纳入。

- node scripts/ci.mjs basic：先生成 Next 类型，执行 Makefile test 的全部 npm 入口（包含既有 typecheck）。入口失败仍继续后续入口，原脚本内 && 顺序保留。
- node scripts/ci.mjs typecheck：next typegen 后执行原 npm run typecheck。
- /usr/local/bin/taproom-test-queue -- node scripts/ci.mjs build：原 make build，保留 Next 默认类型错误阻断。
- /usr/local/bin/taproom-test-queue -- node scripts/ci.mjs database：启动到停止/清理全部在同一队列作业内。需要 mongod 8.0（Actions 安装 8.0.34）；随机临时目录、空闲回环端口、单节点副本集，等待 primary 后才运行 Makefile test-db 的全部入口。

数据库脚本仅移除 --env-file=.env.local，保留原命令顺序和所有断言；传入本轮独立连接和随机库名。各测试创建/清理自己的随机库，最后停止临时 Mongo 并删除整个本轮临时目录。未完成的同组后继命令显示 blocked，后续组继续执行。单命令默认5分钟、构建20分钟超时；SIGINT/SIGTERM 会停止子进程并清理。

runner 仅白名单传递必要系统环境，显式 synthetic，关闭通知，并预加载 Node TCP/TLS/DNS 出站拦截，只允许回环测试服务。测试用 mock 保持；不读取真实提供方配置、不访问经营数据库、不调用真实提供方。此防护用于防止测试误外呼，不宣称可隔离任意恶意代码。

各项输出 outputs/ci/<mode>/summary.json 和逐项日志；GitHub 作业摘要展示各入口结果。日志作为合成检查 artifacts 保存14天；失败也上传。安装阶段失败可能尚无产物，以该安装步骤日志为准。

## 迁仓依据

反馈说明原审定提交号保留；不再要求新仓包含旧仓 Git 对象，改用 [原字节快照和来源清单](reference/README.md)。完整摘要、全部摘录断言、人工回退断言以及篡改/缺失测试均保留。遗漏的字体附件恢复供原字节比较；本轮不更改字体或使用授权。

## 验收边界

自动检查覆盖现有 Makefile 回归与构建，不替代真实手机、浏览器全部交互、打印机、跨设备、真实飞书/模型调用或恢复验收。本轮是开发检查与历史依据兼容修复，没有数据迁移、经营数据改动或正式发布。测试站在其他任务更新时不以旧 main CI 候选覆盖其运行功能。

准确执行结果见 [本轮验证记录](ci-validation-2026-11-15.md)。
