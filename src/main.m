// Récure : fenêtre, pont avec l'interface, accès aux services de macOS.
// Aucun réseau, aucun agent : fermer la fenêtre quitte l'app.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import "Engine.h"
#include <unistd.h>
#ifdef __APPLE__
#include <sys/resource.h>
#endif

@interface AppDelegate : NSObject <NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate>
@property (strong) NSWindow *window;
@property (strong) WKWebView *web;
@property (strong) RCEngine *engine;
@end

static void onMain(void (^block)(void)) {
    if ([NSThread isMainThread]) block(); else dispatch_sync(dispatch_get_main_queue(), block);
}

@implementation AppDelegate

- (void)applicationDidFinishLaunching:(NSNotification *)n {
    [self buildMenu];
    [self buildEngine];

    WKWebViewConfiguration *cfg = [[WKWebViewConfiguration alloc] init];
    [cfg.userContentController addScriptMessageHandler:self name:@"recure"];
    NSRect r = NSMakeRect(0, 0, 1120, 740);
    self.web = [[WKWebView alloc] initWithFrame:r configuration:cfg];
    self.web.navigationDelegate = self;

    self.window = [[NSWindow alloc] initWithContentRect:r
        styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskMiniaturizable | NSWindowStyleMaskResizable | NSWindowStyleMaskFullSizeContentView
        backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"Récure";
    self.window.titleVisibility = NSWindowTitleHidden;
    self.window.titlebarAppearsTransparent = YES;
    self.window.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
    self.window.backgroundColor = [NSColor colorWithSRGBRed:0.055 green:0.094 blue:0.106 alpha:1];
    self.window.minSize = NSMakeSize(900, 600);
    self.window.releasedWhenClosed = NO;
    self.window.contentView = self.web;
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];

    NSURL *page = [[NSBundle mainBundle] URLForResource:@"ui" withExtension:@"html"];
    [self.web loadFileURL:page allowingReadAccessToURL:page];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)app { return YES; }

- (void)buildMenu {
    NSMenu *bar = [[NSMenu alloc] init];
    NSMenuItem *appItem = [[NSMenuItem alloc] init], *editItem = [[NSMenuItem alloc] init];
    [bar addItem:appItem];
    [bar addItem:editItem];
    NSMenu *app = [[NSMenu alloc] initWithTitle:@"Récure"];
    [app addItemWithTitle:@"À propos de Récure" action:@selector(orderFrontStandardAboutPanel:) keyEquivalent:@""];
    [app addItem:[NSMenuItem separatorItem]];
    [app addItemWithTitle:@"Masquer Récure" action:@selector(hide:) keyEquivalent:@"h"];
    [app addItemWithTitle:@"Quitter Récure" action:@selector(terminate:) keyEquivalent:@"q"];
    appItem.submenu = app;
    NSMenu *edit = [[NSMenu alloc] initWithTitle:@"Édition"];
    [edit addItemWithTitle:@"Copier" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Fermer la fenêtre" action:@selector(performClose:) keyEquivalent:@"w"];
    editItem.submenu = edit;
    [NSApp setMainMenu:bar];
}

- (void)buildEngine {
    self.engine = [[RCEngine alloc] init];
    self.engine.confirm = ^BOOL(NSString *title, NSString *text, NSString *button) {
        __block BOOL ok = NO;
        onMain(^{
            NSAlert *a = [[NSAlert alloc] init];
            a.messageText = title;
            a.informativeText = text;
            [a addButtonWithTitle:button];
            [a addButtonWithTitle:@"Annuler"];
            ok = [a runModal] == NSAlertFirstButtonReturn;
        });
        return ok;
    };
    self.engine.runningApps = ^NSSet *(void) {
        NSMutableSet *set = [NSMutableSet set];
        onMain(^{
            for (NSRunningApplication *r in [[NSWorkspace sharedWorkspace] runningApplications]) {
                if (r.bundleIdentifier) [set addObject:[r.bundleIdentifier lowercaseString]];
                if (r.localizedName) [set addObject:[r.localizedName lowercaseString]];
            }
        });
        return set;
    };
    self.engine.appInstalled = ^BOOL(NSString *bundleID) {
        return [[NSWorkspace sharedWorkspace] URLForApplicationWithBundleIdentifier:bundleID] != nil;
    };
    self.engine.canQuitPid = ^NSNumber *(int pid) {
        NSRunningApplication *r = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
        BOOL ok = r != nil && r.activationPolicy == NSApplicationActivationPolicyRegular && pid != getpid()
            && ![r.bundleIdentifier isEqualToString:@"com.apple.finder"];
        return [NSNumber numberWithBool:ok];
    };
    self.engine.moveToTrash = ^NSString *(NSString *path) {
        NSError *err = nil;
        if ([[NSFileManager defaultManager] trashItemAtURL:[NSURL fileURLWithPath:path] resultingItemURL:NULL error:&err]) return nil;
        return err.localizedDescription ?: @"macOS a refusé.";
    };
}

// --- Pont ---

- (void)send:(NSString *)function object:(NSDictionary *)o {
    NSData *d = [NSJSONSerialization dataWithJSONObject:o options:0 error:NULL];
    if (!d) return;
    NSString *json = [[NSString alloc] initWithData:d encoding:NSUTF8StringEncoding];
    dispatch_async(dispatch_get_main_queue(), ^{
        [self.web evaluateJavaScript:[NSString stringWithFormat:@"%@(%@)", function, json] completionHandler:nil];
    });
}

- (void)userContentController:(WKUserContentController *)c didReceiveScriptMessage:(WKScriptMessage *)m {
    NSDictionary *b = m.body;
    if (!m.frameInfo.isMainFrame || ![b isKindOfClass:[NSDictionary class]]) return;
    NSNumber *mid = [b objectForKey:@"id"];
    NSString *cmd = [b objectForKey:@"cmd"];
    NSDictionary *args = [b objectForKey:@"args"];
    if (![mid isKindOfClass:[NSNumber class]] || ![cmd isKindOfClass:[NSString class]] || ![args isKindOfClass:[NSDictionary class]]) return;

    if ([cmd isEqual:@"cancel"]) { [self.engine cancel]; return; }
    if ([cmd isEqual:@"reveal"]) {
        NSString *p = [args objectForKey:@"path"];
        if ([p isKindOfClass:[NSString class]]) [[NSWorkspace sharedWorkspace] activateFileViewerSelectingURLs:[NSArray arrayWithObject:[NSURL fileURLWithPath:p]]];
        return;
    }
    if ([cmd isEqual:@"settings"]) {
        NSDictionary *panes = [NSDictionary dictionaryWithObjectsAndKeys:
            @"x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles", @"fda",
            @"x-apple.systempreferences:com.apple.LoginItems-Settings.extension", @"login",
            @"x-apple.systempreferences:com.apple.settings.Storage", @"storage", nil];
        NSString *u = [panes objectForKey:[args objectForKey:@"pane"] ?: @""];
        if (u) [[NSWorkspace sharedWorkspace] openURL:[NSURL URLWithString:u]];
        return;
    }
    if ([cmd isEqual:@"quit"]) {
        NSNumber *pid = [args objectForKey:@"pid"];
        BOOL ok = NO;
        if ([pid isKindOfClass:[NSNumber class]] && [self.engine.canQuitPid(pid.intValue) boolValue]) {
            NSRunningApplication *target = [NSRunningApplication runningApplicationWithProcessIdentifier:pid.intValue];
            ok = [target terminate];
        }
        [self send:@"window.__reply" object:[NSDictionary dictionaryWithObjectsAndKeys:mid, @"id",
            [NSDictionary dictionaryWithObject:[NSNumber numberWithBool:ok] forKey:@"ok"], @"r", nil]];
        return;
    }

    RCEngine *engine = self.engine;
    dispatch_async(dispatch_get_global_queue(QOS_CLASS_USER_INITIATED, 0), ^{
        __block CFAbsoluteTime last = 0;
        NSDictionary *r = [engine run:cmd args:args progress:^(NSDictionary *p) {
            CFAbsoluteTime now = CFAbsoluteTimeGetCurrent();
            if (now - last < 0.08) return;
            last = now;
            [self send:@"window.__progress" object:[NSDictionary dictionaryWithObjectsAndKeys:mid, @"id", p, @"p", nil]];
        }];
        [self send:@"window.__reply" object:[NSDictionary dictionaryWithObjectsAndKeys:mid, @"id", r, @"r", nil]];
    });
}

// L'interface est un fichier local : aucune navigation ailleurs.
- (void)webView:(WKWebView *)w decidePolicyForNavigationAction:(WKNavigationAction *)a decisionHandler:(void (^)(WKNavigationActionPolicy))decide {
    decide(a.request.URL.isFileURL ? WKNavigationActionPolicyAllow : WKNavigationActionPolicyCancel);
}
@end

int main(int argc, const char **argv) {
    @autoreleasepool {
#ifdef __APPLE__
        // Mesurer un fichier resté dans iCloud ne doit jamais le télécharger.
        setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, IOPOL_SCOPE_PROCESS, IOPOL_MATERIALIZE_DATALESS_FILES_OFF);
#endif
        NSApplication *app = [NSApplication sharedApplication];
        static AppDelegate *delegate;
        delegate = [[AppDelegate alloc] init];
        app.delegate = delegate;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        [app run];
    }
    return 0;
}
