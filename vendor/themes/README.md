# Highlighting themes

Vendored theme JSON for the highlighter spike, used by `ext/comonad-native`:

- `vscode-dark-plus.json`, `vscode-light-plus.json`: Microsoft's Dark+ and Light+ themes from
  [microsoft/vscode](https://github.com/microsoft/vscode/tree/main/extensions/theme-defaults/themes), with
  `include` resolved against `dark_vs.json` / `light_vs.json`. MIT, see `LICENSE.vscode.txt`.
- `zed-one.json`: Zed's One theme (One Dark and One Light) from
  [zed-industries/zed](https://github.com/zed-industries/zed/tree/main/assets/themes/one). Zed is dual licensed
  Apache-2.0 and GPL-3.0; see `LICENSE.zed-apache.txt` and `LICENSE.zed-gpl.txt`. It is a test fixture for the Zed
  importer; the app does not bundle it.
- `LICENSE.shiki.txt`: the MIT license of `shikijs/textmate-grammars-themes`, whose grammars and themes are the ones
  giallo's built-in registry carries.

The VS Code files are fetched unchanged apart from resolving the VS Code `include` and adding its `type` and name.
