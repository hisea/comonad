// Icon buttons carrying count badges, for `IconButtonBadge.test.tsx`: each
// count at once, without a repository that has that many changes.

import { mount, View } from "nsh";
import { Window } from "nsh/desktop";
import { IconButton } from "../../src/app/IconButton";

const COUNTS = [5, 42, 500, 12_000];

mount(() => (
  <Window id="main" title="Badges">
    <View class="flex-1 flex-row gap-8 bg-chrome p-4">
      {COUNTS.map((count) => (
        <IconButton testID={`button-${count}`} name="file-diff" label="Changes" badge={count} onPress={() => {}} />
      ))}
      {/* An icon taller than the button, as at a large interface size and zoom. */}
      <IconButton testID="button-large" name="file-diff" label="Changes" badge={7} size={32} onPress={() => {}} />
    </View>
  </Window>
));
