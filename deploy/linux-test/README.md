# Ubuntu 云端隔离测试

适用：全新 Ubuntu 22.04 x86_64 测试服务器。现有数据库不要直接执行 bootstrap。

本目录安装 Node.js 22.22.3（官方 SHA256 校验）与 MongoDB 官方 8.0 仓库软件包，使用 systemd 启动。MongoDB 单节点副本集名为 `taproom-rs`，只监听本机 27018；应用只监听本机 3000。公网无需开放应用和数据库端口。

执行顺序：

1. `bash deploy/linux-test/install-runtime.sh` 安装运行环境。
2. 将排除 `.env*`、`.runtime`、`node_modules`、`.next`、备份与本地打包产物的代码放到 `/home/ubuntu/taproom-test`，运行 `npm ci`。
3. 首次数据库启动时临时省略 `mongod.conf` 的 security 段，保持 loopback 绑定。运行 `node deploy/linux-test/bootstrap-db.mjs`；它拒绝覆盖已有 `.env.local`。
4. 生成随机副本集 keyFile 至 `/etc/taproom-mongo.key`，属主 mongodb、权限 400。安装完整 mongod.conf 并重启、启用 mongod。
5. 使用 `.env.db-admin` 运行 `scripts/init-db.mjs` 创建索引；应用运行时使用仅有测试库 readWrite 权限的 `.env.local`。
6. `make test`；数据库测试使用 `.env.db-admin` 中的 URI 显式传入环境运行 `make test-db`，测试自行创建随机独立数据库；`make build`。
7. 安装 `taproom-test.service` 到 systemd，执行 daemon-reload、enable --now。
8. 使用 SSH 本地端口转发访问本机浏览器；通过网页自行设置测试管理员账号。密码不写入仓库或聊天。

环境文件、密钥和备份只能保留于受限运维存储，不进入版本控制。`.env.db-admin` 权限高于应用用户，仅用于初始化、验证和备份。HTTP Cookie 配置仅适用于 SSH 加密隧道中的本机 HTTP 入口，不适用于公网网站；公网 HTTPS 上线前需另行配置 Secure Cookie、来源校验和代理。

手动备份演练：暂停业务写入后执行 `node --env-file=.env.db-admin deploy/linux-test/backup-check.mjs`。它导出测试库至权限受限的 backups 目录，恢复到随机新库，比较集合文档数量后只删除该随机库。该检查不代表业务数据逐字段比对或灾难恢复验收；空库演练不代表真实数据已验证。备份包含账号散列，不能公开。当前没有定时备份、异地副本或保留策略，需后续补齐；恢复到实际业务库需另行制定停机、备份与回滚步骤。

服务可通过 `systemctl status taproom-test mongod` 检查。代码更新前备份并保存旧版本，在新发布目录构建验证后再切换；不要覆盖数据库目录。SSH 隧道中断后重新建立，不影响服务器服务。
