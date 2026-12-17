// A changed image: the version at the base from git, and the file on disk or
// the branch's object, side by side with their sizes. Git's text output cannot
// carry image bytes, so the runner's `blob` (backed by the Rust module) gives
// both git sides.

import { computed, effect, Image, signal, Text, View, linkedSignal } from "nsh";
import { IconButton } from "../app/IconButton";
import path from "path";
import { type Base, type Change, baseLabel } from "../diff/changes";
import { baseBlob, revBlob } from "../diff/fileDiff";
import type { Git, GitBlob } from "../diff/git";
import {
  FORMAT_LABEL,
  formatBytes,
  imageFallback,
  imageInfo,
  imageNeedsConfirm,
  type ImageFormat,
  imageSource,
} from "./image";

/** An image side's details, as the header shows them. */
interface Side {
  data: string;
  format: ImageFormat | string;
  width: number;
  height: number;
  size: number;
  /** The local file, for a format that needs the Rust PNG fallback. */
  file?: string;
}

function labelOf(side: Side | null): string {
  if (!side) return "";
  const format = FORMAT_LABEL[side.format as ImageFormat] ?? (side.format === "unknown" ? "" : String(side.format).toUpperCase());
  const pixels = side.width > 0 && side.height > 0 ? `${side.width} × ${side.height} · ` : "";
  return `${pixels}${formatBytes(side.size)}${format ? ` · ${format}` : ""}`;
}

function gitSide(got: GitBlob): Side {
  return { data: got.data, format: got.format, width: got.width, height: got.height, size: got.size };
}

function Pane(props: {
  testID: string;
  title: string;
  side: Side | null;
  note: string;
  confirmed: boolean;
  onConfirm: () => void;
}) {
  // Both are about one picture's bytes.
  const data = computed(() => props.side?.data);
  const converted = linkedSignal((): string | null => {
    data();
    return null;
  });
  const problem = linkedSignal((): string | null => {
    data();
    return null;
  });
  const big = computed(() => (props.side ? imageNeedsConfirm(props.side.width, props.side.height, props.side.size) : false));
  const show = computed(() => !!props.side?.data && (!big() || props.confirmed));
  const fallbackNote = computed(() => {
    if (!props.side) return props.note;
    if (big() && !props.confirmed) return `This image is large: ${formatBytes(props.side.size)}.`;
    if (!props.side.data) return "Too large to show here";
    return props.note;
  });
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
          when={show() ? props.side : null}
          else={
            <View class="items-center gap-2">
              <Text testID={`${props.testID}-note`} class="text-center text-(length:--text-sm) leading-[1.4286] text-muted-foreground">
                {problem() ?? fallbackNote()}
              </Text>
              <If when={props.side && big() && !props.confirmed}>
                <IconButton
                  testID={`${props.testID}-open-anyway`}
                  name="eye"
                  label="Open anyway"
                  onPress={props.onConfirm}
                />
              </If>
            </View>
          }
        >
          {(side) => (
            <Image
              testID={props.testID}
              src={converted() ?? side().data}
              accessibilityLabel={`${props.title} image`}
              style={{ width: "100%", height: "100%", objectFit: "contain" }}
              onError={(e) => {
                if ((side().format === "bmp" || side().format === "ico") && side().file && converted() === null) {
                  void imageFallback(side().file!)
                    .then((uri) => converted.set(uri))
                    .catch((error) => problem.set(String((error as { message?: string })?.message ?? error)));
                  return;
                }
                problem.set(e.message);
              }}
            />
          )}
        </If>
      </View>
    </View>
  );
}

/** The old and new sides of a changed image. */
export function ImageDiff(props: {
  folder: string;
  git: Git;
  change: Change;
  base: Base;
  /** Read the new side from this revision (a branch view), not the disk. */
  newRev?: string;
  /** The branch's name, for the heading. */
  newLabel?: string;
}) {
  // The two versions asked for: everything read of them goes with them.
  const compared = computed(() => ({ change: props.change, base: props.base }));
  const old = linkedSignal((): Side | null => {
    compared();
    return null;
  });
  const fresh = linkedSignal((): Side | null => {
    compared();
    return null;
  });
  const oldMissing = linkedSignal(() => {
    compared();
    return false;
  });
  const newMissing = linkedSignal(() => {
    compared();
    return false;
  });
  const oldId = linkedSignal((): string | null => {
    compared();
    return null;
  });
  const newId = linkedSignal((): string | null => {
    compared();
    return null;
  });
  const problem = linkedSignal((): string | null => {
    compared();
    return null;
  });
  const oldConfirmed = linkedSignal(() => {
    compared();
    return false;
  });
  const freshConfirmed = linkedSignal(() => {
    compared();
    return false;
  });

  let generation = 0;
  effect(() => {
    const { change, base } = compared();
    const mine = ++generation;

    void (async () => {
      if (change.kind !== "added" && change.kind !== "untracked") {
        try {
          const blob = await baseBlob(props.git, base, change);
          if ("message" in blob) {
            if (mine === generation) problem.set(blob.message);
          } else if (blob.id === null) {
            if (mine === generation) oldMissing.set(true);
          } else if (props.git.blob) {
            oldId.set(blob.id);
            const got: GitBlob | null = await props.git.blob(blob.id, false);
            if (mine !== generation) return;
            if (got) old.set(gitSide(got));
            else oldMissing.set(true);
          } else {
            if (mine === generation) oldMissing.set(true);
          }
        } catch (e) {
          if (mine === generation) oldMissing.set(true);
          console.warn("image diff", e);
        }
      }
      if (change.kind === "deleted") return;
      if (props.newRev) {
        // The branch's own bytes, never the worktree's file.
        try {
          const blob = await revBlob(props.git, props.newRev, change.path);
          if (mine !== generation) return;
          if ("message" in blob) {
            problem.set(blob.message);
          } else if (blob.id === null) {
            newMissing.set(true);
          } else if (props.git.blob) {
            newId.set(blob.id);
            const got: GitBlob | null = await props.git.blob(blob.id, false);
            if (mine !== generation) return;
            if (got) fresh.set(gitSide(got));
            else newMissing.set(true);
          } else {
            newMissing.set(true);
          }
        } catch (e) {
          if (mine === generation) newMissing.set(true);
          console.warn("image diff", e);
        }
        return;
      }
      try {
        const info = await imageInfo(path.join(props.folder, ...change.path.split("/")));
        if (mine !== generation) return;
        fresh.set({
          data: imageSource(path.join(props.folder, ...change.path.split("/")), info.mtimeMs),
          format: info.format,
          width: info.width,
          height: info.height,
          size: info.size,
          file: path.join(props.folder, ...change.path.split("/")),
        });
      } catch {
        // The file may have gone since the changes were read.
      }
    })();
  });

  const beforeNote = computed(() => {
    if (props.change.kind === "added" || props.change.kind === "untracked") return "New file";
    if (oldMissing()) return "Not in the base";
    return "Reading the base version…";
  });
  const afterNote = computed(() => {
    if (props.change.kind === "deleted") return "Deleted";
    if (props.newRev && newMissing()) return "Not in this branch";
    if (props.newRev) return problem() ?? (fresh() ? "" : "Reading the branch version…");
    return problem() ?? "Reading the file…";
  });
  const beforeTitle = computed(() => `Before · ${baseLabel(props.base)}`);
  const afterTitle = computed(() => `After · ${props.newLabel ?? props.newRev ?? "the branch"}`);

  /** Open anyway on the base side: a large blob was sent only as its header. */
  const openOld = async () => {
    oldConfirmed.set(true);
    const id = oldId();
    if (!id || !props.git.blob || old()?.data) return;
    const got = await props.git.blob(id, true);
    if (got) old.set(gitSide(got));
  };
  /** Open anyway on the branch side: a large blob was sent only as its header. */
  const openNew = async () => {
    freshConfirmed.set(true);
    const id = newId();
    if (!props.newRev || !id || !props.git.blob || fresh()?.data) return;
    const got = await props.git.blob(id, true);
    if (got) fresh.set(gitSide(got));
  };

  return (
    <View testID="image-diff" class="flex-1 gap-3 bg-background p-4">
      <Text class="text-(length:--text-sm) leading-[1.4286] font-medium text-foreground">{props.change.path}</Text>
      <View class="flex-1 flex-row gap-4">
        <Pane
          testID="image-diff-old"
          title={beforeTitle()}
          side={old()}
          note={beforeNote()}
          confirmed={oldConfirmed()}
          onConfirm={() => void openOld()}
        />
        <Pane
          testID="image-diff-new"
          title={afterTitle()}
          side={fresh()}
          note={afterNote()}
          confirmed={freshConfirmed()}
          onConfirm={() => void openNew()}
        />
      </View>
      <Text testID="image-diff-heading" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
        {`${beforeTitle()} → ${afterTitle()}`}
      </Text>
    </View>
  );
}
