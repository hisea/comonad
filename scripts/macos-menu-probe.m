// Chooses application menu items as a click does, for the opt-in macOS copy
// test (src/keybindings/CopyMacos.test.tsx): the test harness cannot reach the
// application menu. Inserted into the test host:
//
//   clang -dynamiclib -framework AppKit -o /tmp/comonad-menu-probe.dylib scripts/macos-menu-probe.m
//
// The test writes an item's title or action ("copy:") to CHOOSE; the probe
// sends it where a click would and writes what became of it to CHOSEN. For
// "system clipboard" it writes the system clipboard's text instead: the
// preview's copy goes there, past the clipboard the test host gives nsh.
#import <AppKit/AppKit.h>

static NSString *const CHOOSE = @"/tmp/comonad-tests/menu-choose";
static NSString *const CHOSEN = @"/tmp/comonad-tests/menu-chosen";

static NSString *choose(NSString *name) {
  if ([name isEqualToString:@"system clipboard"])
    return [NSPasteboard.generalPasteboard stringForType:NSPasteboardTypeString] ?: @"";
  NSMenuItem *found = nil;
  for (NSMenuItem *top in NSApp.mainMenu.itemArray) {
    [top.submenu update];
    for (NSMenuItem *item in top.submenu.itemArray)
      if (!found && ([item.title isEqualToString:name] || item.action == NSSelectorFromString(name))) found = item;
  }
  if (!found) return @"missing";
  // The window a user would be typing in: one editing text, else the app view's.
  NSResponder *responder = nil;
  for (NSWindow *window in NSApp.windows)
    if ([window.firstResponder isKindOfClass:[NSText class]]) responder = window.firstResponder;
  for (NSWindow *window in NSApp.windows)
    if (!responder && [window.firstResponder isKindOfClass:[NSView class]]) responder = window.firstResponder;
  if (found.target) {
    if (!found.enabled) return @"disabled";
    return [NSApp sendAction:found.action to:found.target from:found] ? @"done" : @"refused";
  }
  if ([responder respondsToSelector:@selector(validateMenuItem:)]) {
    if (![(id)responder validateMenuItem:found]) return @"disabled";
  } else if ([responder respondsToSelector:@selector(validateUserInterfaceItem:)]) {
    if (![(id)responder validateUserInterfaceItem:found]) return @"disabled";
  }
  return [responder tryToPerform:found.action with:found] ? @"done" : @"refused";
}

__attribute__((constructor)) static void start(void) {
  [NSTimer scheduledTimerWithTimeInterval:0.05 repeats:YES block:^(NSTimer *timer) {
    if (!NSApp.mainMenu) return;
    NSString *name = [NSString stringWithContentsOfFile:CHOOSE encoding:NSUTF8StringEncoding error:nil];
    if (name.length == 0) return;
    [NSFileManager.defaultManager removeItemAtPath:CHOOSE error:nil];
    [choose(name) writeToFile:CHOSEN atomically:YES encoding:NSUTF8StringEncoding error:nil];
  }];
}
