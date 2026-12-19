import AppKit

func png(_ size: Int, _ tray: Bool) -> Data {
    let image = NSImage(size: NSSize(width: size, height: size))
    image.lockFocus()
    let scale = CGFloat(size)/1024
    let transform = NSAffineTransform()
    transform.scale(by: scale)
    transform.concat()
    if !tray {
        let path = NSBezierPath(roundedRect: NSRect(x: 62, y: 62, width: 900, height: 900), xRadius: 202, yRadius: 202)
        NSGradient(starting: NSColor(srgbRed: 0.06, green: 0.27, blue: 0.23, alpha: 1),
                   ending: NSColor(srgbRed: 0.16, green: 0.52, blue: 0.41, alpha: 1))!.draw(in: path, angle: 90)
    }
    let factor: CGFloat = tray ? 1.37 : 1
    for (index, h) in [170, 390, 610, 300, 490, 260, 145].enumerated() {
        let height = CGFloat(h)*factor
        let width: CGFloat = 66*factor
        let x = 512 + CGFloat(index-3)*100*factor - width/2
        let bar = NSBezierPath(roundedRect: NSRect(x:x, y:512-height/2, width:width, height:height), xRadius:width/2, yRadius:width/2)
        (tray || index < 3 ? NSColor.white : NSColor(srgbRed: 0.7, green: 0.96, blue: 0.79, alpha: 1)).setFill()
        bar.fill()
    }
    image.unlockFocus()
    return NSBitmapImageRep(data:image.tiffRepresentation!)!.representation(using: .png, properties: [:])!
}
try png(72,true).write(to: URL(fileURLWithPath:"renderer/tray.png"))
try FileManager.default.createDirectory(atPath: "out/MeetCortex.iconset", withIntermediateDirectories: true)
for size in [16,32,128,256,512] {
    for multiplier in [1,2] {
        let suffix = multiplier == 1 ? "" : "@2x"
        try png(size*multiplier,false).write(to: URL(fileURLWithPath: "out/MeetCortex.iconset/icon_\(size)x\(size)\(suffix).png"))
    }
}
