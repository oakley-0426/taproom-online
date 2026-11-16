# 云端测试应用启动与访问

本目录保存 `taproom-test` 的受控启动配置、回环代理与测试域名配置。源码与服务配置可独立检查，线上状态以对应发布记录为准。

`scripts/cloud-test-start.mjs start` 以前台子进程启动当前准确 SHA 发布目录中的 Next（127.0.0.1:3002）。它不管理 MongoDB，不运行数据库准备或种子，不提供 status/stop。状态、停止继续使用 `systemctl` 与公开的 `/api/runtime`，不读取服务来源。

## 批准后的来源接入

1. 先由用户明确云测试服务来源及继承范围；本样例不是批准记录。禁止将旧本机配置整份上传或把 Key 写入源码、JSON 记录、systemd 环境文件及共享证据。
2. 获准的模型、ASR、搜索来源分别使用 `/etc/taproom-test/services/` 下的专用文件。目录由 `taproom-test` 拥有、0700；文件须由该用户拥有、0600、普通文件、单一硬链接，不允许符号链接。来源只在新应用 start 期间按原有 scope 解析器读取，不改写、不记录 Key。
3. `service-selection.example.json` 仅保存来源引用、显式型号及继承关系；审核后按实际选择建立 `/etc/taproom-test/service-selection.json`，由 `taproom-test` 拥有、0600。`inheritsFrom` 必须指向实际批准记录，不能保留样例占位文字。该目录父级仍可保留 root 拥有及0750，不得组可写。
4. 模型来源仅允许既有 `modelConfigurationKeys`；ASR仅允许 `asrConfigurationKeys`；搜索仅允许 `searchConfigurationKeys`。独立搜索来源必须同时具有搜索及研究能力。重启复用同一引用和显式型号，缺六项能力即拒绝启动；外发通知保持关闭。

飞书手动审批读取可通过测试服务独立启用。保持原六项 `service-selection.json` 配置，测试服务的 systemd drop-in 添加以下非敏感文件引用。

```ini
[Service]
Environment=TAPROOM_TEST_FEISHU_CONFIG=/etc/taproom-test/services/feishu.conf
```

凭据助手从测试站的加密配置生成专属 `feishu.conf`，沿用其他服务来源的运行时挂载、属主与文件权限。仅应用启动加载该文件。必须有 `FEISHU_APPROVAL_ENABLED=true`、App ID、App Secret、稳定企业标识及两个不同的审批定义 Code；签名附件开关、DNS 和附件主机列表可按原选择设置。手动审批来源接受已批准的读取设置及可选的付款发起映射；计划同步字段单独配置。省略上述 drop-in 设置即沿用原六项服务。重新加载 systemd 并重启测试服务后，使用订购单的飞书审批资料界面核对结果。

订购单付款发起映射可在同一受控飞书来源中设置 `FEISHU_PAYMENT_SUBMISSION_CONFIG`。取值为单行 JSON 对象。字段 `applicants` 按门店账号稳定 ID 映射到经过确认的飞书 open_id。`amount`、`supplier` 和 `attachment` 均使用实际定义的控件 id 和 type。金额支持 number 或 amount（currency 为 CNY）。供应商支持文本，或 radio、radioV2、checkbox、checkboxV2；选择类必须在供应商控件的 options 对象中逐项登记“供应商稳定 ID 到飞书选项值”的映射。附件支持 image 或 attachment 及其 V2 变体。可选 summary 控件记录逐行文字，可选 details 对象指定明细表 id 及 order、name、amount 三列控件。constants 可填写企业已确认的附加固定字段。仅持付款权限且有具体发起人映射的账号可提交。

付款经办人可通过同源 POST `/api/procurement/booking-invoices` 的 `{"action":"inspectDefinition"}` 核对已配置付款定义的字段名、类型、必填状态、映射与当前 token 的授权范围。此操作只查询定义。token 未报告 scope 时显示未知。实际上传接口、发起审批和状态恢复分别通过单据回执确认。采购图片、PDF 原件和实付凭证保存在测试实例的私有业务集合内，完整备份和恢复覆盖相应关联。

`/etc/taproom-test/app.env` 继续提供已有云测试数据库和非敏感访问选择。启动器要求 `APP_DEPLOYMENT_ENV=test`、`MONGODB_DB=taproom_test`，连接身份须为现有回环27018、`taproom_test_app`、`taproom-rs` 和本库authSource。Cookie显式为 `taproom_cloud_test_session`。仅私有 HTTP 模式设置 `APP_SECURE_COOKIES=false`。启用测试域名时，使用下列 HTTPS 配置。

## 主软件测试域名

[测试域名首页](https://test.naughtymonkey.cn/) 提供现有品牌官网，页脚展示备案号并链接工信部。首页的门店登录进入[语音工作台](https://test.naughtymonkey.cn/tap-control)，旧的 `/?view=`、桶码链接和 Next 路由请求继续进入原应用。Nginx 从 `/var/www/taproom-test-site/current` 读取单独发布的 HTML、CSS、JS、字体和品牌图片。测试应用绑定回环 3002，MongoDB 绑定回环 27018。80 端口使用 [HTTP 配置](nginx-test-domain-http.conf) 提供固定域名跳转和 ACME webroot 验证。有效证书到位、服务启动检查通过后启用 [HTTPS 配置](nginx-test-domain-https.conf)。每次变更先运行 `nginx -t`，成功后重载。Certbot 续期成功后重载 Nginx。

在测试服务的原 EnvironmentFile 之后加载 `/etc/taproom-test/public-domain.env`。它只含四项非敏感设置。

```ini
APP_PUBLIC_ORIGIN=https://test.naughtymonkey.cn
APP_LAN_ORIGIN=https://test.naughtymonkey.cn
APP_TRUSTED_PROXY=true
APP_SECURE_COOKIES=true
```

公开代理固定写入来源信息。登录 Cookie 只发给当前 HTTPS 主机。供应商继续使用原私有代理，公开主机只办理店铺业务。访问日志按请求标识、操作类别、响应和耗时记录，值守可按请求标识核对报错。测试实例的安全和限流设置见[安全交付说明](../../docs/public-ingress-security-2026-11-10.md)。

## 构建与发布

在同一冻结候选的 Linux 发布目录 `/opt/taproom-test/releases/<40位SHA>` 使用锁文件安装及 `APP_DEPLOYMENT_ENV=test` 构建，不能复制 Mac 依赖或 `.next`。启动实际读取 `.next/BUILD_ID`，并给 `/api/runtime` 提供 full 模式与Build ID；缺来源、隐式 `.env` 文件、数据库身份或Cookie冲突都会在创建应用子进程前失败。公用运行身份仍明确 `providerVerified:false`，真实调用结果单独验收。

`startup.conf` 是既有 `taproom-test.service` 的候选 drop-in，主线核对后才安装；不修改正式服务、门禁条件、账号隔离或资源限制。失败时保留原服务及代理备份，回退测试指针；首次无旧测试发布则恢复私有503，不自动修改或恢复数据库。

## 无 Key 验证

```bash
node --check scripts/cloud-test-start.mjs
node --test tests/cloud-test-start.test.mjs
```

这些测试只使用明确标记的内存合成值与注入读取器，不读真实来源、不连数据库、不调用外部提供方。它们不证明云端完整服务或实体设备已可用。

## 已安装的无 Key 框架（2026-10-25）

用户明确要求先把框架搭好，Key白天再处理。本次没有批准、读取、迁移或保存任何服务Key，也没有创建有效来源记录。

现有服务器已经安装测试服务drop-in `/etc/systemd/system/taproom-test.service.d/20-full-services.conf`；保留原release-ready和current构建条件，另要求有效来源记录存在。创建了taproom-test拥有的0700空services目录；0600来源文件和有效service-selection.json均未创建，只有明确命名的example样例。

`nginx-ready.conf`仅放在 `/usr/local/lib/taproom-test-framework/`，指向回环3002，未进入Nginx自动加载目录；海报归档路径单独保留172MiB上限。现有3082仍返回受控503，应用3002没有监听。测试/正式应用仍inactive/disabled，正式旧发布指针不变。没有修改app.env、数据库或正式代理。

无Key只读检查（不读取app.env或服务来源）：

```bash
sudo /usr/bin/python3 /usr/local/lib/taproom-test-framework/framework-status.py --held-check
```

最终18项检查全部通过（含原配置散列核对），另有5项固定路径范围回归通过；测试单元通过systemd-analyze verify，现有Nginx及未启用代理候选均通过nginx -t。原测试unit和503代理备份及安装身份保留在服务器root受限的 `/var/backups/taproom-test/framework.<随机值>/`，备份不包含凭据文件。

仅限尚未激活、current/有效来源/release-ready都未建立且应用停止时，可回退本次框架：

```bash
sudo /usr/bin/python3 /usr/local/lib/taproom-test-framework/rollback-held.py --held-only
```

回退入口校验固定路径、root归属及安装时散列，遇后续改动即拒绝；不启动服务、不改代理或业务库、不读取/删除服务来源。只做过语法和保护条件检查，未实际执行框架回退。应用激活后的代码/代理回退须另按发布记录执行，不能借本入口恢复数据库。

下一步等用户明确处理Key后，再建立批准来源与型号记录、准备受控测试账号/索引、原子切换测试指针并进行完整服务和业务验收。此时不能称为已运行的完整联网测试版；没有设置白天提醒或自动启用任务。

复核修正已落地：大型海报归档不再受到通用96MiB代理上限截断；状态检查在读取安装记录指定的文件前校验root归属、固定路径白名单及发布身份，不能转向app.env或服务来源。候选仍未启用，修正后已重新通过18项检查和两套Nginx语法验证。

## 员工本单海报备存（2026-11-16）

员工入口 `/api/preparation/orders` 与原 `/api/lifecycle` 使用相同的 172 MiB multipart 代理限额；应用仍分别限制 PNG 20 MiB、PSD 150 MiB。测试域名及私有测试代理均须同步该路径规则，其他路径沿用原限额。发布后核对真实生成文件的上传、下载及响应大小；浏览器布局与隔离数据库检查不能代替代理大文件验收。
