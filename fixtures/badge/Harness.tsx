// Icon buttons carrying count badges, for `IconButtonBadge.test.tsx`: no
// button in the app passes a count today, so the test renders its own.

import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { IconButton } from "../../src/app/IconButton";

const COUNTS = [5, 42, 500, 12_000];

mount(() => (
  <Window id="main" title="Badges">
    <View class="flex-1 flex-row gap-8 bg-chrome p-4">
      {COUNTS.map((count) => (
        <IconButton testID={`button-${count}`} name="diff" label="Changes" badge={count} onPress={() => {}} />
      ))}
    </View>
  </Window>
));
