import Cocoa
import Darwin
final class App: NSObject, NSApplicationDelegate {
 var window:NSWindow!; var address=NSPopUpButton(); var status=NSTextField(labelWithString:"选择门店网络后启动"); var process:Process?; var url=""; var lock:Int32 = -1
 func applicationDidFinishLaunching(_ n:Notification){
  let dir=FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/TaproomDesktop")
  try? FileManager.default.createDirectory(at:dir,withIntermediateDirectories:true)
  lock=open(dir.appendingPathComponent("app.lock").path,O_CREAT|O_RDWR,0o600)
  guard flock(lock,LOCK_EX|LOCK_NB)==0 else {alert("应用已经运行，请使用现有窗口。");NSApp.terminate(nil);return}
  window=NSWindow(contentRect:NSRect(x:0,y:0,width:560,height:350),styleMask:[.titled,.closable,.miniaturizable],backing:.buffered,defer:false);window.title="桶与酒头 · HTTPS 局域网内测";window.center()
  let title=NSTextField(labelWithString:"此 Mac 是团队共享主机，请保持开机并连接门店网络。");title.frame=NSRect(x:24,y:240,width:520,height:24);window.contentView?.addSubview(title)
  address.frame=NSRect(x:24,y:195,width:340,height:30)
  var ptr:UnsafeMutablePointer<ifaddrs>?;if getifaddrs(&ptr)==0 {var p=ptr;while let row=p {defer{p=row.pointee.ifa_next};guard let a=row.pointee.ifa_addr,a.pointee.sa_family==UInt8(AF_INET) else{continue};var host=[CChar](repeating:0,count:Int(NI_MAXHOST));if getnameinfo(a,socklen_t(a.pointee.sa_len),&host,socklen_t(host.count),nil,0,NI_NUMERICHOST)==0 {let ip=String(cString:host);let oct=ip.split(separator:".");let second = oct.count == 4 ? Int(oct[1]) ?? 0 : 0;let private172 = ip.hasPrefix("172.") && second >= 16 && second <= 31;let privateIP = ip.hasPrefix("10.") || ip.hasPrefix("192.168.") || private172;if privateIP && String(cString:row.pointee.ifa_name).hasPrefix("en") {address.addItem(withTitle:ip)}}};freeifaddrs(ptr)}
  window.contentView?.addSubview(address)
  button("启动共享服务",#selector(start),380,195)
  status.frame=NSRect(x:24,y:125,width:515,height:55);status.lineBreakMode = .byWordWrapping;window.contentView?.addSubview(status)
  button("打开管理界面",#selector(browse),24,75);button("复制团队访问地址",#selector(copyURL),200,75);button("查看日志",#selector(logs),390,75)
  button("导出信任证书",#selector(exportCertificate),24,285);button("查看证书指纹",#selector(fingerprint),200,285)
  let note=NSTextField(labelWithString:"先导出并信任门店证书，再登录。成员使用同一子网；退出应用会停止共享。");note.frame=NSRect(x:24,y:25,width:520,height:35);note.lineBreakMode = .byWordWrapping;window.contentView?.addSubview(note)
  window.makeKeyAndOrderFront(nil);NSApp.activate(ignoringOtherApps:true)
 }
 func button(_ title:String,_ action:Selector,_ x:Int,_ y:Int){let b=NSButton(title:title,target:self,action:action);b.frame=NSRect(x:x,y:y,width:160,height:32);window.contentView?.addSubview(b)}
 func alert(_ text:String){let a=NSAlert();a.messageText=text;a.runModal()}
 var data:URL {FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Application Support/TaproomDesktop")}
 @objc func start(){guard process==nil else{return};guard let ip=address.titleOfSelectedItem else{alert("未找到局域网地址，请连接门店网络并重新打开应用。");return};url="https://\(ip):3100";address.isEnabled=false
  let r=Bundle.main.resourceURL!;let p=Process();p.executableURL=r.appendingPathComponent("node");p.arguments=[r.appendingPathComponent("launcher.mjs").path];p.currentDirectoryURL=r
  var env=ProcessInfo.processInfo.environment;env["TAPROOM_DATA"]=data.path;env["APP_LAN_ORIGIN"]=url;p.environment=env
  let pipe=Pipe();p.standardOutput=pipe;p.standardError=pipe
  let log=data.appendingPathComponent("launcher.log");FileManager.default.createFile(atPath:log.path,contents:nil);let file=try? FileHandle(forWritingTo:log)
  pipe.fileHandleForReading.readabilityHandler={h in let bytes=h.availableData;if bytes.isEmpty{return};try? file?.write(contentsOf:bytes);let text=String(data:bytes,encoding:.utf8) ?? "";DispatchQueue.main.async {if text.contains("TAPROOM_READY"){self.status.stringValue="团队访问地址：\(self.url)\n服务已启动；先导出并信任证书，再在主机创建管理员。";self.browse()}}}
  p.terminationHandler={_ in DispatchQueue.main.async {self.process=nil;self.address.isEnabled=true;self.status.stringValue="服务已停止。启动失败时请查看日志。"}}
  do{try p.run();process=p;status.stringValue="正在启动数据库和共享服务，请稍候……"}catch{address.isEnabled=true;alert(error.localizedDescription)}
 }
 @objc func browse(){if !url.isEmpty,let u=URL(string:"https://localhost:3100"){NSWorkspace.shared.open(u)}}
 @objc func copyURL(){NSPasteboard.general.clearContents();NSPasteboard.general.setString(url,forType:.string)}
 @objc func exportCertificate(){let cert=data.appendingPathComponent("门店信任证书.cer");guard FileManager.default.fileExists(atPath:cert.path) else{alert("请先启动共享服务，生成本机证书。");return};let panel=NSSavePanel();panel.nameFieldStringValue="门店信任证书.cer";panel.message="只导出公开证书。请按随包说明在主机和成员设备上信任它。";if panel.runModal() == .OK,let target=panel.url{do{try Data(contentsOf:cert).write(to:target,options:.atomic)}catch{alert(error.localizedDescription)}}}
 @objc func fingerprint(){NSWorkspace.shared.open(data.appendingPathComponent("证书指纹.txt"))}
 @objc func logs(){NSWorkspace.shared.open(data.appendingPathComponent("launcher.log"))}
 func applicationShouldTerminateAfterLastWindowClosed(_ sender:NSApplication)->Bool{return true}
 func applicationShouldTerminate(_ sender:NSApplication)->NSApplication.TerminateReply {guard let p=process,p.isRunning else{return .terminateNow};p.terminate();DispatchQueue.global().async{p.waitUntilExit();DispatchQueue.main.async{sender.reply(toApplicationShouldTerminate:true)}};return .terminateLater}
}
let app=NSApplication.shared;let delegate=App();app.delegate=delegate;app.setActivationPolicy(.regular);app.run()
