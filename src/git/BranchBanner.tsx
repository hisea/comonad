// The quiet line under the toolbar while a branch is browsed from git
// objects. It is not a modal: the tree, the code and the annotations stay
// usable, and nothing on disk changes.

import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { Icon } from "../app/Icon";
import { IconButton } from "../app/IconButton";

/** A quiet text action of the banner. */
function BannerLink(props: { testID: string; label: string; shortcutLabel?: string; onPress: () => void }) {
  return (
    <Button
      testID={props.testID}
      accessibilityLabel={props.label}
      tooltip={props.shortcutLabel ? `${props.label} (${props.shortcutLabel})` : props.label}
      onPress={props.onPress}
      class="rounded-sm px-1.5 py-0.5 hover:bg-accent"
    >
      <Text class="text-(length:--text-xs) leading-[1.3333] font-medium text-primary">{props.label}</Text>
    </Button>
  );
}

/** The branch view's banner. */
export function BranchBanner(props: {
  branch: string;
  /** The commit the branch is read from. */
  sha: string;
  /** What the working tree has checked out, to go back to. */
  back: string;
  base: string;
  /** How many commits arrived since the view opened. */
  movedBy: number;
  onBack: () => void;
  onCompare: () => void;
  onCheckout: () => void;
  onRefresh: () => void;
}) {
  return (
    <View testID="branch-banner" class="flex-row flex-wrap items-center gap-2 border-b border-border bg-muted px-3 py-1">
      <Icon name="eye" size={14} class="flex-none" />
      <Text testID="branch-note" class="text-(length:--text-xs) leading-[1.3333] text-foreground">
        {"Browsing "}
        <Text class="text-(length:--text-xs) leading-[1.3333] font-semibold text-foreground">{props.branch}</Text>
        {` from git at ${props.sha.slice(0, 7)}. Nothing on disk changes.`}
      </Text>
      <If when={props.movedBy > 0}>
        <Text testID="branch-moved" class="text-(length:--text-xs) leading-[1.3333] text-amber-700 dark:text-amber-300">
          {`${props.movedBy} new ${props.movedBy === 1 ? "commit" : "commits"} since you opened it.`}
        </Text>
        <IconButton testID="branch-refresh" name="refresh-cw" label="Refresh the branch" onPress={props.onRefresh} small />
      </If>
      <View class="flex-1" />
      <IconButton testID="branch-compare" name="git-compare" label={`Compare with ${props.base}`} onPress={props.onCompare} small />
      <BannerLink testID="branch-checkout" label="Check out…" onPress={props.onCheckout} />
      <BannerLink testID="branch-back" label={`Back to ${props.back}`} shortcutLabel="Esc" onPress={props.onBack} />
    </View>
  );
}
