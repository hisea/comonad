// For readingFonts.test.ts only: registers the Newsreader files from the built
// app's assets, the way the engine does at start, and shows what each gave.

import { mount, registerFont, signal, Text, View } from "nsh";
import { Window } from "nsh/desktop";
// Importing the files is what puts them among the app's assets.
import "./readingFonts";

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
