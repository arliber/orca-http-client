// Renders each SVG given on the command line to a transparent PNG of the given pixel size.
// usage: swift rasterize.swift <size> <in.svg> <out.png> [<in.svg> <out.png> ...]
import AppKit
let args = CommandLine.arguments
let size = Int(args[1])!
var i = 2
while i + 1 < args.count {
  let input = URL(fileURLWithPath: args[i]), output = URL(fileURLWithPath: args[i + 1])
  guard let image = NSImage(contentsOf: input) else { FileHandle.standardError.write("cannot read \(input.path)\n".data(using: .utf8)!); exit(1) }
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
                             hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  rep.size = NSSize(width: size, height: size)
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  NSColor.clear.set()
  NSRect(x: 0, y: 0, width: size, height: size).fill()
  image.draw(in: NSRect(x: 0, y: 0, width: size, height: size), from: .zero, operation: .sourceOver, fraction: 1)
  NSGraphicsContext.restoreGraphicsState()
  try! rep.representation(using: .png, properties: [:])!.write(to: output)
  i += 2
}
