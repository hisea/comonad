// An image file, shown by nsh's image element: it reads, decodes and
// downsamples the file off the UI thread. nsh 0.9.0 names PNG, JPEG, GIF
// (animated), WebP and SVG as formats it draws (SVG through resvg on native
// platforms). BMP and ICO are shown from a local file too; if a platform's
// decoder cannot read one, the Rust module turns it into a PNG data URI.
//
// The checkerboard is drawn by the app because the image may have transparent
// pixels. Zoom is the app's: the content's layout size follows the scale, and
// the scroll view pans it. 100% is one image pixel per screen pixel.

import { Canvas, cleanup, colorScheme, computed, effect, Image, keymap, pixelRatio, Scroll, type ScrollRef, signal, Text, View, type ViewRef, type WheelEvent, linkedSignal } from "nsh";
import { themedScrollbar } from "../app/scrollbars";
import { activeThemeId } from "../app/settings";
import { themeById } from "../app/theme";
import { IconButton } from "../app/IconButton";
import path from "path";
import type { ImageZoom } from "../files/session";
import {
  FORMAT_LABEL,
  formatBytes,
  imageFallback,
  imageInfo,
  imageNeedsConfirm,
  imageSource,
  type ImageFormat,
  type ImageInfo,
} from "./image";

/** The scales cmd+= and cmd+- step through (1 is actual pixels). */
export const IMAGE_ZOOM_STEPS = [0.05, 0.1, 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4, 6, 8, 12, 16] as const;

/** The next scale above (`1`) or below (`-1`) `scale`; `scale` at a limit. */
export function stepImageZoom(scale: number, direction: 1 | -1): number {
  if (direction === 1) return IMAGE_ZOOM_STEPS.find((s) => s > scale + 0.0001) ?? IMAGE_ZOOM_STEPS[IMAGE_ZOOM_STEPS.length - 1];
  const below = IMAGE_ZOOM_STEPS.filter((s) => s < scale - 0.0001);
  return below.length > 0 ? below[below.length - 1] : IMAGE_ZOOM_STEPS[0];
}

/** The scale a window `width` × `height` points gives an image `w` × `h` points, fitted and never enlarged. */
export function fitScale(width: number, height: number, w: number, h: number): number {
  if (width <= 0 || height <= 0 || w <= 0 || h <= 0) return 1;
  return Math.min(1, width / w, height / h);
}

/** The image's natural size in points: pixels at one image pixel per screen pixel. */
function naturalPoints(info: ImageInfo, format: ImageFormat): { width: number; height: number } {
  const ratio = format === "svg" ? 1 : pixelRatio();
  return {
    width: Math.max(1, info.width / ratio),
    height: Math.max(1, info.height / ratio),
  };
}

/** What the checkerboard is drawn in: two of the theme's surfaces, the editor's and its muted one. */
function checkerColors(dark: boolean): [string, string] {
  const theme = themeById(activeThemeId());
  const colors = dark ? theme.dark : theme.light;
  return [colors.background, colors.muted];
}

/** The square's size in points. */
const CHECKER_SQUARE = 10;

/** What the image's content has to be when it is first known. */
interface Loaded {
  info: ImageInfo;
  format: ImageFormat;
}

/** An image file: fitted by default, zoomed and panned; large ones ask first. */
export function ImageView(props: {
  file: string;
  content: { size: number; mtimeMs: number; format: string; data?: string; width?: number; height?: number };
  /** The file was deleted or renamed on disk. */
  gone: boolean;
  zoom: ImageZoom;
  onZoom: (zoom: ImageZoom) => void;
}) {
  let view: ViewRef | undefined;
  let scrollerX: ScrollRef | undefined;
  let scrollerY: ScrollRef | undefined;
  const format = () => (props.content.format as ImageFormat) ?? "png";
  const focused = signal(false);
  const viewport = signal({ width: 0, height: 0 });
  const offset = signal({ x: 0, y: 0 });
  const zoom = signal<ImageZoom>(props.zoom);
  // What was measured, and what was answered about it, is of one version of the file.
  const version = computed(() => props.content.mtimeMs);
  const loaded = linkedSignal((): Loaded | null => {
    version();
    // A file read from git objects comes with its bytes and size: the disk is not read for it.
    const c = props.content;
    if (!c.data) return null;
    return {
      info: { format: c.format, width: c.width ?? 0, height: c.height ?? 0, size: c.size, mtimeMs: c.mtimeMs },
      format: format(),
    };
  });
  const failure = linkedSignal((): string | null => {
    version();
    return null;
  });
  const fallback = linkedSignal((): string | null => {
    version();
    return null;
  });
  const confirmed = linkedSignal(() => {
    version();
    return false;
  });

  const fit = computed(() => {
    const l = loaded();
    if (!l) return 1;
    const size = naturalPoints(l.info, l.format);
    const v = viewport();
    return fitScale(v.width, v.height, size.width, size.height);
  });
  /** The scale in use, "fit" resolved against the window. */
  const scale = computed(() => {
    const z = zoom();
    return z === "fit" ? fit() : z;
  });
  const zoomText = computed(() => {
    const percent = `${Math.round(scale() * 100)}%`;
    return zoom() === "fit" ? `Fit (${percent})` : percent;
  });
  const natural = computed(() => {
    const l = loaded();
    return l ? naturalPoints(l.info, l.format) : { width: 1, height: 1 };
  });
  const big = computed(() => {
    const l = loaded();
    return l ? imageNeedsConfirm(l.info.width, l.info.height, l.info.size) : false;
  });
  const shows = computed(() => loaded() !== null && (!big() || confirmed()) && !props.gone);

  const setZoom = (next: ImageZoom) => {
    zoom.set(next);
    props.onZoom(next);
  };
  const step = (direction: 1 | -1) => setZoom(stepImageZoom(scale(), direction));

  // The header's details follow the file, so a replacement is measured again.
  let generation = 0;
  effect(() => {
    const mtime = version();
    const mine = ++generation;
    if (props.content.data) return;
    void imageInfo(props.file)
      .then((info) => {
        if (mine !== generation) return;
        loaded.set({ info, format: format() });
        // A file recreated with the same mtime is still the same picture; a
        // different one resets the zoom to fit.
        if (mtime !== props.content.mtimeMs) setZoom("fit");
      })
      .catch((e) => {
        if (mine === generation) failure.set(String((e as { message?: string })?.message ?? e));
      });
  });

  // The commands belong to the image while it has the focus; the app's text
  // zoom is bound later and newer, so these take the keys first.
  effect(() => {
    if (!focused()) return;
    return keymap.bind(
      {
        "mod+plus": () => step(1),
        "mod+shift+plus": () => step(1),
        "mod+minus": () => step(-1),
        "mod+0": () => setZoom("fit"),
      },
      { when: "always", overFocused: true },
    );
  });
  effect(() => {
    const timer = setTimeout(() => view?.focus(), 0);
    cleanup(() => clearTimeout(timer));
  });

  const zoomAt = (factor: number) => {
    const next = Math.max(0.02, Math.min(16, scale() * factor));
    setZoom(next);
  };
  const wheelZoom = (e: WheelEvent) => {
    if (!e.modifiers.control) return;
    const change = e.deltaMode === "lines" ? e.delta.y * 0.12 : e.delta.y * 0.004;
    zoomAt(Math.exp(-change));
  };

  // Dragging pans the picture when it is larger than the window.
  let dragging = false;
  let last = { x: 0, y: 0 };
  const content = computed(() => {
    const size = natural();
    const s = scale();
    return { width: Math.max(1, size.width * s), height: Math.max(1, size.height * s) };
  });

  return (
    <View
      testID="image-view"
      ref={(r) => (view = r)}
      focusable
      class="flex-1 bg-background"
      onFocus={() => focused.set(true)}
      onBlur={() => focused.set(false)}
      onLayout={(e) => viewport.set({ width: e.bounds.size.width, height: e.bounds.size.height })}
      onWheel={wheelZoom}
      onPinch={(e) => zoomAt(1 + e.delta)}
      onPressDown={(e) => {
        dragging = true;
        last = e.pagePosition;
      }}
      onPressUp={() => (dragging = false)}
      onMouseMove={(e) => {
        if (!dragging || e.pressedButton !== "left") return;
        const dx = e.pagePosition.x - last.x;
        const dy = e.pagePosition.y - last.y;
        last = e.pagePosition;
        const next = { x: Math.max(0, offset().x - dx), y: Math.max(0, offset().y - dy) };
        offset.set(next);
        scrollerX?.scrollTo({ x: next.x });
        scrollerY?.scrollTo({ y: next.y });
      }}
    >
      <View class="flex-row items-center gap-3 border-b border-border px-3 py-1.5">
        <Text testID="image-name" class="line-clamp-1 text-(length:--text-sm) leading-[1.4286] text-foreground">
          {path.basename(props.file)}
        </Text>
        <If when={loaded()}>
          {(l) => (
            <Text testID="image-pixels" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
              {`${l().info.width} × ${l().info.height}`}
            </Text>
          )}
        </If>
        <Text testID="image-file-size" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {formatBytes(props.content.size)}
        </Text>
        <Text testID="image-format" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {FORMAT_LABEL[format()] ?? format().toUpperCase()}
        </Text>
        <View class="flex-1" />
        <Text testID="image-zoom" class="text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
          {zoomText()}
        </Text>
      </View>

      <View class="flex-1">
        <Canvas
          class="absolute inset-0"
          style={{ pointerEvents: "none" }}
          draw={(cx, size) => {
            const [a, b] = checkerColors(colorScheme() === "dark");
            cx.fillStyle = a;
            cx.fillRect(0, 0, size.width, size.height);
            cx.fillStyle = b;
            for (let y = 0, row = 0; y < size.height; y += CHECKER_SQUARE, row++) {
              for (let x = row % 2 === 0 ? 0 : CHECKER_SQUARE; x < size.width; x += CHECKER_SQUARE * 2) {
                cx.fillRect(x, y, CHECKER_SQUARE, CHECKER_SQUARE);
              }
            }
          }}
        />
        <If when={props.gone}>
          <View class="absolute inset-0 z-10 items-center justify-center p-6">
            <Text testID="image-gone" class="rounded-md bg-background/90 px-3 py-2 text-(length:--text-sm) leading-[1.4286] text-muted-foreground shadow-sm">
              Deleted or renamed on disk: this image is gone.
            </Text>
          </View>
        </If>
        <If when={failure()}>
          {(text) => (
            <View class="absolute inset-0 z-10 items-center justify-center p-6">
              <Text testID="image-error" class="max-w-96 rounded-md bg-background/90 px-3 py-2 text-center text-(length:--text-sm) leading-[1.4286] text-red-700 shadow-sm dark:text-red-300">
                {`Cannot read this image: ${text()}`}
              </Text>
            </View>
          )}
        </If>
        <If when={big() && !confirmed()}>
          <View class="absolute inset-0 z-10 items-center justify-center p-6">
            <View class="max-w-96 items-center gap-2 rounded-md border border-border bg-background px-4 py-3 shadow-md">
              <Text testID="image-large" class="text-center text-(length:--text-sm) leading-[1.4286] text-foreground">
                {`This image is large: ${formatBytes(loaded()!.info.size)}${`${loaded()!.info.width} × ${loaded()!.info.height}` === "0 × 0" ? "" : `, ${loaded()!.info.width} × ${loaded()!.info.height}`}.`}
              </Text>
              <Text class="text-center text-(length:--text-xs) leading-[1.3333] text-muted-foreground">
                Opening it may take memory and a moment.
              </Text>
              <IconButton testID="image-open-anyway" name="eye" label="Open anyway" onPress={() => confirmed.set(true)} />
            </View>
          </View>
        </If>
        {/* Two scroll views, one per axis: the image is laid out at its scaled
            size, so a wide picture can be panned sideways and a tall one up and
            down. */}
        <Scroll
          testID="image-scroll-x"
          ref={(r) => (scrollerX = r)}
          scrollbar={themedScrollbar()}
          horizontal
          class="flex-1"
          centerContent
          onWheel={wheelZoom}
          onScroll={(e) => offset.update((o) => ({ ...o, x: e.offset.x }))}
        >
          <View style={{ width: content().width, height: "100%" }}>
            <Scroll
              testID="image-scroll"
              ref={(r) => (scrollerY = r)}
              scrollbar={themedScrollbar()}
              class="flex-1"
              centerContent
              onWheel={wheelZoom}
              onScroll={(e) => offset.update((o) => ({ ...o, y: e.offset.y }))}
            >
              <View testID="image-box" style={{ width: content().width, height: content().height }}>
                <If when={shows()}>
                  <Image
                    testID="image"
                    src={fallback() ?? props.content.data ?? imageSource(props.file, props.content.mtimeMs)}
                    accessibilityLabel={path.basename(props.file)}
                    style={{ width: content().width, height: content().height, objectFit: "contain" }}
                    onLoad={(e) => {
                      const l = loaded();
                      if (l && (l.info.width <= 0 || l.info.height <= 0)) {
                        loaded.set({
                          info: { ...l.info, width: e.size.width, height: e.size.height },
                          format: l.format,
                        });
                      }
                    }}
                    onError={(e) => {
                      if ((format() === "bmp" || format() === "ico") && fallback() === null && !props.content.data) {
                        void imageFallback(props.file)
                          .then((uri) => fallback.set(uri))
                          .catch((error) => failure.set(String((error as { message?: string })?.message ?? error)));
                        return;
                      }
                      failure.set(e.message);
                    }}
                  />
                </If>
              </View>
            </Scroll>
          </View>
        </Scroll>
      </View>
    </View>
  );
}
