# mermaid 12.3.0

`mermaid.min.js` is `dist/mermaid.min.js` of the npm package `mermaid@12.3.0`
(https://registry.npmjs.org/mermaid/-/mermaid-12.3.0.tgz, the version
operad-desktop pins), unchanged; `LICENSE` is the package's (MIT).

    sha256  336df803d87a38b70a01e736e666c8f7601d2ce42f5e47c8fafe5d721074b9a3  mermaid.min.js

The app ships it as an asset (`Diagram.tsx` imports it with `?url`) and loads
it into a hidden web view the first time a diagram is shown: no network.

`.gitattributes` marks `vendor/**` as `-diff linguist-vendored`, so diffs show
this bundle as a binary change.

To update:

1. Download the package: `npm pack mermaid@<version>` (or fetch
   `https://registry.npmjs.org/mermaid/-/mermaid-<version>.tgz`) and unpack it.
2. Copy `package/dist/mermaid.min.js` and `package/LICENSE` over the files here.
3. Update the version and the checksum above (`shasum -a 256 mermaid.min.js`).
4. Run `nsh test --target macos Mermaid.test.tsx` and look at the screenshots.
