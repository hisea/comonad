// The quiet slate line under the toolbar while a branch is browsed from git
// objects. It is not a modal: the tree, the code and the annotations stay
// usable, and nothing on disk changes.

import { Text, View } from "nsh";
import { Button } from "nsh/base";

/** The branch view's banner. */
export function BranchBanner(props: {
  branch: string;
  /** How many commits the branch is ahead of the base it is compared with. */
  ahead: number | null;
  base: string;
  /** How many commits arrived since the view opened. */
  movedBy: number;
  onBack: () => void;
  onCompare: () => void;
  onCheckout: () => void;
  onRefresh: () => void;
}) {
  return (
    <View testID="branch-banner" class="flex-row flex-wrap items-center gap-2 border-b border-slate-300/70 bg-slate-100/70 px-3 py-1.5 dark:border-slate-600/70 dark:bg-slate-800/60">
      <Text class="text-(length:--text-xs) leading-[1.3333] text-slate-700 dark:text-slate-200">
        {"Browsing a branch from git: nothing on disk changes."}
      </Text>
      <If when={props.ahead !== null}>
        <Text testID="branch-ahead" class="text-(length:--text-xs) leading-[1.3333] text-slate-600 dark:text-slate-300">
          {`${props.ahead} ${props.ahead === 1 ? "commit" : "commits"} ahead of ${props.base}.`}
        </Text>
      </If>
      <If when={props.movedBy > 0}>
        <Text testID="branch-moved" class="text-(length:--text-xs) leading-[1.3333] text-amber-700 dark:text-amber-300">
          {`${props.movedBy} new ${props.movedBy === 1 ? "commit" : "commits"} since you opened it.`}
        </Text>
        <Button
          testID="branch-refresh"
          accessibilityLabel="Refresh the branch"
          onPress={props.onRefresh}
          class="rounded-sm border border-slate-400/60 px-2 py-0.5 hover:bg-accent"
        >
          <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Refresh</Text>
        </Button>
      </If>
      <View class="flex-1" />
      <Button
        testID="branch-compare"
        accessibilityLabel={`Compare with ${props.base}`}
        onPress={props.onCompare}
        class="rounded-sm px-2 py-0.5 hover:bg-accent"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">{`Compare with ${props.base}`}</Text>
      </Button>
      <Button
        testID="branch-checkout"
        accessibilityLabel="Checkout"
        onPress={props.onCheckout}
        class="rounded-sm px-2 py-0.5 hover:bg-accent"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-foreground">Checkout…</Text>
      </Button>
      <Button
        testID="branch-back"
        accessibilityLabel="Back to working tree"
        onPress={props.onBack}
        class="rounded-sm bg-slate-600 px-2 py-0.5 active:bg-slate-700 dark:bg-slate-500"
      >
        <Text class="text-(length:--text-xs) leading-[1.3333] text-white">Back to working tree{"  "}Esc</Text>
      </Button>
    </View>
  );
}
