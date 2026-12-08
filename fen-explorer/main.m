#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

static NSString *const Sprint = @"https://infingardo.github.io/scacco-sprint/";
static NSString *const LichessCloud = @"https://lichess.org/api/cloud-eval";

static NSString *IncomingFen(NSURL *url) {
    NSURLComponents *parts = [NSURLComponents componentsWithURL:url resolvingAgainstBaseURL:NO];
    if (![[parts.scheme lowercaseString] isEqualToString:@"fenexplorer"] ||
        ![[parts.host lowercaseString] isEqualToString:@"position"] ||
        parts.user || parts.password || parts.port || parts.fragment ||
        (parts.path.length && ![parts.path isEqualToString:@"/"]) ||
        parts.queryItems.count != 1) return nil;
    NSURLQueryItem *item = parts.queryItems.firstObject;
    if (![item.name isEqualToString:@"fen"] || item.value.length > 200 ||
        [item.value rangeOfCharacterFromSet:[[NSCharacterSet characterSetWithCharactersInString:@"prnbqkPRNBQK12345678/wbabcdefg-h 09"] invertedSet]].location != NSNotFound) return nil;
    return item.value;
}

static NSURL *SprintURL(NSString *fen) {
    NSURLComponents *query = [NSURLComponents new];
    query.queryItems = @[[NSURLQueryItem queryItemWithName:@"fen" value:fen]];
    NSURLComponents *destination = [NSURLComponents componentsWithString:Sprint];
    destination.percentEncodedFragment = [@"master?" stringByAppendingString:query.percentEncodedQuery];
    return destination.URL;
}

@interface Explorer : NSObject <NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply>
@property NSWindow *window;
@property WKWebView *webView;
@property NSURL *page;
@property NSString *pendingFen;
@property BOOL ready;
@end

@implementation Explorer

- (void)applicationDidFinishLaunching:(NSNotification *)notice {
    NSMenu *bar = [NSMenu new];
    NSMenuItem *appItem = [NSMenuItem new];
    [bar addItem:appItem];
    NSMenu *appMenu = [[NSMenu alloc] initWithTitle:@"FEN Explorer"];
    [appMenu addItemWithTitle:@"Esci da FEN Explorer" action:@selector(terminate:) keyEquivalent:@"q"];
    appItem.submenu = appMenu;
    NSMenuItem *editItem = [NSMenuItem new];
    [bar addItem:editItem];
    NSMenu *edit = [[NSMenu alloc] initWithTitle:@"Modifica"];
    [edit addItemWithTitle:@"Taglia" action:@selector(cut:) keyEquivalent:@"x"];
    [edit addItemWithTitle:@"Copia" action:@selector(copy:) keyEquivalent:@"c"];
    [edit addItemWithTitle:@"Incolla" action:@selector(paste:) keyEquivalent:@"v"];
    [edit addItemWithTitle:@"Seleziona tutto" action:@selector(selectAll:) keyEquivalent:@"a"];
    editItem.submenu = edit;
    NSApp.mainMenu = bar;

    WKWebViewConfiguration *config = [WKWebViewConfiguration new];
    for (NSString *name in @[@"copyFen",@"cloudEval",@"sendSprint"]) {
        [config.userContentController addScriptMessageHandlerWithReply:self contentWorld:WKContentWorld.pageWorld name:name];
    }
    self.webView = [[WKWebView alloc] initWithFrame:NSZeroRect configuration:config];
    self.webView.navigationDelegate = self;
    self.webView.UIDelegate = self;
    self.window = [[NSWindow alloc] initWithContentRect:NSMakeRect(0,0,1100,785)
        styleMask:NSWindowStyleMaskTitled|NSWindowStyleMaskClosable|NSWindowStyleMaskMiniaturizable|NSWindowStyleMaskResizable
        backing:NSBackingStoreBuffered defer:NO];
    self.window.title = @"FEN Explorer";
    self.window.contentView = self.webView;
    [self.window center];
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    self.page = [NSBundle.mainBundle URLForResource:@"FEN_Explorer_3_2" withExtension:@"html"];
    [self.webView loadFileURL:self.page allowingReadAccessToURL:self.page.URLByDeletingLastPathComponent];
}

- (BOOL)applicationShouldTerminateAfterLastWindowClosed:(NSApplication *)sender { return YES; }

- (void)application:(NSApplication *)application openURLs:(NSArray<NSURL *> *)urls {
    for (NSURL *url in urls) {
        NSString *fen = IncomingFen(url);
        if (fen.length) self.pendingFen = fen;
    }
    [self deliverFen];
}

- (void)webView:(WKWebView *)webView didFinishNavigation:(WKNavigation *)navigation {
    self.ready = YES;
    [self deliverFen];
}

- (void)deliverFen {
    if (!self.ready || !self.pendingFen.length) return;
    NSString *fen = self.pendingFen;
    self.pendingFen = nil;
    [self.window makeKeyAndOrderFront:nil];
    [NSApp activateIgnoringOtherApps:YES];
    [self.webView callAsyncJavaScript:@"window.loadSprintFen(fen);" arguments:@{@"fen":fen}
        inFrame:nil inContentWorld:WKContentWorld.pageWorld completionHandler:nil];
}

- (BOOL)openLichess:(NSURL *)url {
    if ([url.scheme isEqualToString:@"https"] && [url.host isEqualToString:@"lichess.org"] &&
        !url.user && !url.password && [url.path hasPrefix:@"/analysis/standard/"]) {
        return [NSWorkspace.sharedWorkspace openURL:url];
    }
    return NO;
}

- (void)webView:(WKWebView *)view decidePolicyForNavigationAction:(WKNavigationAction *)action
    decisionHandler:(void (^)(WKNavigationActionPolicy))handler {
    NSURL *url = action.request.URL;
    if (url.isFileURL && [url.path isEqualToString:self.page.path]) { handler(WKNavigationActionPolicyAllow); return; }
    if (action.navigationType == WKNavigationTypeLinkActivated && action.targetFrame) [self openLichess:url];
    handler(WKNavigationActionPolicyCancel);
}
- (WKWebView *)webView:(WKWebView *)view createWebViewWithConfiguration:(WKWebViewConfiguration *)config
  forNavigationAction:(WKNavigationAction *)action windowFeatures:(WKWindowFeatures *)features {
    if (action.navigationType == WKNavigationTypeLinkActivated) [self openLichess:action.request.URL];
    return nil;
}

- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message
    replyHandler:(void (^)(id, NSString *))reply {
    if (!message.frameInfo.isMainFrame || ![message.frameInfo.request.URL.path isEqualToString:self.page.path] ||
        ![message.body isKindOfClass:NSString.class] || [message.body length] > 200) { reply(nil,@"Richiesta non valida."); return; }
    NSString *fen = message.body;
    if ([message.name isEqualToString:@"copyFen"]) {
        [NSPasteboard.generalPasteboard clearContents];
        [NSPasteboard.generalPasteboard setString:fen forType:NSPasteboardTypeString];
        reply(@YES,nil);
    } else if ([message.name isEqualToString:@"sendSprint"]) {
        BOOL opened = [NSWorkspace.sharedWorkspace openURL:SprintURL(fen)];
        reply(opened ? @YES : nil, opened ? nil : @"Apertura di Scacco Sprint non riuscita.");
    } else if ([message.name isEqualToString:@"cloudEval"]) {
        NSURLComponents *parts = [NSURLComponents componentsWithString:LichessCloud];
        parts.queryItems = @[[NSURLQueryItem queryItemWithName:@"fen" value:fen],
                             [NSURLQueryItem queryItemWithName:@"multiPv" value:@"3"]];
        NSURLRequest *request = [NSURLRequest requestWithURL:parts.URL cachePolicy:NSURLRequestUseProtocolCachePolicy timeoutInterval:15];
        [[NSURLSession.sharedSession dataTaskWithRequest:request completionHandler:^(NSData *data, NSURLResponse *response, NSError *error){
            dispatch_async(dispatch_get_main_queue(), ^{
                if (error) {reply(nil,error.localizedDescription);return;}
                NSInteger status = ((NSHTTPURLResponse *)response).statusCode;
                id json = data ? [NSJSONSerialization JSONObjectWithData:data options:0 error:nil] : nil;
                reply(@{@"status":@(status),@"data":json?:@{}},nil);
            });
        }] resume];
    } else reply(nil,@"Azione non disponibile.");
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc == 3 && !strcmp(argv[1],"--check-url")) {
            NSString *fen = IncomingFen([NSURL URLWithString:@(argv[2])]);
            if (!fen.length) return 2;
            printf("%s\n%s\n",fen.UTF8String,SprintURL(fen).absoluteString.UTF8String);
            return 0;
        }
        NSApplication *app = NSApplication.sharedApplication;
        [app setActivationPolicy:NSApplicationActivationPolicyRegular];
        __attribute__((objc_precise_lifetime)) Explorer *explorer = [Explorer new];
        app.delegate = explorer;
        [app run];
    }
    return 0;
}
