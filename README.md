# 顽啤猴 · 桶与酒头

后续开发以 [taproom-online 的 main 分支](https://github.com/oakley-0426/taproom-online/tree/main) 为基准。新功能从最新的 `main` 创建 `codex/` 分支，在服务器测试环境开发和验收。详见[项目协作规则](AGENTS.md)。

自动检查入口、隔离范围和失败报告见 [CI 说明](docs/continuous-integration.md)。

## 历史版本与运行记录

本轮使用记录开发候选与服务器测试交付见 [使用记录交付](docs/operations-observation-development-2026-11-09.md)，开关、覆盖、备份兼容及实际发布状态分别记录。

当前本机官网：`http://127.0.0.1:3299/`；1.0.0完整试用入口：`http://127.0.0.1:3250/`，旧本地测试服务已停止、原数据文件保留。见[本机试用与停服记录](docs/v1.0.0-local-trial-2026-11-09.md)。

本轮1.0.0候选承接本目录完整后继，完成订单/资料/海报/官网及统一顶部交互；源提交、Build、隔离验证、兼容和正式发布边界见 [1.0.0功能交付](docs/v1.0.0-feature-validation-2026-11-09.md)。安全新方案待独立评审实施；本轮没有推送、切换原用户实例或正式部署。以下版本与运行记录按日期保留为历史。

## 后续本地开发基准（2026-11-06 用户确认）

本目录已集中保存0.10.0完整交付的源码、锁文件、需求、开发文档、验证证据及独立Git历史，作为后续开发基准。历史主目录入口为 `outputs/development-baseline-20261106`，本地分支 `codex/development-baseline-2026-11-06`，完整交付来源 `ba0b455135844357c12d0eb7e253433299efafa1`。后续从本目录及其后继提交开发；准确版本、首次准备、启动与回退索引见 [本地开发基准](docs/local-development-baseline-2026-11-06.md)，已完成的功能及验收边界见 [0.10.0 整合交付](docs/integrated-release-0.10.0.md)。原运行实例保留，新目录本次未安装依赖或启动，说明提交仅保存在本地。下方各轮版本和运行记录为历史。

## 系统管理与可配置数据看板（2026-10-29）

独立 `codex/system-admin-analytics` 从最新0.9.4接续，统一内部与供应商账号、完整供应商提交记录及可拖拽的多视图数据看板。看板按用户参考图采用数据表/仪表盘/展示页导航、组件库、拖拽画布和右侧三页配置；八种真实组件引用根数据，支持字段/筛选/排序/分组、命名视图、样式与撤销恢复，自动同步根记录。使用、权限、统计口径、准确源码和运行证据见 [系统管理交付](docs/system-management.md)。原实例和24固定供应商保留，不自动合并main或正式部署。

## 0.9.4 交付（历史，2026-10-27）

完整承接供应商账号/提报/审核/采购衔接、24固定供应商、酒款资料图片、海报及按钮修复。新独立完整测试版的准确提交、Build、验证和GitHub交付分层见 [0.9.4交付说明](docs/v0.9.4-release.md)，[整合验收及下一步建议](docs/supplier-poster-validation-2026-10-27.md)分别保留。原服务不切换，不合并main或正式部署；下方为各轮历史。

## 0.9.2 交付与独立验收（历史，2026-10-26）

R001–R006：酒标与罐瓶实拍独立编辑预览、可信Untappd评分/人数/来源、必要字体与素材失败重试、三套可修改采用的候选及草稿、清晰图片按钮、中央主文案固定框单/双行适配。开发基础50组、数据库38组、生产构建及来源独立图片/评分7场景与海报8场景通过。

准确生产提交/Build ID、合成复现、字体包匹配与性能限制见[开发验证](docs/v0.9.2-validation.md)；[来源亲自编写的独立验收](docs/v0.9.2-independent-validation.md)与[GitHub API交付及SHA对应](docs/v0.9.2-github-delivery.md)单独保存。字体请求量减少不等于整体首屏已加快，实际服务器与真实提供方/设备未测。仅交付codex分支，未合并main或正式部署；下方0.9.1及更早记录为历史。

## 0.9.1 软件验收冻结（历史，2026-10-25）

本轮以 `523b27d1a5fb0c1adaf3d628fc1d0ef7a256716d` 为准确基线，在独立 `codex/v0.9.1` 完成R001–R008并通过来源聊天独立软件验收。17类主要入口及搜索卡片、文字助手、反馈截图、名称留档、记录布局五项修复均实操复验。完整结论、14张精选截图、61个来源节点和现场边界见[独立验收](docs/v0.9.1-independent-acceptance.md)；需求见[自包含清单](docs/v0.9.1-development-handoff.md)，自动化和运行见[开发验证交接](docs/v0.9.1-validation.md)。

运行应用源码 `6087ce709976c293502be49ca28b1d0a92855593`，Build `S39w-itwdQLBCen-X4kho`。最终基础49组／Node runner212及独立build通过；数据库37组／runner286在后端提交 `5de8419` 通过，最后仅三条CSS未重跑DB。两实例最终只读健康均0错误、0待核对。3168保持synthetic，3169保持full且六项已批准能力均加载，同一数据库、账号、Cookie、草稿和服务来源保留。
本次冻结只提交文档和脱敏证据，不改应用代码或重建运行构建；Git HEAD／tree与运行提交单独核对。GitHub上传由来源根据冻结清单执行，本开发聊天未上传、合并main或正式部署。真实手机、设备、跨设备、外部租户和经营库恢复等限制以独立验收报告为准。下方旧版本、端口与交付均为各轮历史。

## 前序 0.9 运营测试记录（历史）

本候选为 `codex/v0.9-operations-test` / `0.9.0-test.1`，承接用户指定3158的完整0.8.4源码与数据快照。六个主入口为语音工作台、订购单、酒款准备、酒款数据库、实物库存、酒头与在售；原工作表、算价、海报、盘点、日报、供应商、反馈和账号能力继续保留。

本机已经准备好运营测试实例后，可双击 **`启动0.9运营测试版.command`**，或运行 `node --import tsx scripts/v09-operations-test.mjs start --use-saved-service-sources`，进入 `http://127.0.0.1:3159/tap-control`。账号沿用3158数据快照，需要重新登录；两个实例的数据与登录状态独立。原3158源码、构建、服务和数据保留。

首次准备、新空库恢复、受控服务配置、停启、可回退代码及实际验证结果见 [V0.9交付与运营测试](docs/v0.9-operations-test.md)。已确认范围见 [整合需求与14项更改](docs/voice-led-lifecycle-ui-optimization-plan-2026-10-23.md)。正式部署及合并main不在本轮范围内。

## 以下为前序版本历史

最新本地可上传候选 `codex/employee-mobile-voice-inventory` 从飞书手动同步 `ff828a6` 承接：员工完整分组权限单、手机界面、语音后同卡一次确认、实物库存导航、同款折叠、上枪缺项提示及手机ASR修复。用户确认的统计定义、验证证据、源码包与回退见[本轮交付](docs/employee-mobile-release.md)。仅隔离合成测试与本地交付，未推送、合并或部署。

以下各候选为保留的历史说明。

上一轮云端界面候选 `codex/ui-procurement-cloud`：独立 `/orders` 订购单、采购到货总览、四字段选填和反馈入口布局。使用、权限、兼容回退及本轮验证进度见 [订购与反馈界面说明](docs/ui-procurement-cloud.md)。仅隔离合成开发与本地候选，不推送或部署；下方本机运行与真实联调记录保留为历史。

当前本地候选 `codex/v0.8-lifecycle-voice` 已补齐订购单逐款语音、定价/杯型/同ID资料/海报/实收/上下枪流程，使用与实际验收见 [语音逐款办理](docs/lifecycle-voice-control.md)。**用iPhone访问：双击 `iPhone启动.command`，手机同Wi-Fi扫码安装指定证书，再进入HTTPS工作台**；启动、停止与手机设置见 [iPhone本地使用](docs/iphone-local.md)。保留现有数据和原本地版本，不推送、合并或部署。

以下为历史交接：原业务主线及云端接续见 [生命周期交接](docs/lifecycle-cloud-handoff.md)、[数据联动检查](docs/lifecycle-data-linkage-audit.md) 和 [业务流程图](docs/lifecycle-workflow.md)。用户当时授权推送独立分支 `codex/v0.8-lifecycle-cloud-handoff`；该交接时采购独立页面为阶段重排，定价/杯型/海报完整数据接力仍待补齐。

当前本地新增：**桶装酒订购图片 → 本机识别 → 人工核对 → 登记原采购单 → 语音关联实收**，分支 `codex/feishu-approval-readonly-local`。飞书 API 仅预留，仍未启用；本轮使用隔离合成库，未切换现有服务。用法、权限、备份与验证见 [图片采购登记](docs/purchase-image-import.md)。

以下为 V0.8 原包交接：开发包版本为 **0.8.0**，主仓为 [oakley-0426/taproom-operations](https://github.com/oakley-0426/taproom-operations)，功能分支为 `codex/v0.8-voice-business-actions`，基线是已推送的 `codex/v0.7-local-config-test-repair` 提交 `31ce0572539e88c8c23d4a1f3910dcd0f04dfeed`。V0.8 在同一完整系统中接续开发语音业务助手；保留采购、库存、定价、酒款、权限及原导航。用法、运行配置和验收边界见 [V0.8 语音业务助手](docs/v0.8-voice-business.md)。

用户人工验证请按 [完整使用路线](docs/v0.8-user-validation-route.md)；下一轮范围选择见 [开发建议与验收标准](docs/v0.8-next-development.md)。云端合成回归与 Mac 真实服务联调分别记录，现有 3113 不自动切换。

本轮只在云端使用合成数据开发测试，未推送、合并、部署、访问Mac或真实库、配置凭据、调用真实腾讯服务。默认禁用外发；模拟测试不等于真实接入验收。定价仅预览，缺价跳过、自动推荐门槛、价格正式写回及表头标签等未决项继续保留。

先读[V0.7需求映射与计划](docs/v0.7/requirements-and-plan.md)、[启动与回退](docs/v0.7/run-and-rollback.md)、[实际验收](docs/v0.7/validation.md)；定价/腾讯详细说明见同目录；追加Excel供应商标签范围见[供应商标签说明](docs/v0.7/supplier-labels.md)。以下旧轮次说明与本机运行记录仅保留历史。

未来正式运行目标为云端；当前下文仍描述本地内测／开发验证，云端部署尚未实施。旧本地DMG安装镜像已删除，全部源码保留。

获取完整代码后，将项目放在本机用户拥有读写权限的目录。

## 历史：开发者统一工作流候选

本轮面向软件开发商，从已验证 `79d740a` 在独立 `codex/developer-health-ui` 开发，保留原候选。页面显示完整版本、构建提交与明确的环境标识；只读主数据检查与跨平台检查／独立系统／回归入口见[开发者工作流](docs/developer-workflow.md)。不新增业务导航或平行数据源，不假定用户持有门店经营数据；实际 Mac、经营库、3107升级及真实腾讯识别均不在本轮验证范围。

## 历史：上下枪助手开发候选

独立页面 `/tap-control` 使用“先识别 → 核对具体对象与影响 → 人工确认 → 执行”。本地文字流程沿用同一库存、权限及事务；语音和图片当前只提供本地预览，真实识别未接通。此分支仅本地开发测试，未上线。详见[使用说明与分支依赖](docs/tap-control.md)、[模型接入边界](docs/tap-control-model-integration.md)和[验收记录](docs/tap-control-validation.md)。

腾讯供应商已选，协议适配已追加，仍默认关闭且没有真实网络transport；[追加回归](docs/tap-control-tencent-validation.md)与[明早接入决策](docs/tap-control-tencent-checklist.md)分别说明已测部分和未授权事项。

2026-10-18 云端开发继续将助手接入完整权限导航，核对主数据唯一来源、并发事务、初始化及跨模块快照；见[整合说明](docs/system-integration.md)、[主数据审计](docs/master-data-integrity-audit.md)和[整合验收](docs/system-integration-validation.md)。没有连接或切换用户本机 3107，真实模型仍禁用。

## 主仓与后续开发

后续开发以 [taproom-online 的 main 分支](https://github.com/oakley-0426/taproom-online/tree/main) 为基准。新功能从最新的 `main` 创建 `codex/` 分支，在服务器测试环境开发和验收。

## 员工权限开发分支

新增统一权限、岗位模板与员工生命周期实现候选，见[中文员工使用说明与权限矩阵](docs/employee-permissions.md)和[验证证据及阻塞](docs/employee-permissions-validation.md)。未部署或迁移生产；数据库集成测试受环境阻塞，原下文历史内测记录不代表此分支已验收。

## 店员与管理员使用入口

V0.5阅读入口：员工先看[使用说明中的三分钟上手及异常处理](docs/system-user-guide.md#员工三分钟上手)，管理员再看资料确认、日报与备份；程序员查看[交付与排障](docs/system-user-guide.md#程序员交付与排障)和[V0.5风险说明](docs/database-system-linkage-report.md)。说明区分当前能力、历史验证和云端上线待办。

## 开发者与 AI 接手入口

共享规则在 [AGENTS.md](AGENTS.md)，新会话先读 [项目概况](docs/project-context.md)，继续未完工作再读 [交接记录](docs/handoff.md)；设计背景见 [决策记录](docs/decisions.md)。按任务读取详细资料，避免每次加载全文。Claude 入口沿用 CLAUDE.md 对 AGENTS.md 的引用。

仓库内验证技能位于 `.agents/skills/taproom-change-validation/SKILL.md`；支持仓库技能的 Codex 客户端可发现，也可显式调用 `$taproom-change-validation`。若客户端未发现，直接按文件内流程执行。仓库规则与知识须随源码共享，不依赖成员个人记忆。更新时同步对应文档及交接状态，不记录敏感配置或现场 IP。

## 新电脑一键安装

支持 macOS 14 或更新版本，Intel / Apple Silicon 均可。Catalina 10.15 不符合当前 MongoDB 8 的系统要求，请先升级系统或换用电脑。

1. 解压完整代码包（或克隆仓库）。
2. 双击“首次安装.command”，首次安装需联网；自动下载并校验 Node.js 22.14.0 和 MongoDB 8.0.32，安装锁定依赖、构建应用、初始化本地数据库并启动。无需 Homebrew 或管理员密码。
3. 打开 http://localhost:3000/ 创建管理员账号。初始数据库为空，不带原门店数据及账号。
4. 以后双击“启动内测.command”；关闭服务使用 Control+C，保持电脑开机且终端窗口开启。

若 macOS 阻止运行，请在 Finder 右键打开。若下载后缺少执行权限，在项目目录执行 `chmod +x *.command`；也可在终端运行 `bash 首次安装.command`。安装失败可重复执行，已有 `.env.local` 与数据库文件不会被覆盖。更新代码后停止服务并重新运行首次安装入口，以重新安装依赖和构建。请勿同时运行两个安装入口。

运行文件、数据库和日志都位于项目 `.runtime` 中，不会上传到 GitHub；更换电脑需在新电脑执行首次安装。数据库默认只监听本机 27018，应用首次安装只监听本机 3000。手机测试需要另外配置局域网地址与允许来源，HTTP 局域网访问不能解决相机扫码的 HTTPS 要求。

仅检查兼容性可执行 `bash scripts/setup-macos.sh --check`，不下载、不修改数据库。下载失败时检查网络后重试；启动失败时将终端报错及 `.runtime/mongodb/logs/mongod.log` 提供给程序员。此入口用于本地内测，不自动设置开机启动或迁移已有数据。

## 用 Makefile 简化操作

在终端进入项目文件夹后，执行 `make` 查看全部命令。首次安装使用 `make install`，之后日常使用 `make start`，浏览器打开 http://localhost:3000/；保持窗口开启，按 Control+C 停止。

| 命令 | 用途 |
|---|---|
| `make lan` | 构建并启动局域网访问，先停止原服务 |
| `make check` | 检查 Mac 系统兼容性，不安装或修改数据 |
| `make build` | 更新代码后重新构建，先停止应用 |
| `make deps` | 按 package-lock.json 安装依赖 |
| `make test` | 类型、业务、酒款、图片、来源、材料、搜索与备份规则测试 |
| `make test-db` | 数据库集成测试，需数据库运行中 |
| `make backup` | 导出备份至 backups，需数据库运行中 |
| `make restore-check BACKUP_FILE=备份路径` | 离线校验文件，不写数据库 |
| `make restore BACKUP_FILE=备份路径 RESTORE_DB=新库名` | 恢复到全新独立库，拒绝覆盖已有库 |
| `make restore-drill` | 备份当前数据并演练恢复，成功后清理本次临时库 |
| `make dev` | 程序员开发模式，需数据库运行中 |
| `make db-init` | 初始化副本集及索引，需数据库运行中 |

Makefile 优先使用首次安装下载的项目内 Node，也支持符合版本要求的系统 Node。它与双击入口使用同一数据库和配置。若提示没有 `make`，Mac 可安装 Apple Command Line Tools；也可以继续使用双击入口，无需安装 make。`make install` 完成后会保持应用运行，不会自动退出。

## 局域网内所有终端访问

完成首次安装后，先在本机 http://localhost:3000/ 创建管理员账号，再在原启动窗口按 Control+C 停止服务。双击“启动局域网.command”，或执行 `make lan`。入口每次重新构建，随后启动本地数据库及网站，并显示例如 `http://<局域网地址>:3000/` 的地址。

所有手机、平板和电脑连接同一局域网，在浏览器输入显示的同一个地址，即可登录使用。数据库仍只监听本机；此入口临时配置网站监听地址和允许来源，不修改 `.env.local`。保持服务器电脑开机、联网及启动窗口开启，按 Control+C 停止。

若存在多个内网地址（如 VPN、多个网卡），脚本会列出地址，执行 `LAN_IP=<局域网地址> make lan` 指定门店网络的地址。IP 变化后重新启动并使用新地址；可在路由器中为服务器保留固定地址。

无法访问时，检查终端是否在相同网络、路由器是否开启访客网络或设备隔离，以及 macOS 防火墙是否允许该 Node 程序的入站连接。脚本不会修改防火墙或路由器配置；网络允许终端之间通信时才能互相访问。HTTP 支持日常网页操作，手机相机扫码需要另行配置 HTTPS。局域网 HTTP 模式使用非 Secure 会话 Cookie；HTTPS 部署请使用独立配置。不要将路由器 3000 端口转发到公网。

## 开始测试

双击本目录的“启动内测.command”，保持打开的窗口运行，电脑浏览器打开 http://localhost:3000/ 。第一次访问设置自己的管理员账号和至少10位密码。初始数据库为空，可录入测试酒桶或使用演示数据。管理员登录后，通过“店员账号”创建各店员独立账号。

默认本机入口不能让其他设备访问127.0.0.1；局域网网页访问使用上文入口，相机扫码仍需HTTPS安全访问环境。本次不公开数据库或网站，也未改系统防火墙。通过网页填写的账号密码使用scrypt加盐保存，登录凭据在HttpOnly/SameSite会话Cookie中，门店登录默认 24 小时到期，勾选“保持登录 30 天”后从本次登录起 30 天到期。

本机MongoDB只监听127.0.0.1:27018，数据库名`taproom_internal`。运行的是单节点副本集，支持跨集合事务，但单节点不提供多机容灾。当前本机数据库未启用MongoDB用户认证，限此Mac、非敏感测试数据；改成远程部署前必须加数据库认证、TLS与应用访问控制。MongoDB进程只由当前用户在项目内启动，未设置系统开机服务。

## 文件在哪里

- `app/taproom.tsx`：20酒头、四块黑板、库存、盘点和日报界面。
- `app/login-panel.tsx`、`app/team/client.tsx`：管理员设置、登录和共享员工管理；`app/team/page.tsx`保留独立入口。
- `lib/domain.ts`：现有门店业务规则，保留V0.1的操作口径。
- `lib/auth.ts`：密码散列和会话身份；不再依赖Sites转发身份。
- `db/store.ts`：MongoDB集合读写、版本校验和事务保存。
- `scripts/mongo.mjs`：连接与索引。
- `scripts/init-db.mjs`：本机单节点副本集及索引初始化。
- `scripts/launch.mjs`、`启动内测.command`：启动数据库及应用。
- `scripts/backup.mjs`：业务集合及账号散列的本地备份，不含活跃登录会话。
- `.env.local`：本机连接配置，不进Git；`.env.example`是配置模板。
- `.runtime/mongodb/data`：本机实际数据库文件；`logs`保存数据库日志。
- `backups`：执行备份后生成的文件。

原测试版仍在原工作目录`wo-y/taproom-test`。本版使用新数据库，未迁移或覆盖原D1测试库存。源码包不自动携带原本地数据。如需迁移，先导出并核对，再写独立导入工具，不复制数据库目录代替导入。

## 数据库结构

| 集合 | 内容 |
|---|---|
| store_meta | 当前营业日、闭店日期、桶号序列、管理员身份、门店版本 |
| beers | 酒款档案 |
| kegs | 一桶一条记录 |
| tap_sessions | 每段上下枪会话，含有效绑定标志与酒款ID |
| keg_events | 操作历史 |
| daily_reports | 营业日及版本化文字日报 |
| stocktakes | 盘点任务及应见/实见明细（单任务内嵌） |
| idempotency_requests | 每次请求幂等键、内容指纹和原结果 |
| users | 管理员、店员账号和密码散列 |
| auth_sessions | 到期自动清理的登录会话 |
| login_attempts | 登录失败计数及过期时间，排除于业务备份 |
| suppliers | 供货资料、可供酒款和独立version |
| beer_images | 本地图片元数据及兼容旧图片 |
| beer_image_files.files / .chunks | 图片原件GridFS元信息及分块 |
| catalog_research | 正式资料行、beerId／supplierId／cupId、逐行version和搜集证据 |
| catalog_cups / catalog_options | 杯型、资料标签和详细分类映射 |
| catalog_search_drafts | 账号隔离的搜索证据草稿，7天TTL |
| catalog_files | 资料文件元信息、索引状态及兼容旧BSON原件 |
| catalog_file_data.files / .chunks | 资料原件GridFS元信息及分块 |
| catalog_file_text | 完整提取文字片段索引 |
| catalog_hidden_beers / catalog_deleted_rows | 工作表隐藏投影及资料行删除快照，保留主档与库存 |
| restore_status | 新库恢复状态，排除于业务备份；非verified拒绝业务访问 |

有效tap_sessions对tap、kegId、slot、beerId分别有唯一索引，暂停仍算有效绑定。daily_reports按营业日和版本号唯一。users账号唯一。索引由初始化脚本创建，不在每次请求时创建。

门店修改通过store_meta版本条件更新控制并发，再在同一MongoDB事务中更新受影响的实体和幂等记录。失效的旧会话先结束，再创建新绑定，防止唯一索引冲突。读操作使用快照事务获取一致门店状态。当前为了复用已确认界面和规则，仍把集合读成内存Store后运算；不是直接把全部状态写进一个MongoDB文档。历史增长后的查询分页、归档与按命令局部查询尚待优化。

## 程序员运行方式

Node.js ≥22.13，npm。依赖锁定在package-lock.json。

```sh
npm ci
# 按 .env.example 配置本机 .env.local
# 启动 mongod：127.0.0.1:27018，--replSet taproom-rs
npm run db:init
npm run build
npm run internal
```

安装入口按Mac的CPU架构下载MongoDB运行文件至`.runtime/mongodb/`，并按官方发布清单校验SHA256。换另一台Mac时重新执行安装入口。启动入口优先使用项目内下载的 Node，缺少时检查系统 Node 版本；不依赖 Codex 或开发者电脑路径。

开发调试使用`npm run dev`；本机文件监听数量限制曾导致开发服务反复重启，内测入口采用构建后的`next start`。修改代码后先停止应用、执行`npm run build`再启动；业务数据库保持不变。

```sh
npm run typecheck
npm run test:domain
npm run test:beers
npm run test:images
npm run test:origin
npm run test:mongo
npm run backup
```

Mongo测试使用随机命名的独立测试数据库，结束时只删除这个测试自身创建的数据库，不改内测库。备份权限为当前用户可读写，包含账号密码散列，请勿公开。新增备份覆盖23个业务集合，以v3流式EJSON记录保存并校验计数／SHA-256；兼容历史v1／v2。恢复到全新独立库，核对内容并重建索引，全部通过才标记verified；失败目标不能接入业务，恢复后需重新登录。不会覆盖原库或自动切换应用；操作、回滚与演练见 [备份恢复说明](docs/backup-restore.md)。备份不包含运行文件及环境配置，也没有自动异地副本。

正式HTTPS部署设置`APP_SECURE_COOKIES=true`；本机HTTP内测不设置Secure Cookie。当前管理员初始化仅允许本机请求，没有默认固定密码。个人改密和管理员重置已实现并使旧会话失效；账号禁用管理界面和员工管理完整审计仍待补充，不要直接公开此内测实例。

## 业务范围与测试

销售位左侧只在已有在枪或待上枪实物时显示酒名、酒标、风格及桶数。点击在枪酒名即可在酒板内维护该桶状态。右侧有实物备桶时，点备款旁的「上枪」即核对该桶并接至左侧；若原桶在枪，须核对其售罄以及实际接桶，换桶一次提交。左侧酒名或编号仍可办理当前桶的操作。成功后酒板原位更新酒头、库存和备款。操作按账号现有权限显示。

酒板概况的每个销售位左侧显示当前酒款，右侧显示可接替的备款和实物桶号。确认售罄下枪后，已喝完的桶退出，备桶移到左侧显示“待上枪”。若上一款还存有另一桶可用实物，它可作为下一轮备款。现场办理上枪后才显示酒头、实际上枪时间及本次在枪时长。暂停供应期间酒桶仍连接酒头，继续计时；重新上枪按本次接桶时间起算。

20 个销售位按编号从 A1 到 D5 排列，A 至 D 仅用于标记位置。每个位均可安排任何酒款，包括跨板酒款和尚未归类的酒款。入库分位、上枪和接续使用同一规则。「选择下一款」显示全店实物库存和可用情况，已占用或过期的桶无法重复安排。

在“预定状态”点击酒名可打开对应酒款主档。展开“订购来源与物流”后，点击供应商可查看对应订购单。

酒名下的“在库 N 桶”与酒板的“在库状态”同口径，统计店内未在枪实物。已售罄、退货和报废的桶退出统计。已经分配或需要核对的桶仍可计入实物总数。右侧按本销售位可接替的库存展示备款；还有候选可选时显示“待选备款”，可用备桶用尽时显示“库存为空”。

手动上枪无需填写物理酒头号。从酒板或酒桶详情进入时，接桶确认处显示编号最小的空闲酒头。从指定酒头进入或原位换桶时，使用该酒头。

在语音工作台办理上枪时，只输入酒款或完整桶号即可预览。酒头号选填，留空时预览推荐编号最小的空闲物理酒头，批量上枪会为明确指定的号码留位。现场核对预览中的酒头与实物桶、完成接管后再确认。全部酒头已占用时，需先处理实际占用。

沿用20物理酒头、20独立销售位、一在售一备用、首次上枪累计、售罄/暂停/临时/异常各独立操作、管理员结束营业、盘点不自动改库存。工作表价格属于资料字段，不计算采购订单／成本；未实现有赞、供应商订单、在途库存或传感器计量。

通过：类型检查、生产构建、19项原业务转换/拒绝场景、Mongo管理员初始化、身份验证、入库持久化、幂等重试、旧版本拒绝、并发版本竞争、有效绑定唯一约束与事务回滚。

现场未验收：真实打印机、Apple手机相机、多人手机网络、账号生命周期、跨电脑恢复与实际切换。2026-10-13 已执行本机当前数据到独立库的恢复演练；详细证据与基础检查边界见 [handoff.md](docs/handoff.md)。2026-10-15已统一按实际上海日期计算可用备用，过期实物仍保留并由管理员明确处置；分类映射、响应乱序、供应商刷新、编辑离页、海报选项及图片关联保护见[本轮联动报告](docs/database-system-linkage-report.md)。旧历史验收不等于本轮全系统验收。

## 第一轮内测建议

1. 管理员设置账号，创建一名店员；分别登录检查权限。
2. 载入演示库存或填写测试入库，核对每桶独立编号及标签。
3. 售罄换桶；临时下枪再上枪核对首次时间保留；酒枪暂停与酒桶异常分别处理。
4. 从两个浏览器页面提交操作，确认过期页面会要求重新核对。
5. 扫码/手输周盘点，重复扫描不重复计数，保存差异。
6. 管理员结束营业，复制日报，再用补录原因更新版本。
7. 用“内测反馈.csv”记下步骤、预期与实际结果；测试结束后备份。

## 2026-10-03 本地地址修复

NextRequest内部会将127.0.0.1归一化为localhost，原来源比较因而误拒绝请求。新的lib/request-origin.ts使用请求Host核对浏览器Origin，并限制loopback主机映射，认证、团队和业务接口复用该校验；已补真实NextRequest回归测试。已重新构建并重启。本机实际HTTP检查确认localhost和127.0.0.1均可通过来源校验，外部来源仍被拒绝。启动入口优先展示localhost:3000。
