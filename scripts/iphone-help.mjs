const escapeHtml=value=>String(value).replace(/[&<>"']/g,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
function webUrl(value,label){
 if(typeof value!=='string'||!value.trim())throw new TypeError(`${label}不能为空`);
 const url=new URL(value);
 if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new TypeError(`${label}须为不含账号密码的 HTTP / HTTPS 地址`);
 return escapeHtml(value);
}

/** Public, read-only LAN instructions. Rendering never reads configuration or starts services. */
export function renderIphoneHelp({appUrl,helpUrl,fingerprint,caName}){
 const app=webUrl(appUrl,'应用地址'),help=webUrl(helpUrl,'说明页地址');
 if(typeof caName!=='string'||!caName.trim()||typeof fingerprint!=='string'||!fingerprint.trim())throw new TypeError('请提供证书名称与 SHA-256 指纹');
 const name=escapeHtml(caName),sha=escapeHtml(fingerprint);
 return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#f5f2e9">
<title>iPhone 本地版使用说明 · 桶与酒头</title>
<style>
:root{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans CJK SC",sans-serif;color:#27382d;background:#f5f2e9;font-synthesis:none;line-height:1.65}*{box-sizing:border-box}body{margin:0;padding:36px 18px max(30px,env(safe-area-inset-bottom));-webkit-text-size-adjust:100%}main{max-width:660px;margin:auto}.eyebrow{font-size:11px;letter-spacing:.14em;color:#78816e;margin:0 0 13px}.brand{display:inline-grid;place-items:center;width:44px;height:44px;border:1px solid #d9dfce;border-radius:13px;background:#e7ecdf;font-size:23px;margin-bottom:22px}h1{font-size:clamp(27px,7vw,37px);line-height:1.25;letter-spacing:-.04em;margin:0 0 14px;font-weight:650}.intro{font-size:14px;color:#73806a;margin:0 0 28px;max-width:34em}.certificate{padding:21px;border:1px solid #d9dfce;border-radius:15px;background:#eaf0e2;margin-bottom:28px}.certificate h2{font-size:12px;color:#6b7c60;font-weight:500;margin:0 0 9px}.ca-name{font-size:16px;font-weight:650;overflow-wrap:anywhere;margin:0 0 16px}.fingerprint-label{font-size:10px;letter-spacing:.1em;color:#7b886e;margin-bottom:5px}.fingerprint{display:block;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.8;color:#4d6545;overflow-wrap:anywhere;white-space:pre-wrap}.certificate p:last-child{margin:13px 0 0;color:#738466;font-size:11px}ol{list-style:none;padding:0;margin:0;counter-reset:step}li{position:relative;padding:23px 0 23px 48px;border-top:1px solid #dfdfd2;counter-increment:step}li::before{content:counter(step);position:absolute;top:23px;left:0;width:29px;height:29px;border:1px solid #d0d8c3;border-radius:50%;display:grid;place-items:center;font-size:12px;color:#5c7750;background:#f0f3e8}h2{font-size:16px;font-weight:650;margin:1px 0 7px}li p{font-size:13px;color:#76816c;margin:0}.route{display:block;font-size:13px;color:#455c3e;margin-top:8px;line-height:1.9}a{color:#42643a;text-underline-offset:4px}a:focus-visible{outline:3px solid #ba9a55;outline-offset:4px}.button{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:11px 18px;margin-top:15px;border-radius:9px;background:#45623d;color:#fff;text-decoration:none;font-size:13px;font-weight:550;border:1px solid #45623d}.button.secondary{background:#fffdf6;color:#45623d;border-color:#cbd6be}.address{display:block;margin-top:11px;font-size:11px;color:#88917d;overflow-wrap:anywhere}.tips{margin-top:8px;padding:21px 0;border-top:1px solid #dfdfd2;font-size:12px;color:#7c866f}.tips p{margin:0 0 9px}.tips p:last-child{margin-bottom:0}footer{padding-top:20px;font-size:10px;line-height:1.8;color:#929984}footer a{color:inherit}.small{font-size:11px}strong{font-weight:650;color:#4b6243}@media(min-width:600px){body{padding-top:58px}main{padding:0 12px}.certificate{padding:24px}li{padding-top:26px;padding-bottom:26px}li::before{top:26px}}
</style>
</head>
<body>
<main>
<header><span class="brand" aria-hidden="true">🍺</span><p class="eyebrow">桶与酒头 / IPHONE LOCAL</p><h1>在 iPhone 上，<br>继续办理店里的事。</h1><p class="intro">首次使用只需完成下面五步。安装并信任本地证书后，即可通过 HTTPS 登录，使用按住说话。</p></header>
<section class="certificate" aria-label="核对本地证书">
<h2>先核对这张证书</h2><p class="ca-name">${name}</p><div class="fingerprint-label">SHA-256 指纹</div><code class="fingerprint">${sha}</code><p>下载和安装时，请确认名称与指纹与这里一致。</p>
</section>
<ol aria-label="iPhone 首次设置步骤">
<li><h2>连接同一个 Wi-Fi</h2><p>让 iPhone 与运行本地版的 Mac 连接同一网络，并在 Safari 中打开本说明页。</p><span class="address">${help}</span></li>
<li><h2>下载本地根证书</h2><p>点击下载；Safari 提示下载描述文件时，选择“允许”。</p><a class="button secondary" href="/ca.cer" download="ca.cer">下载证书 · ca.cer</a></li>
<li><h2>安装刚下载的证书</h2><p>进入 iPhone 设置，打开下载的描述文件，按提示安装。</p><span class="route">设置 → 通用 → VPN 与设备管理</span><p class="small">安装对象：<strong>${name}</strong></p></li>
<li><h2>为这张证书开启完全信任</h2><span class="route">设置 → 通用 → 关于本机 → 证书信任设置</span><p>找到 <strong>${name}</strong>，开启完全信任并确认。</p></li>
<li><h2>打开本地版，允许麦克风</h2><p>通过下方 HTTPS 地址登录。点击“语音办理”，开始说话时允许 Safari 使用麦克风。</p><a class="button" href="${app}">打开桶与酒头 →</a><span class="address">${app}</span></li>
</ol>
<aside class="tips" aria-label="日常使用提示"><p><strong>Mac 保持开机、联网。</strong>使用期间请保持本地服务运行，避免 Mac 休眠；iPhone 继续连接同一网络。</p><p>常用时，可在 Safari 点击“分享”→“添加到主屏幕”，以后从桌面直接打开。</p></aside>
<footer>证书信任操作可参阅 <a href="https://support.apple.com/zh-cn/102390" target="_blank" rel="noopener noreferrer">Apple 官方说明 ↗</a>。<br>此页仅提供局域网安装说明。</footer>
</main>
</body>
</html>`;
}
