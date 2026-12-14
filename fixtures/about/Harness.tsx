// The About card on its own, for `TitleBarOverlays.test.tsx`: the app opens it
// from the menu bar only, which a headless run has not.

import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { About } from "../../src/app/AboutView";

mount(() => (
  <Window id="main" title="About">
    <View class="flex-1">
      <About />
    </View>
  </Window>
));
