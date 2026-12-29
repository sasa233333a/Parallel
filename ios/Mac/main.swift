import AppKit
import WebKit

@MainActor
final class CalendarWindow: NSWindow, WKScriptMessageHandler {
    fileprivate var exclusions: [NSRect]?
    var testing = false

    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect {
        testing ? frameRect : super.constrainFrameRect(frameRect, to: screen)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let rows = message.body as? [[Double]] else { return }
        exclusions = rows.compactMap { row in
            guard row.count == 4 else { return nil }
            return NSRect(x: row[0], y: row[1], width: row[2], height: row[3]).insetBy(dx: -2, dy: -2)
        }
    }

    var lights: [NSRect] {
        [ButtonType.closeButton, .miniaturizeButton, .zoomButton]
            .compactMap { standardWindowButton($0) }.filter { !$0.isHidden }
            .map { $0.convert($0.bounds, to: nil) }
    }

    override func sendEvent(_ event: NSEvent) {
        guard event.type == .leftMouseDown, let exclusions, attachedSheet == nil else {
            super.sendEvent(event)
            return
        }
        let p = event.locationInWindow
        let top = NSPoint(x: p.x, y: frame.height - p.y)
        guard top.y >= 0, top.y < 44, !lights.contains(where: { $0.insetBy(dx: -5, dy: -5).contains(p) }),
              !exclusions.contains(where: { $0.contains(top) }) else {
            super.sendEvent(event)
            return
        }
        if event.clickCount == 2 { performZoom(nil) }
        else { performDrag(with: event) }
    }
}

private let chrome = """

    let pending = false;
    const update = () => {
      if (pending) return;
      pending = true;
      requestAnimationFrame(() => {
        pending = false;
        const boxes = document.querySelector('dialog[open]') ? [[0,0,innerWidth,innerHeight]] :
          [...document.querySelectorAll('.toolbar button,.toolbar a,.toolbar input,.sidebar button,.right .timer-panel button,.pad-rail button,.period-segment,.date-controls,.brand,.timer-title,.toolbar h1')]
            .map(el => el.getBoundingClientRect())
            .filter(r => r.top < 46 && r.bottom > 0 && r.width)
            .map(r => [r.x,r.y,r.width,r.height]);
        window.webkit.messageHandlers.chromeRects.postMessage(boxes);
      });
    };
    new MutationObserver(update).observe(document.body, {childList:true,subtree:true,attributes:true,attributeFilter:['open','class']});
    addEventListener('resize', update);
    addEventListener('scroll', update, true);
    update();
    """

// Only this file and the three adjacent web assets are exposed to WebKit.
// In particular, the native data file is outside the web view's read grant.
@MainActor
final class CalendarApp: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply {
    private let index = Bundle.main.resourceURL!.appendingPathComponent("Web/index.html")
    private let check = Acceptance.current
    private var window: CalendarWindow!
    private var web: WKWebView!
    private var storage: URL!
    private var appearanceObservation: NSKeyValueObservation?
    private var lastChromeInsets: NSSize?

    func applicationDidFinishLaunching(_ notification: Notification) {
        let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let folder = check?.directory ?? support.appendingPathComponent("local.parallel.pilot.mac")
        storage = folder.appendingPathComponent("calendar.json")
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            fail("无法打开本机日程目录")
            return
        }
        let config = WKWebViewConfiguration()
        if check != nil { config.websiteDataStore = .nonPersistent() }
        let controller = config.userContentController
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "storage")
        controller.addScriptMessageHandler(self, contentWorld: .page, name: "appearance")
        let setup = """
          function attach() {
            const root = document.documentElement;
            root.dataset.mac = 'true';
            function sync() {
              if (root.dataset.theme) window.webkit.messageHandlers.appearance.postMessage(root.dataset.theme);
            }
            new MutationObserver(sync).observe(root, {attributes:true, attributeFilter:['data-theme']});
            sync();
          }
          if (document.documentElement) attach();
          else document.addEventListener('DOMContentLoaded', attach, {once:true});
          """
        controller.addUserScript(WKUserScript(source: setup, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.allowsBackForwardNavigationGestures = false
        web.allowsMagnification = true
        web.underPageBackgroundColor = .windowBackgroundColor

        // AppKit continues to own the frame, drag region and all three controls.
        // Only the title text and the material above our background are hidden.
        window = CalendarWindow(contentRect: NSRect(x: 0, y: 0, width: 1230, height: 740),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.testing = check != nil
        controller.add(window!, contentWorld: .defaultClient, name: "chromeRects")
        controller.addUserScript(WKUserScript(source: chrome, injectionTime: .atDocumentEnd,
                                              forMainFrameOnly: true, in: .defaultClient))
        window.title = "Parallel"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.titlebarSeparatorStyle = .none
        window.collectionBehavior.insert(.fullScreenPrimary)
        window.delegate = self
        window.contentMinSize = NSSize(width: 560, height: 420)
        window.contentView = web
        window.isReleasedWhenClosed = false
        window.center()
        if let check {
            NSApp.appearance = NSAppearance(named: check.dark ? .darkAqua : .aqua)
            window.setContentSize(NSSize(width: 1230, height: 740))
        } else {
            window.setFrameAutosaveName("CalendarWindow")
        }
        // Keep the media query in WebKit on the app/system appearance. The
        // calendar can override only the native title bar with its chosen theme.
        appearanceObservation = NSApp.observe(\.effectiveAppearance, options: [.initial, .new]) { [weak self] _, _ in
            DispatchQueue.main.async { self?.web.appearance = NSApp.effectiveAppearance }
        }
        menus()
        showCalendar()
        let rules = """
          [{"trigger":{"url-filter":"^https?:"},"action":{"type":"block"}},
           {"trigger":{"url-filter":"^wss?:"},"action":{"type":"block"}},
           {"trigger":{"url-filter":"^ftp:"},"action":{"type":"block"}}]
          """
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "ParallelMacOffline", encodedContentRuleList: rules
        ) { [weak self] list, _ in
            guard let self else { return }
            guard let list else { self.fail("无法启用离线模式"); return }
            self.web.configuration.userContentController.add(list)
            self.load()
        }
    }

    private func load() {
        web.loadFileURL(index, allowingReadAccessTo: index.deletingLastPathComponent())
    }

    // The native content layout guide changes between systems and display modes.
    // Measure in window points, not backing pixels, including the actual button row.
    private func updateChrome() {
        guard let window, let web, trusted(web.url) else { return }
        let controls = [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton]
            .compactMap { window.standardWindowButton($0) }
            .filter { !$0.isHidden }
            .map { $0.convert($0.bounds, to: nil) }
        let reserve = (controls.map(\.maxX).max() ?? 0) + 12
        let title = max(0, window.frame.height - window.contentLayoutRect.maxY)
        let height = max(title, window.frame.height - (controls.map(\.minY).min() ?? window.frame.height))
        let insets = NSSize(width: ceil(reserve), height: ceil(height))
        guard lastChromeInsets != insets else { return }
        lastChromeInsets = insets
        web.evaluateJavaScript("""
        (() => {
          const root = document.documentElement;
          if (!root) return;
          root.style.setProperty('--mac-title-height', '\(insets.height)px');
          root.style.setProperty('--mac-controls-end', '\(insets.width)px');
        })();
        """, completionHandler: nil)
    }

    func windowDidResize(_ notification: Notification) { updateChrome() }
    func windowDidEnterFullScreen(_ notification: Notification) { updateChrome() }
    func windowDidExitFullScreen(_ notification: Notification) { updateChrome() }
    func windowDidChangeBackingProperties(_ notification: Notification) { updateChrome() }

    private func trusted(_ url: URL?) -> Bool {
        guard let url, url.isFileURL, ["", "localhost"].contains(url.host ?? "") else { return false }
        return url.standardizedFileURL.path == index.standardizedFileURL.path
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.targetFrame?.isMainFrame == true && trusted(action.request.url) ? .allow : .cancel)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if check != nil { fail("WebKit process terminated") } else { load() }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        fail("无法载入本地日历")
    }

    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.webView === web, message.frameInfo.isMainFrame, trusted(web.url) else {
            replyHandler(nil, "untrusted")
            return
        }
        if message.name == "appearance" {
            let theme = message.body as? String
            if let theme, theme == "dark" || theme == "light" {
                window.appearance = NSAppearance(named: theme == "dark" ? .darkAqua : .aqua)
            }
            replyHandler(true, nil)
            return
        }
        guard message.name == "storage", let body = message.body as? [String: Any] else {
            replyHandler(nil, "storage")
            return
        }
        do {
            switch body["op"] as? String {
            case "read":
                do {
                    replyHandler(try String(contentsOf: storage, encoding: .utf8), nil)
                } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
                    replyHandler(NSNull(), nil)
                }
            case "write":
                guard let value = body["value"] as? String else { replyHandler(nil, "storage"); return }
                try Data(value.utf8).write(to: storage, options: .atomic)
                replyHandler(true, nil)
            default: replyHandler(nil, "storage")
            }
        } catch {
            replyHandler(nil, "storage")
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        lastChromeInsets = nil
        updateChrome()
        guard let check else { return }
        check.start(window: window, web: web, reopen: showCalendar)
    }

    private func fail(_ message: String) {
        if check != nil { Acceptance.fail(message) }
        let alert = NSAlert()
        alert.messageText = message
        alert.informativeText = "请检查储存空间和 App 文件，然后重新打开 Parallel。"
        alert.runModal()
        NSApp.terminate(nil)
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag { showCalendar() }
        return true
    }

    @objc private func showCalendar() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        window.makeFirstResponder(web)
        NSApp.activate()
    }

    private func menus() {
        let main = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let item = main.addItem(withTitle: title, action: nil, keyEquivalent: "")
            let submenu = NSMenu(title: title)
            item.submenu = submenu
            return submenu
        }
        let app = menu("Parallel")
        app.addItem(withTitle: "关于 Parallel", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        app.addItem(withTitle: "隐藏 Parallel", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "退出 Parallel", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let file = menu("日程")
        for (name, key) in [("新建日程", "n"), ("今天", "t"), ("日历显示…", ","),
                            ("日", "1"), ("周", "2"), ("月", "3"), ("年", "4")] {
            file.addItem(withTitle: name, action: #selector(calendarCommand(_:)), keyEquivalent: key).target = self
        }
        file.addItem(.separator())
        file.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        let edit = menu("编辑")
        for (name, selector, key) in [("撤销", "undo:", "z"), ("重做", "redo:", "Z"),
                                     ("剪切", "cut:", "x"), ("复制", "copy:", "c"),
                                     ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: name, action: NSSelectorFromString(selector), keyEquivalent: key)
        }
        let windows = menu("窗口")
        windows.addItem(withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windows.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windows.addItem(withTitle: "进入全屏幕", action: #selector(NSWindow.toggleFullScreen(_:)),
                        keyEquivalent: "f").keyEquivalentModifierMask = [.control, .command]
        windows.addItem(withTitle: "显示日历", action: #selector(showCalendar), keyEquivalent: "0").target = self
        NSApp.windowsMenu = windows
        NSApp.mainMenu = main
    }

    @objc private func calendarCommand(_ item: NSMenuItem) {
        showCalendar()
        web.callAsyncJavaScript("""
            if (document.querySelector("dialog[open]")) return;
            if (key === ",") document.querySelector('.tools [aria-label="日历显示"]')?.click();
            else document.body.dispatchEvent(new KeyboardEvent('keydown', {key, bubbles: true}));
            """, arguments: ["key": item.keyEquivalent], in: nil, in: .page, completionHandler: nil)
    }
}

@main
enum Launcher {
    @MainActor
    static func main() {
        let app = NSApplication.shared
        let delegate = CalendarApp()
        app.setActivationPolicy(.regular)
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }
}
