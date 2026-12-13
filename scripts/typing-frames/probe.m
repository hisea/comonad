// Injected into the packaged app by scripts/typing-frames/run.ts
// (DYLD_INSERT_LIBRARIES). It opens the source editor, types ten characters
// through the app's own event queue (no Accessibility permission needed) and
// looks at the window, as the window server composites it, for a row drawn
// without its colors. The app's code is untouched.
//
// Three things take pictures, so that no frame goes unseen:
//  - after every turn of the main run loop that may have committed, with the
//    thread held, so the next commit cannot replace it before it is taken;
//  - every 30 ms on the main thread, for what changes without such a turn;
//  - a thread that takes them back to back, the app running freely.
//
// TF_PLAN: a JSON file {"out": dir, "clicks": [[x, y], ...]}. Coordinates are
// points from the top left of the window's content.
#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#include <dlfcn.h>

enum { WIDTH = 1200, HEIGHT = 800 };
// The editor's rows in that window: where the first starts, their height and
// the columns the text is in, past the gutter.
enum { TOP = 111, PITCH = 22, LEFT = 305, RIGHT = 1190, MAX_ROWS = 64 };
// A row with under this share of the colored pixels it had first has lost color.
static const double KEPT = 0.8;

static NSDictionary *plan;
static NSLock *lock;
static volatile BOOL recording;
static uint32_t lastHash;
static int captures, pictures, saved, keys, rowCount, inFront;
static int baseline[MAX_ROWS], firstExtent[MAX_ROWS], lastExtent[MAX_ROWS];
static NSMutableArray *bad;
static NSData *lastPicture;
static size_t lastWidth, lastHeight;
static double lastSample, longestGap;

static NSWindow *mainWindow(void) {
  for (NSWindow *w in NSApp.windows)
    if (w.isVisible && w.contentView.frame.size.width > 300) return w;
  return nil;
}

static void onMain(void (^block)(void)) { dispatch_sync(dispatch_get_main_queue(), block); }
static void sleepMs(double ms) { [NSThread sleepForTimeInterval:ms / 1000]; }

static void save(const uint8_t *pixels, size_t width, size_t height, NSString *name) {
  CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
  CGContextRef context = CGBitmapContextCreate((void *)pixels, width, height, 8, width * 4, space,
                                               (uint32_t)kCGImageAlphaPremultipliedLast);
  CGImageRef image = CGBitmapContextCreateImage(context);
  NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:image];
  [[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}]
      writeToFile:[plan[@"out"] stringByAppendingPathComponent:name]
       atomically:YES];
  CGImageRelease(image);
  CGContextRelease(context);
  CGColorSpaceRelease(space);
}

// For each row, its colored pixels and how far right anything is drawn in it.
static void measure(const uint8_t *pixels, size_t width, size_t height, int *colored, int *extent) {
  double scale = (double)width / WIDTH;
  for (int row = 0; row < rowCount; row++) {
    colored[row] = extent[row] = 0;
    int top = (int)((TOP + row * PITCH) * scale), bottom = (int)((TOP + (row + 1) * PITCH) * scale);
    for (int y = top; y < bottom && y < (int)height; y++) {
      const uint8_t *line = pixels + y * width * 4;
      const uint8_t *ground = line + (size_t)(RIGHT * scale) * 4;
      for (int x = (int)(LEFT * scale); x < (int)(RIGHT * scale); x++) {
        const uint8_t *p = line + x * 4;
        int high = MAX(p[0], MAX(p[1], p[2])), low = MIN(p[0], MIN(p[1], p[2]));
        if (high - low > 60) colored[row]++;
        if (abs(p[0] - ground[0]) + abs(p[1] - ground[1]) + abs(p[2] - ground[2]) > 90 && x > extent[row]) extent[row] = x;
      }
    }
  }
}

static void capture(BOOL free) {
  static CGImageRef (*create)(CGRect, uint32_t, uint32_t, uint32_t);
  if (!create) create = dlsym(RTLD_DEFAULT, "CGWindowListCreateImage");
  static NSInteger window;
  if (!free) window = mainWindow().windowNumber;
  if (!window) return;
  // This window alone, without its shadow, at the nominal resolution.
  CGImageRef image = create(CGRectNull, 1 << 3, (uint32_t)window, 1 | 16);
  if (!image) return;
  size_t width = CGImageGetWidth(image), height = CGImageGetHeight(image);
  NSMutableData *data = [NSMutableData dataWithLength:width * height * 4];
  CGColorSpaceRef space = CGColorSpaceCreateDeviceRGB();
  CGContextRef context = CGBitmapContextCreate(data.mutableBytes, width, height, 8, width * 4, space,
                                               (uint32_t)kCGImageAlphaPremultipliedLast);
  CGContextDrawImage(context, CGRectMake(0, 0, width, height), image);
  CGContextRelease(context);
  CGColorSpaceRelease(space);
  CGImageRelease(image);

  [lock lock];
  captures++;
  if (free) {
    double at = CACurrentMediaTime();
    if (lastSample > 0) longestGap = MAX(longestGap, at - lastSample);
    lastSample = at;
  }
  const uint8_t *pixels = data.bytes;
  uint32_t hash = 2166136261u;
  for (size_t i = 0; i < data.length; i += 4) hash = (hash ^ *(const uint32_t *)(pixels + i)) * 16777619u;
  if (hash != lastHash) {
    lastHash = hash;
    lastPicture = data;
    lastWidth = width;
    lastHeight = height;
    int colored[MAX_ROWS], extent[MAX_ROWS];
    measure(pixels, width, height, colored, extent);
    memcpy(lastExtent, extent, sizeof extent);
    if (pictures++ == 0) {
      memcpy(baseline, colored, sizeof colored);
      memcpy(firstExtent, extent, sizeof extent);
      save(pixels, width, height, @"first.png");
    } else {
      int lost = 0, first = -1;
      for (int row = 0; row < rowCount; row++)
        if (colored[row] < KEPT * baseline[row]) lost++, first = first < 0 ? row : first;
      if (lost) {
        [bad addObject:@{@"picture" : @(pictures), @"keys" : @(keys), @"rows" : @(lost), @"first" : @(first + 1)}];
        if (saved++ < 12) save(pixels, width, height, [NSString stringWithFormat:@"bad-%03d.png", pictures]);
      }
    }
  }
  [lock unlock];
}

// After Core Animation's own commit, which is an observer of the same turn.
static void observe(CFRunLoopObserverRef o, CFRunLoopActivity activity, void *info) {
  if (!recording) return;
  [CATransaction flush];
  sleepMs(20); // the render server draws it
  capture(NO);
}

static void post(NSEvent *event) { [NSApp postEvent:event atStart:NO]; }

static void key(NSString *chars, unsigned short code) {
  onMain(^{
    keys++;
    for (NSNumber *type in @[ @(NSEventTypeKeyDown), @(NSEventTypeKeyUp) ]) {
      post([NSEvent keyEventWithType:type.unsignedIntegerValue
                            location:NSZeroPoint
                       modifierFlags:0
                           timestamp:NSProcessInfo.processInfo.systemUptime
                        windowNumber:mainWindow().windowNumber
                             context:nil
                          characters:chars
         charactersIgnoringModifiers:chars
                           isARepeat:NO
                             keyCode:code]);
    }
  });
}

static void click(double x, double y) {
  onMain(^{
    NSWindow *w = mainWindow();
    NSPoint at = NSMakePoint(x, w.contentView.frame.size.height - y);
    for (NSNumber *type in @[ @(NSEventTypeLeftMouseDown), @(NSEventTypeLeftMouseUp) ]) {
      post([NSEvent mouseEventWithType:type.unsignedIntegerValue
                              location:at
                         modifierFlags:0
                             timestamp:NSProcessInfo.processInfo.systemUptime
                          windowNumber:w.windowNumber
                               context:nil
                           eventNumber:0
                            clickCount:1
                              pressure:1]);
    }
  });
}

// Counts the keys typed with the window in front: one that is not says nothing.
static void look(void) {
  onMain(^{
    NSWindow *w = mainWindow();
    if (NSApp.isActive && w.isKeyWindow && (w.occlusionState & NSWindowOcclusionStateVisible) != 0) inFront++;
  });
}

static void run(void) {
  __block BOOL found = NO;
  for (int i = 0; i < 1500 && !found; i++) {
    sleepMs(10);
    onMain(^{
      found = mainWindow() != nil;
    });
  }
  onMain(^{
    NSWindow *w = mainWindow();
    [NSApp activateIgnoringOtherApps:YES];
    NSRect f = w.screen.visibleFrame;
    [w setFrame:NSMakeRect(f.origin.x + 40, f.origin.y + 40, WIDTH, HEIGHT) display:YES];
    [w makeKeyAndOrderFront:nil];
  });
  sleepMs(4000); // the first parse
  for (NSArray *at in plan[@"clicks"]) {
    click([at[0] doubleValue], [at[1] doubleValue]);
    sleepMs(2500);
  }
  rowCount = MIN(MAX_ROWS, (HEIGHT - TOP) / PITCH);
  recording = YES;
  onMain(^{
    capture(NO);
  });
  __block BOOL sampling = YES;
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  [NSThread detachNewThreadWithBlock:^{
    while (sampling) {
      @autoreleasepool {
        capture(YES);
      }
      sleepMs(1);
    }
    dispatch_semaphore_signal(done);
  }];
  sleepMs(500);
  // Letters and their virtual key codes on a US keyboard.
  const char *chars = "asdfhgzxcv";
  for (int i = 0; i < 10; i++) {
    look();
    key([NSString stringWithFormat:@"%c", chars[i]], (unsigned short)i);
    // 0.9 s and more: the parse of the text and its colors come well within it.
    for (int t = 0; t < 18; t++) {
      sleepMs(50);
      onMain(^{
        capture(NO);
      });
    }
  }
  sampling = NO;
  dispatch_semaphore_wait(done, DISPATCH_TIME_FOREVER);
  recording = NO;

  int low = INT_MAX, grown = 0;
  for (int row = 0; row < rowCount; row++) {
    low = MIN(low, baseline[row]);
    grown = MAX(grown, lastExtent[row] - firstExtent[row]);
  }
  save(lastPicture.bytes, lastWidth, lastHeight, @"last.png");
  NSDictionary *result = @{
    @"captures" : @(captures),
    @"pictures" : @(pictures),
    @"rows" : @(rowCount),
    @"fewestColored" : @(low),
    // How much further right the typed row is drawn, in points.
    @"typed" : @(grown * WIDTH / (double)lastWidth),
    @"keysInFront" : @(inFront),
    @"longestSampleGapMs" : @(longestGap * 1000),
    @"bad" : bad,
  };
  [[NSJSONSerialization dataWithJSONObject:result options:NSJSONWritingPrettyPrinted error:nil]
      writeToFile:[plan[@"out"] stringByAppendingPathComponent:@"result.json"]
       atomically:YES];
  _exit(0); // nothing is saved: the fixtures stay as they were
}

__attribute__((constructor)) static void start(void) {
  const char *path = getenv("TF_PLAN");
  if (!path) return;
  plan = [NSJSONSerialization JSONObjectWithData:[NSData dataWithContentsOfFile:@(path)] options:0 error:nil];
  lock = [NSLock new];
  bad = [NSMutableArray array];
  // git and other children run without the probe.
  unsetenv("DYLD_INSERT_LIBRARIES");
  unsetenv("TF_PLAN");
  CFRunLoopObserverRef observer =
      CFRunLoopObserverCreate(NULL, kCFRunLoopBeforeWaiting | kCFRunLoopExit, true, LONG_MAX, observe, NULL);
  CFRunLoopAddObserver(CFRunLoopGetMain(), observer, kCFRunLoopCommonModes);
  [NSThread detachNewThreadWithBlock:^{
    run();
  }];
}
