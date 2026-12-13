// The known-smooth case: a window holding a plain, empty scroll view. The
// harness's own numbers on it are the floor; if they are late, the harness (or
// the machine) is the limit and no other number means anything.
#import <Cocoa/Cocoa.h>

@interface SyncScroll : NSScrollView
@end
@implementation SyncScroll
// Responsive scrolling applies momentum from its own vertical-blank monitor,
// which does not run for a window nobody can see (a locked screen).
+ (BOOL)isCompatibleWithResponsiveScrolling {
  return NO;
}
@end

@interface Flipped : NSView
@end
@implementation Flipped
- (BOOL)isFlipped {
  return YES;
}
@end

int main(void) {
  @autoreleasepool {
    [NSApplication sharedApplication];
    [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
    NSWindow *window = [[NSWindow alloc] initWithContentRect:NSMakeRect(100, 100, 1400, 900)
                                                   styleMask:NSWindowStyleMaskTitled
                                                     backing:NSBackingStoreBuffered
                                                       defer:NO];
    NSScrollView *scroll = [[SyncScroll alloc] initWithFrame:NSMakeRect(0, 0, 1400, 900)];
    scroll.hasVerticalScroller = YES;
    scroll.wantsLayer = YES;
    scroll.documentView = [[Flipped alloc] initWithFrame:NSMakeRect(0, 0, 1400, 1000000)];
    window.contentView = scroll;
    [window makeKeyAndOrderFront:nil];
    [NSApp run];
  }
}
