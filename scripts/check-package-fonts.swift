// Checks that a packaged Comonad.app holds the Newsreader files and that
// CoreText resolves the family "Newsreader" from them:
//
//   swift scripts/check-package-fonts.swift path/to/Comonad.app

import CoreText
import Foundation

func fail(_ message: String) -> Never {
  FileHandle.standardError.write(Data("error: \(message)\n".utf8))
  exit(1)
}

guard CommandLine.arguments.count == 2 else { fail("give the path of one Comonad.app") }
let fonts = URL(fileURLWithPath: CommandLine.arguments[1])
  .appendingPathComponent("Contents/Resources/nsh/assets/src/app/reading-fonts")

// An installed Newsreader would answer for a package that has none.
func resolved(italic: Bool) -> (family: String, url: URL?, isItalic: Bool) {
  let traits: [CFString: Any] = [kCTFontSymbolicTrait: italic ? CTFontSymbolicTraits.traitItalic.rawValue : 0]
  let attributes: [CFString: Any] = [kCTFontFamilyNameAttribute: "Newsreader", kCTFontTraitsAttribute: traits]
  let font = CTFontCreateWithFontDescriptor(CTFontDescriptorCreateWithAttributes(attributes as CFDictionary), 16, nil)
  return (
    CTFontCopyFamilyName(font) as String,
    CTFontCopyAttribute(font, kCTFontURLAttribute) as? URL,
    CTFontGetSymbolicTraits(font).contains(.traitItalic)
  )
}

for name in ["Newsreader-Regular.woff2", "Newsreader-Italic.woff2"] {
  let url = fonts.appendingPathComponent(name)
  guard FileManager.default.fileExists(atPath: url.path) else { fail("the package has no \(name)") }
  var error: Unmanaged<CFError>?
  guard CTFontManagerRegisterFontsForURL(url as CFURL, .process, &error) else {
    fail("CoreText refused \(name): \(String(describing: error?.takeRetainedValue()))")
  }
}

for italic in [false, true] {
  let face = italic ? "italic" : "regular"
  let font = resolved(italic: italic)
  guard font.family == "Newsreader" else { fail("asked for Newsreader \(face), CoreText gave \(font.family)") }
  guard let file = font.url, file.resolvingSymlinksInPath().path.hasPrefix(fonts.resolvingSymlinksInPath().path + "/")
  else { fail("Newsreader \(face) came from \(font.url?.path ?? "nowhere"), not from the package") }
  // A package whose italic file holds the regular face would still resolve
  // inside the package: the face and the file have to be the ones asked for.
  guard font.isItalic == italic else { fail("asked for Newsreader \(face), CoreText gave the other face") }
  let expected = italic ? "Newsreader-Italic.woff2" : "Newsreader-Regular.woff2"
  guard file.lastPathComponent == expected else { fail("Newsreader \(face) came from \(file.lastPathComponent), not \(expected)") }
  print("ok: Newsreader \(face) from \(file.lastPathComponent)")
}
