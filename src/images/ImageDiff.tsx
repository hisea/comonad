// A changed image: the version at the base from git, and the file on disk,
// side by side with their sizes. Git's text output cannot carry image bytes,
// so the runner's `blob` (backed by the Rust module) gives the old image; the
// new one is shown from its file.

import { computed, effect, Image, signal, Text, View } from "nsh";
import path from "path";
import type { Base, Change } from "../diff/changes";
import { baseBlob } from "../diff/fileDiff";
import type { Git, GitBlob } from "../diff/git";
import { FORMAT_LABEL, formatBytes, imageInfo, type ImageFormat, imageSource } from "./image";

/** An image side's details, as the header shows them. */
interface Side {
  data: string;
  format: ImageFormat | string;
  width: number;
  height: number;
  size: number;
}

function labelOf(side: Side | null): string {
  if (!side) return "";
  const format = FORMAT_LABEL[side.format as ImageFormat] ?? String(side.format).toUpperCase();
  return `${side.width} × ${side.height} · ${formatBytes(side.size)} · ${format}`;
}

function Pane(props: { testID: string; title: string; side: Side | null; note: string }) {
  return (
    <View class="flex-1 gap-2">
      <View class="flex-row items-baseline gap-2">
        <Text class="text-(length:--text-xs) leading-[1.3333] font-medium text-foreground">{props.title}</Text>
        <Text testID={`${props.testID}-details`} class="line-clamp-1 text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {props.side ? labelOf(props.side) : props.note}
        </Text>
      </View>
      <View class="flex-1 items-center justify-center overflow-hidden rounded-md border border-border bg-muted/30 p-3">
        <If
          when={props.side && props.side.data ? props.side : null}
          else={<Text class="text-(length:--text-sm) leading-[1.4286] text-muted-foreground">{props.side ? "Too large to show here" : props.note}</Text>}
        >
          {(side) => (
            <Image
              testID={props.testID}
              src={side().data}
              accessibilityLabel={`${props.title} image`}
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
            />
          )}
        </If>
      </View>
    </View>
  );
}

/** The old and new sides of a changed image. */
export function ImageDiff(props: { folder: string; git: Git; change: Change; base: Base }) {
  const old = signal<Side | null>(null);
  const fresh = signal<Side | null>(null);
  const oldMissing = signal(false);
  const problem = signal<string | null>(null);

  let generation = 0;
  effect(() => {
    const change = props.change;
    const base = props.base;
    const mine = ++generation;
    old.set(null);
    fresh.set(null);
    oldMissing.set(false);
    problem.set(null);

    void (async () => {
      if (change.kind !== "added") {
        try {
          const blob = await baseBlob(props.git, base, change);
          if ("message" in blob) {
            if (mine === generation) problem.set(blob.message);
          } else if (blob.id === null) {
            if (mine === generation) oldMissing.set(true);
          } else if (props.git.blob) {
            const got: GitBlob | null = await props.git.blob(blob.id);
            if (mine !== generation) return;
            if (got && got.data) {
              old.set({ data: got.data, format: got.format, width: got.width, height: got.height, size: got.size });
            } else if (got) {
              old.set({ data: "", format: got.format, width: got.width, height: got.height, size: got.size });
            } else {
              if (mine === generation) oldMissing.set(true);
            }
          } else {
            if (mine === generation) oldMissing.set(true);
          }
        } catch (e) {
          if (mine === generation) oldMissing.set(true);
          console.warn("image diff", e);
        }
      }
      if (change.kind === "deleted") return;
      try {
        const info = await imageInfo(path.join(props.folder, ...change.path.split("/")));
        if (mine !== generation) return;
        fresh.set({
          data: imageSource(path.join(props.folder, ...change.path.split("/")), info.mtimeMs),
          format: info.format,
          width: info.width,
          height: info.height,
          size: info.size,
        });
      } catch {
        // The file may have gone since the changes were read.
      }
    })();
  });

  const beforeNote = computed(() => {
    if (props.change.kind === "added") return "New file";
    if (oldMissing()) return "Not in the base";
    return "Reading the base version…";
  });
  const afterNote = computed(() => (props.change.kind === "deleted" ? "Deleted" : problem() ?? "Reading the file…"));

  return (
    <View testID="image-diff" class="flex-1 gap-3 bg-background p-4">
      <Text class="text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{props.change.path}</Text>
      <View class="flex-1 flex-row gap-4">
        <Pane testID="image-diff-old" title="Before" side={old()} note={beforeNote()} />
        <Pane testID="image-diff-new" title="After" side={fresh()} note={afterNote()} />
      </View>
      <Text class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
        {`Measured against ${props.base.kind === "head" ? "HEAD" : props.base.kind === "branch" ? props.base.name : props.base.rev}.`}
      </Text>
    </View>
  );
}
