# 开发基准

后续开发从 [taproom-online 的 main 分支](https://github.com/oakley-0426/taproom-online/tree/main) 的最新提交开始。新功能使用 `codex/` 前缀分支。开工前核对远端地址、分支、提交及工作区改动。

在服务器测试环境开发和验证，通过后更新测试站并从测试入口核对。构建及数据库回归通过 `/usr/local/bin/taproom-test-queue` 排队。正式服务发布须由用户明确下令。

修改 Next.js 代码前，阅读当前安装版本 `node_modules/next/dist/docs/` 中与改动相关的指南。
