import AppKit
import CoreImage
import Vision

guard CommandLine.arguments.count == 3,
      let address = URL(string: CommandLine.arguments[1]),
      ["http", "https"].contains(address.scheme ?? ""),
      address.user == nil, address.password == nil,
      let filter = CIFilter(name: "CIQRCodeGenerator") else {
    fatalError("Usage: iphone-qr.swift PUBLIC_HELP_URL OUTPUT.png")
}
filter.setValue(Data(CommandLine.arguments[1].utf8), forKey: "inputMessage")
filter.setValue("M", forKey: "inputCorrectionLevel")
guard let qr = filter.outputImage else { fatalError("QR generation failed") }
let bounds = qr.extent.insetBy(dx: -4, dy: -4)
let white = CIImage(color: CIColor(red: 1, green: 1, blue: 1)).cropped(to: bounds)
let output = qr.composited(over: white).transformed(by: CGAffineTransform(scaleX: 10, y: 10))
guard let image = CIContext().createCGImage(output, from: output.extent),
      let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:]) else {
    fatalError("QR rendering failed")
}
let validation = VNDetectBarcodesRequest()
try VNImageRequestHandler(cgImage: image).perform([validation])
guard validation.results?.contains(where: { $0.payloadStringValue == CommandLine.arguments[1] }) == true else {
    fatalError("QR decode did not match the address")
}
try png.write(to: URL(fileURLWithPath: CommandLine.arguments[2]), options: .atomic)
print("QR created and decoded successfully.")
