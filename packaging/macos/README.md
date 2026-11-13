# Mac 离线安全内测安装包

只修改 packaging/macos，原业务源码、配置、启动脚本、数据库未修改。
最终第2版 DMG 位于 output/，名称含 Secure-r2；图标来自 public/brand/naughty-monkey-logo.png，原品牌素材保留。

封装：Cocoa 窗口 + 内置 Node/MongoDB + Next standalone。
HTTPS 3100 分别绑定选定物理网卡 IPv4 和127.0.0.1。局域网按真实网卡 netmask 限制同子网私有来源；不采信 X-Forwarded-For。网关强制 Host/Origin 与入口匹配，并拒绝局域网 setup。
仅网关可以向127.0.0.1:3101转发，转发前删除来访者 Forwarded/X-Forwarded-*，重新设置 HTTPS 转发信息供原服务端来源校验使用。Secure Cookie、TLS1.2最低版本、请求大小与超时限制启用。MongoDB只监听127.0.0.1:27019。
应用数据放用户 Application Support/TaproomDesktop，升级保留原数据库。

系统 /usr/bin/openssl 首次启动生成专属 CA 和服务器证书；目录0700/私钥0600，不进入DMG。导出按钮只导出DER公开证书；设备手动信任，安装说明含Apple官方链接。CA复用10年，叶证书365天、地址改变或剩余不足7天时更新。
此实现不是针对路由器转发/本机穿透的完整防护：转发后呈现同子网或本机源地址的请求无法由来源检查区分。不提供“绝不公网泄露”承诺。

构建：临时源码副本设置 output:'standalone'，复制 public、.next/static、初始化脚本和 MongoDB 驱动；仅副本初始化端口改27019。
App.swift分别为x86_64/arm64和macOS14编译；对应架构Node22.14.0、MongoDB8.0.32及sharp/libvips。Icon.swift使用现有Logo裁去空白并转换为PNG/iconutil ICNS。
本地签名后 hdiutil UDZO 生成DMG。不得复制 .env、数据库、备份、用户证书或私钥。保留运行组件许可证。

验证：node security.test.mjs 为网络策略；node verify-lan.mjs 为临时独立库的真实HTTPS集成验证。旧 smoke.mjs 入口现在转到HTTPS集成验证。
更详细证据与边界见 validation.md。本地签名不等于Apple Developer ID签名或公证。
