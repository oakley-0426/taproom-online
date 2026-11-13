import Cocoa
let image=NSImage(contentsOfFile:CommandLine.arguments[1])!
let bitmap=NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:1024,pixelsHigh:1024,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
NSGraphicsContext.saveGraphicsState();NSGraphicsContext.current=NSGraphicsContext(bitmapImageRep:bitmap)
NSColor.white.setFill();NSBezierPath(roundedRect:NSRect(x:80,y:80,width:864,height:864),xRadius:180,yRadius:180).fill()
let width:CGFloat=790;let height=width*image.size.height/image.size.width
image.draw(in:NSRect(x:(1024-width)/2,y:(1024-height)/2,width:width,height:height),from:.zero,operation:.sourceOver,fraction:1)
NSGraphicsContext.restoreGraphicsState()
try bitmap.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:CommandLine.arguments[2]))
