// Injected into the packaged app by scripts/scroll-bench/run.ts
// (DYLD_INSERT_LIBRARIES). It drives the app with events posted to its own
// event queue (no Accessibility permission needed), scrolls with
// trackpad-shaped CGEvents (gesture phases and momentum) and records every
// frame of the scroll. The app's code is untouched.
//
// SB_PLAN: a JSON file {"out": path, "width": n, "height": n, "steps": [...]}.
// Coordinates are points from the top left of the window's content.
#import <Cocoa/Cocoa.h>
#import <QuartzCore/QuartzCore.h>
#include <dlfcn.h>
#include <objc/runtime.h>
#include <time.h>

static NSDictionary *plan;
static NSMutableDictionary *result;

static double now(void) { return CACurrentMediaTime(); }

#pragma mark - Recording

#define MAX_SAMPLES 100000
static double ticks[MAX_SAMPLES];    // display link timestamps, one per refresh served
static double turnLength[MAX_SAMPLES]; // main run loop turns
static int tickCount, turnCount, displayCount;
static BOOL recording;
static double woke;
// The main thread's own CPU time, which a busy machine does not stretch the
// way it stretches the wall clock.
static double cpuAtWake, cpuTotal;
static double threadCpu(void) { return clock_gettime_nsec_np(CLOCK_THREAD_CPUTIME_ID) / 1e9; }

// The scroll view under the pointer, when the view there is one: its offset is
// read at every frame, to show the content really moved and by how much.
static NSClipView *watched;
static double lastOffset, moved;
static int movedFrames;

@interface SBTicker : NSObject
- (void)tick:(CADisplayLink *)link;
@end
@implementation SBTicker
- (void)tick:(CADisplayLink *)link {
  if (!recording || tickCount >= MAX_SAMPLES) return;
  ticks[tickCount++] = link.timestamp;
  double offset = watched.bounds.origin.y;
  if (watched && offset != lastOffset) movedFrames++, moved += fabs(offset - lastOffset);
  lastOffset = offset;
}
@end

static void endTurn(void) {
  if (woke <= 0) return;
  if (recording && turnCount < MAX_SAMPLES) {
    turnLength[turnCount++] = now() - woke;
    cpuTotal += threadCpu() - cpuAtWake;
  }
  woke = 0;
}

static void observe(CFRunLoopObserverRef o, CFRunLoopActivity activity, void *info) {
  if (activity == kCFRunLoopAfterWaiting) woke = now(), cpuAtWake = threadCpu();
  else if (activity == kCFRunLoopBeforeWaiting) endTurn();
}

// The scroll events the app actually dispatched: a harness whose events are
// dropped on the way would measure an idle window.
static int gestureEvents, momentumEvents;
static double travelled;
static void countScroll(NSEvent *event) {
  if (!recording) return;
  if (event.momentumPhase != NSEventPhaseNone) momentumEvents++;
  else gestureEvents++;
  travelled += fabs(event.scrollingDeltaY);
}

// Counts layer redraws, to show that drawing really happened during a scroll
// (a window nobody can see may skip it).
static void (*layerDisplay)(id, SEL);
static void countedDisplay(id self, SEL cmd) {
  if (recording) displayCount++;
  layerDisplay(self, cmd);
}

static int compare(const void *a, const void *b) {
  double x = *(const double *)a, y = *(const double *)b;
  return x < y ? -1 : x > y;
}

// Percentiles in milliseconds; sorts `values`.
static NSDictionary *summary(double *values, int n) {
  if (n == 0) return @{@"n" : @0, @"p50" : @0, @"p95" : @0, @"p99" : @0, @"max" : @0};
  qsort(values, n, sizeof(double), compare);
  double p50 = values[n / 2], p95 = values[MIN(n - 1, n * 95 / 100)], p99 = values[MIN(n - 1, n * 99 / 100)];
  return @{@"n" : @(n), @"p50" : @(p50 * 1000), @"p95" : @(p95 * 1000), @"p99" : @(p99 * 1000),
           @"max" : @(values[n - 1] * 1000)};
}

#pragma mark - Running on the main thread from the driver thread

static void onMain(void (^block)(void)) {
  dispatch_semaphore_t done = dispatch_semaphore_create(0);
  CFRunLoopPerformBlock(CFRunLoopGetMain(), kCFRunLoopCommonModes, ^{
    block();
    dispatch_semaphore_signal(done);
  });
  CFRunLoopWakeUp(CFRunLoopGetMain());
  dispatch_semaphore_wait(done, DISPATCH_TIME_FOREVER);
}

static NSWindow *mainWindow(void) {
  NSWindow *best = nil;
  for (NSWindow *w in NSApp.windows)
    if (w.isVisible && (!best || w.frame.size.width * w.frame.size.height > best.frame.size.width * best.frame.size.height))
      best = w;
  return best;
}

static void sleepMs(double ms) { [NSThread sleepForTimeInterval:ms / 1000]; }

// Waits until the main thread has answered at once for `quiet` ms in a row.
static void waitIdle(double quiet, double limit) {
  double started = now(), busy = now();
  while (now() - busy < quiet / 1000 && now() - started < limit / 1000) {
    double asked = now();
    onMain(^{
    });
    if (now() - asked > 0.004) busy = now();
    sleepMs(10);
  }
}

#pragma mark - Events

typedef void (*SetWindowLocation)(CGEventRef, CGPoint);

// The point as CGEvents carry it: from the top left of the window's frame.
static CGPoint framePoint(NSWindow *w, double x, double y) {
  return CGPointMake(x, y + w.frame.size.height - w.contentView.frame.size.height);
}

// Posts one scroll event without a round trip through the main thread: a
// trackpad does not wait for the app, so neither may the stream.
static void streamScroll(NSInteger windowNumber, CGPoint at, int dy, int phase, int momentum) {
  static SetWindowLocation setLocation;
  if (!setLocation) setLocation = (SetWindowLocation)dlsym(RTLD_DEFAULT, "CGEventSetWindowLocation");
  CGEventRef e = CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitPixel, 2, dy, 0);
  CGEventSetIntegerValueField(e, kCGScrollWheelEventIsContinuous, 1);
  CGEventSetIntegerValueField(e, kCGScrollWheelEventScrollPhase, phase);
  CGEventSetIntegerValueField(e, kCGScrollWheelEventMomentumPhase, momentum);
  CGEventSetIntegerValueField(e, (CGEventField)51, windowNumber); // the window the event is for
  // Without a timestamp the app sees every event at time zero and cannot
  // tell how fast the fingers moved, so nothing coasts after they lift.
  CGEventSetTimestamp(e, clock_gettime_nsec_np(CLOCK_UPTIME_RAW));
  setLocation(e, at);
  NSEvent *event = [NSEvent eventWithCGEvent:e];
  CFRelease(e);
  [NSApp postEvent:event atStart:NO];
}

// One flick as a trackpad sends it: a finger gesture that speeds up, then
// momentum that decays. `peak` is in points per event at 120 events a second;
// negative scrolls towards the end.
static void flick(NSInteger wn, CGPoint at, int peak) {
  const double step = 1.0 / 120;
  double *next = malloc(sizeof(double));
  *next = now();
  void (^send)(int, int, int) = ^(int dy, int phase, int momentum) {
    double wait = *next - now();
    if (wait > 0) [NSThread sleepForTimeInterval:wait];
    streamScroll(wn, at, dy, phase, momentum);
    *next += step;
  };
  int sign = peak < 0 ? -1 : 1, top = abs(peak);
  send(sign, kCGScrollPhaseBegan, 0);
  for (int i = 1; i <= 30; i++) send(sign * MAX(1, top * i / 30), kCGScrollPhaseChanged, 0);
  send(0, kCGScrollPhaseEnded, 0);
  double v = top;
  send(sign * (int)v, 0, kCGMomentumScrollPhaseBegin);
  for (v *= 0.985; v >= top * 0.25; v *= 0.985) send(sign * (int)v, 0, kCGMomentumScrollPhaseContinue);
  send(0, 0, kCGMomentumScrollPhaseEnd);
  free(next);
}

static void postKey(NSDictionary *step) {
  onMain(^{
    NSWindow *w = mainWindow();
    NSEventModifierFlags flags = 0;
    for (NSString *m in step[@"mods"]) {
      if ([m isEqual:@"cmd"]) flags |= NSEventModifierFlagCommand;
      if ([m isEqual:@"shift"]) flags |= NSEventModifierFlagShift;
      if ([m isEqual:@"ctrl"]) flags |= NSEventModifierFlagControl;
      if ([m isEqual:@"alt"]) flags |= NSEventModifierFlagOption;
    }
    NSString *chars = step[@"key"];
    for (NSNumber *type in @[ @(NSEventTypeKeyDown), @(NSEventTypeKeyUp) ]) {
      NSEvent *e = [NSEvent keyEventWithType:type.unsignedIntegerValue
                                    location:NSZeroPoint
                               modifierFlags:flags
                                   timestamp:NSProcessInfo.processInfo.systemUptime
                                windowNumber:w.windowNumber
                                     context:nil
                                  characters:chars
                 charactersIgnoringModifiers:chars
                                   isARepeat:NO
                                     keyCode:[step[@"code"] unsignedShortValue]];
      [NSApp postEvent:e atStart:NO];
    }
  });
}

static void postClick(double x, double y) {
  onMain(^{
    NSWindow *w = mainWindow();
    NSPoint at = NSMakePoint(x, w.contentView.frame.size.height - y);
    for (NSNumber *type in @[ @(NSEventTypeLeftMouseDown), @(NSEventTypeLeftMouseUp) ]) {
      NSEvent *e = [NSEvent mouseEventWithType:type.unsignedIntegerValue
                                      location:at
                                 modifierFlags:0
                                     timestamp:NSProcessInfo.processInfo.systemUptime
                                  windowNumber:w.windowNumber
                                       context:nil
                                   eventNumber:0
                                    clickCount:1
                                      pressure:type.unsignedIntegerValue == NSEventTypeLeftMouseDown ? 1 : 0];
      [NSApp postEvent:e atStart:NO];
    }
  });
}

// The window as the window server composites it, so it shows what nsh moves
// with layer animations too (the views' own drawing would not). It works on a
// locked screen. CGWindowListCreateImage is no longer in the SDK's headers.
static void shot(NSString *path) {
  onMain(^{
    CGImageRef (*create)(CGRect, uint32_t, uint32_t, uint32_t) = dlsym(RTLD_DEFAULT, "CGWindowListCreateImage");
    // Including only this window, without its shadow, at the nominal resolution.
    CGImageRef image = create ? create(CGRectNull, 1 << 3, (uint32_t)mainWindow().windowNumber, 1 | 16) : NULL;
    if (!image) return;
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:image];
    CGImageRelease(image);
    [[rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}] writeToFile:path atomically:YES];
  });
}

#pragma mark - The measured scroll

static void measure(NSDictionary *step) {
  double x = [step[@"x"] doubleValue], y = [step[@"y"] doubleValue];
  int peak = [step[@"peak"] intValue] ?: 40;
  int flicks = [step[@"flicks"] intValue] ?: 4;
  __block NSInteger wn;
  __block CGPoint at;
  __block double refresh;
  __block CADisplayLink *link;
  static SBTicker *ticker;
  ticker = [SBTicker new];
  onMain(^{
    NSWindow *w = mainWindow();
    wn = w.windowNumber;
    at = framePoint(w, x, y);
    refresh = 1.0 / MAX(60, w.screen.maximumFramesPerSecond);
    link = [w.contentView displayLinkWithTarget:ticker selector:@selector(tick:)];
    float hz = (float)(1.0 / refresh);
    link.preferredFrameRateRange = CAFrameRateRangeMake(hz, hz, hz);
    [link addToRunLoop:NSRunLoop.mainRunLoop forMode:NSRunLoopCommonModes];
  });
  sleepMs(200);
  onMain(^{
    tickCount = turnCount = displayCount = gestureEvents = momentumEvents = 0;
    travelled = 0;
    cpuTotal = 0;
    woke = 0;
    moved = movedFrames = 0;
    NSView *hit = [mainWindow().contentView hitTest:NSMakePoint(x, mainWindow().contentView.frame.size.height - y)];
    while (hit && ![hit isKindOfClass:NSScrollView.class]) hit = hit.superview;
    watched = ((NSScrollView *)hit).contentView;
    lastOffset = watched.bounds.origin.y;
    result[@"scrollView"] = hit ? NSStringFromClass(hit.class) : @"none";
    recording = YES;
  });
  // Two flicks towards the end and two back, so a view shorter than the
  // flicks' reach still moves.
  for (int i = 0; i < flicks; i++) {
    flick(wn, at, (i % 4 < 2) ? -peak : peak);
    sleepMs(30);
  }
  // The app may still be coasting from the last flick.
  sleepMs(500);
  onMain(^{
    recording = NO;
    [link invalidate];
  });

  static double gaps[MAX_SAMPLES];
  int late = 0, missed = 0, slow = 0;
  for (int i = 1; i < tickCount; i++) {
    gaps[i - 1] = ticks[i] - ticks[i - 1];
    if (gaps[i - 1] > refresh * 1.5) late++, missed += (int)llround(gaps[i - 1] / refresh) - 1;
  }
  int gapCount = MAX(0, tickCount - 1);
  double total = 0;
  for (int i = 0; i < turnCount; i++) {
    total += turnLength[i];
    if (turnLength[i] > refresh) slow++;
  }
  double seconds = tickCount > 1 ? ticks[tickCount - 1] - ticks[0] : 0;
  [result[@"scrolls"] addObject:@{
    @"refreshMs" : @(refresh * 1000),
    @"seconds" : @(seconds),
    @"gap" : summary(gaps, gapCount),
    @"latePct" : @(gapCount ? 100.0 * late / gapCount : 100),
    @"missed" : @(missed),
    @"turn" : summary(turnLength, turnCount),
    @"slowTurns" : @(slow),
    @"busyPct" : @(seconds > 0 ? 100 * total / seconds : 0),
    @"layerDisplays" : @(displayCount),
    @"cpuMs" : @(cpuTotal * 1000),
    @"gestureEvents" : @(gestureEvents),
    @"momentumEvents" : @(momentumEvents),
    @"travelled" : @(travelled),
    @"moved" : @(moved),
    @"movedFrames" : @(movedFrames),
  }];
}

#pragma mark - The foreground

// On a locked screen no window is visible or key, and the app would behave as
// one in the background: it takes no shortcuts. The probe tells it it is in
// front, which is where the measurement belongs.
static NSUInteger visibleState(id self, SEL cmd) { return NSWindowOcclusionStateVisible; }
static BOOL yes(id self, SEL cmd) { return YES; }
static NSWindow *frontWindow(id self, SEL cmd) { return mainWindow(); }

static void becomeForeground(void) {
  NSWindow *w = mainWindow();
  method_setImplementation(class_getInstanceMethod(object_getClass(w), @selector(isKeyWindow)), (IMP)yes);
  method_setImplementation(class_getInstanceMethod(object_getClass(w), @selector(isMainWindow)), (IMP)yes);
  method_setImplementation(class_getInstanceMethod(object_getClass(w), @selector(occlusionState)), (IMP)visibleState);
  method_setImplementation(class_getInstanceMethod(object_getClass(NSApp), @selector(isActive)), (IMP)yes);
  method_setImplementation(class_getInstanceMethod(object_getClass(NSApp), @selector(keyWindow)), (IMP)frontWindow);
  method_setImplementation(class_getInstanceMethod(object_getClass(NSApp), @selector(mainWindow)), (IMP)frontWindow);
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  [center postNotificationName:NSApplicationDidBecomeActiveNotification object:NSApp];
  [center postNotificationName:NSWindowDidBecomeMainNotification object:w];
  [center postNotificationName:NSWindowDidBecomeKeyNotification object:w];
  [center postNotificationName:NSWindowDidChangeOcclusionStateNotification object:w];
}

#pragma mark - The plan

static void run(void) {
  // Wait for the window, then size it.
  for (int i = 0; i < 1500; i++) {
    __block BOOL found = NO;
    onMain(^{
      found = mainWindow() != nil;
    });
    if (found) break;
    sleepMs(10);
  }
  onMain(^{
    NSWindow *w = mainWindow();
    [NSApp activateIgnoringOtherApps:YES];
    NSRect f = w.screen.visibleFrame;
    [w setFrame:NSMakeRect(f.origin.x + 40, f.origin.y + 40, [plan[@"width"] doubleValue], [plan[@"height"] doubleValue])
        display:YES];
    [w makeKeyAndOrderFront:nil];
    result[@"scale"] = @(w.backingScaleFactor);
    result[@"refreshHz"] = @(w.screen.maximumFramesPerSecond);
    result[@"visible"] = @((w.occlusionState & NSWindowOcclusionStateVisible) != 0);
    result[@"key"] = @(w.isKeyWindow);
    if (!w.isKeyWindow) becomeForeground();
  });
  for (NSDictionary *step in plan[@"steps"]) {
    NSString *op = step[@"op"];
    if ([op isEqual:@"idle"]) waitIdle([step[@"quiet"] doubleValue] ?: 500, [step[@"limit"] doubleValue] ?: 30000);
    else if ([op isEqual:@"sleep"]) sleepMs([step[@"ms"] doubleValue]);
    else if ([op isEqual:@"key"]) postKey(step), sleepMs(80);
    else if ([op isEqual:@"click"]) postClick([step[@"x"] doubleValue], [step[@"y"] doubleValue]), sleepMs(150);
    else if ([op isEqual:@"shot"]) shot(step[@"path"]);
    else if ([op isEqual:@"scroll"]) measure(step);
    // For `sample` and Instruments: the scroll that follows is what to profile.
    else if ([op isEqual:@"mark"])
      [[NSString stringWithFormat:@"%d", getpid()] writeToFile:step[@"path"] atomically:YES encoding:NSUTF8StringEncoding
                                                          error:nil];
  }
  NSData *data = [NSJSONSerialization dataWithJSONObject:result options:NSJSONWritingPrettyPrinted error:nil];
  [data writeToFile:plan[@"out"] atomically:YES];
  _exit(0);
}

__attribute__((constructor)) static void start(void) {
  const char *path = getenv("SB_PLAN");
  if (!path) return;
  NSData *data = [NSData dataWithContentsOfFile:@(path)];
  plan = [NSJSONSerialization JSONObjectWithData:data options:0 error:nil];
  // git and other children run without the probe.
  unsetenv("DYLD_INSERT_LIBRARIES");
  unsetenv("SB_PLAN");
  result = [@{@"scrolls" : [NSMutableArray array]} mutableCopy];
  CFRunLoopObserverRef observer = CFRunLoopObserverCreate(
      NULL, kCFRunLoopAfterWaiting | kCFRunLoopBeforeWaiting, true, LONG_MAX, observe, NULL);
  CFRunLoopAddObserver(CFRunLoopGetMain(), observer, kCFRunLoopCommonModes);
  Method m = class_getInstanceMethod(CALayer.class, @selector(display));
  layerDisplay = (void (*)(id, SEL))method_getImplementation(m);
  method_setImplementation(m, (IMP)countedDisplay);
  dispatch_async(dispatch_get_main_queue(), ^{
    [NSEvent addLocalMonitorForEventsMatchingMask:NSEventMaskScrollWheel
                                          handler:^NSEvent *(NSEvent *event) {
                                            countScroll(event);
                                            return event;
                                          }];
  });
  [NSThread detachNewThreadWithBlock:^{
    run();
  }];
}
