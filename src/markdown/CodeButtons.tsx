// The buttons over a rendered code block: Copy and Wrap lines. They show while
// the pointer is over the block or the keyboard is in it, and Tab reaches them
// at any time. The block is the `group` they follow.

import { Clipboard, cleanup, signal, View, type JSX } from "nsh";
import { IconButton } from "../app/IconButton";
import { writeClipboard } from "../app/clipboard";

/** Whether code blocks wrap long lines instead of scrolling: one choice for all of them, kept until the app quits. */
export const wrapLines = signal(false);

/** How long the check and "Copied" stay after a copy (ms). */
const COPIED_MS = 1500;

/** The corner of a code block that holds its buttons. */
export function CodeButtons(props: { children: JSX.Element }) {
  return (
    <View class="absolute right-1.5 top-1.5 flex-row items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100">
      {props.children}
    </View>
  );
}

/** Copies `text()`, exactly as it is, and says so for a moment. */
export function CopyButton(props: { text: () => string; testID: string }) {
  const result = signal<"Copied" | "Cannot copy" | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  cleanup(() => clearTimeout(timer));
  const copy = async () => {
    let done: "Copied" | "Cannot copy";
    try {
      done = (await writeClipboard(props.text())) === "failed" ? "Cannot copy" : "Copied";
    } catch {
      done = "Cannot copy";
    }
    result.set(done);
    clearTimeout(timer);
    timer = setTimeout(() => result.set(null), COPIED_MS);
  };
  return (
    <IconButton
      testID={props.testID}
      name={result() === "Copied" ? "check" : "copy"}
      label={result() ?? "Copy"}
      showLabel={result() !== null}
      class="border border-border bg-background"
      onPress={() => void copy()}
    />
  );
}

export function WrapButton(props: { testID: string }) {
  return (
    <IconButton
      testID={props.testID}
      name="wrap-text"
      label="Wrap lines"
      pressed={wrapLines()}
      class={wrapLines() ? "border border-border" : "border border-border bg-background"}
      onPress={() => wrapLines.update((on) => !on)}
    />
  );
}
