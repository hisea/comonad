// For readingFonts.test.ts only: registers the Newsreader files as assets, the
// way the engine does at start, and shows the family each gave. A headless run
// reads them from the source folder: scripts/check-package-fonts.swift checks
// what a package holds.

import { mount, registerFont, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";

const FILES = ["Regular", "Italic"];

function Probe() {
  const results = FILES.map((file) => {
    const result = signal("waiting");
    registerFont(`asset:/src/app/reading-fonts/Newsreader-${file}.woff2`).then(
      (font) => result.set(font.family),
      (e) => result.set(`refused: ${String(e)}`),
    );
    return { file, result };
  });
  return (
    <View>
      {results.map(({ file, result }) => (
        <Text testID={file}>{`${file}: ${result()}`}</Text>
      ))}
    </View>
  );
}

mount(() => <Window id="main">{Probe}</Window>);
