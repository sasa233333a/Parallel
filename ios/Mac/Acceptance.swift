import AppKit
import WebKit

// The packaged binary runs the same calendar twice with a temporary, non-user
// store. No script, query string, file path or web origin is accepted as input.
@MainActor
struct Acceptance {
    let directory: URL
    let dark: Bool

    static var current: Acceptance? {
        let args = CommandLine.arguments
        guard args.count >= 3, let phase = args.dropLast().last,
              ["--check-first", "--check-restart"].contains(phase),
              let id = UUID(uuidString: args.last!) else { return nil }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("parallel-\(id.uuidString)")
        return Acceptance(directory: directory, dark: phase == "--check-restart")
    }

    static func fail(_ reason: String) -> Never {
        fputs("Mac acceptance failed: \(reason)\n", stderr)
        exit(1)
    }

    func start(window: NSWindow, web: WKWebView, reopen: @escaping () -> Void) {
        Task { @MainActor in
            do {
                let source = try String(contentsOf: Bundle.main.url(forResource: "acceptance", withExtension: "js")!,
                                        encoding: .utf8)
                @MainActor func run(_ stage: String) async throws -> String {
                    try await withCheckedThrowingContinuation { continuation in
                        web.callAsyncJavaScript(source + "\nreturn await _verify(stage)",
                                               arguments: ["stage": stage], in: nil, in: .page) { result in
                            continuation.resume(with: result.map { $0 as? String ?? "" })
                        }
                    }
                }
                guard window.isVisible, window.isMovable, window.styleMask.contains(.resizable),
                      window.styleMask.contains(.fullSizeContentView), window.titleVisibility == .hidden,
                      window.titlebarAppearsTransparent, window.titlebarSeparatorStyle == .none,
                      window.title == "Parallel", abs(window.frame.height-web.bounds.height) < 1
                else { Self.fail("window geometry") }
                var buttons: [[CGFloat]] = []
                for kind in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
                    guard let button = window.standardWindowButton(kind), !button.isHidden, button.isEnabled else {
                        Self.fail("window controls")
                    }
                    let frame = button.convert(button.bounds, to: nil)
                    buttons.append([frame.minX, window.frame.height - frame.maxY, frame.width, frame.height])
                }
                // AppKit can constrain the initial window to the virtual screen.
                // Establish both layouts on the visible, loaded window before
                // looking for sidebars. A later resize also checks the reverse.
                window.setContentSize(NSSize(width: 820, height: 640))
                guard try await run("narrow") == "resized" else { Self.fail("initial resize") }
                window.setContentSize(NSSize(width: 1230, height: 677))
                window.center()
                try await Task.sleep(nanoseconds: 500_000_000)
                fputs("Mac layout: \(web.bounds.size), key=\(window.isKeyWindow), active=\(NSApp.isActive)\n", stderr)
                let theme = try await run(dark ? "restart" : "first")
                guard theme == (dark ? "dark" : "light") else { Self.fail("appearance") }
                @MainActor func shot(_ suffix: String, extra: [String: Any] = [:]) async throws {
                    let name = theme + suffix
                    let state: [String: Any] = [
                        "window": window.windowNumber, "theme": theme, "scale": window.backingScaleFactor,
                        "contentWidth": web.bounds.width, "contentHeight": web.bounds.height,
                        "titleHeight": window.frame.height - window.contentLayoutRect.maxY,
                        "active": NSApp.isActive, "key": window.isKeyWindow, "buttons": buttons,
                        "fullSize": true, "movable": window.isMovable
                    ]
                    let json = try JSONSerialization.data(withJSONObject: state.merging(extra) { _, new in new })
                    try json.write(to: directory.appendingPathComponent("\(name).ready"), options: .atomic)
                    let done = directory.appendingPathComponent("\(name).done")
                    for _ in 0..<300 {
                        if FileManager.default.fileExists(atPath: done.path) { return }
                        try await Task.sleep(nanoseconds: 100_000_000)
                    }
                    Self.fail("capture timeout")
                }
                @MainActor func toolbar() async throws -> [CGFloat] {
                    let json = try await run("toolbar")
                    let metrics = try JSONDecoder().decode([CGFloat].self, from: Data(json.utf8))
                    guard metrics.count == 4, metrics[2] >= 10, metrics[3] > 40 else { Self.fail("title bounds") }
                    return metrics
                }
                let center = try await toolbar()
                let local = NSPoint(x: center[0], y: web.isFlipped ? center[1] : web.bounds.height - center[1])
                let point = web.convert(local, to: nil)
                guard let view = web.hitTest(web.convert(local, to: web.superview)),
                      view === web || view.isDescendant(of: web) else { Self.fail("toolbar hit") }
                // Send only to this window, without an accessibility or global event injection grant.
                for kind in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
                    if let event = NSEvent.mouseEvent(with: kind, location: point, modifierFlags: [],
                            timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber,
                            context: nil, eventNumber: 1, clickCount: 1, pressure: 1) {
                        window.sendEvent(event)
                    }
                }
                try await Task.sleep(nanoseconds: 900_000_000)
                let method = try await run("check-click")
                let fields = try await run("editor")
                try await shot("-editor", extra: ["click": method, "fields": fields])
                _ = try await run("dismiss")
                window.setContentSize(NSSize(width: 840, height: 680))
                guard try await run("narrow") == "resized" else { Self.fail("resize") }
                try await shot("-narrow", extra: ["toolbar": try await toolbar()])
                window.setContentSize(NSSize(width: 620, height: 550))
                guard try await run("compact") == "compact" else { Self.fail("compact") }
                try await shot("-compact", extra: ["toolbar": try await toolbar()])
                window.setContentSize(NSSize(width: 1230, height: 677))
                window.center()
                try await Task.sleep(nanoseconds: 900_000_000)
                // Take the content image while the original backing surface is active.
                // AppKit may constrain the reopened window to a smaller virtual display.
                let config = WKSnapshotConfiguration()
                config.rect = web.bounds
                config.afterScreenUpdates = true
                let image = try await web.takeSnapshot(configuration: config)
                guard let data = image.tiffRepresentation,
                      let png = NSBitmapImageRep(data: data)?.representation(using: .png, properties: [:])
                else { Self.fail("snapshot") }
                try png.write(to: directory.appendingPathComponent("web-\(theme).png"), options: .atomic)
                window.close()
                guard !window.isVisible else { Self.fail("close") }
                reopen()
                window.setContentSize(NSSize(width: 1230, height: 677))
                window.center()
                try await Task.sleep(nanoseconds: 1_600_000_000)
                guard window.isVisible, web.window === window else { Self.fail("reopen") }
                guard try await run("reopened") == "ready" else { Self.fail("restored content") }
                try await shot("", extra: ["toolbar": try await toolbar(), "resize": true,
                                           "reopen": true, "controls": true])
                NSApp.deactivate()
                try await Task.sleep(nanoseconds: 900_000_000)
                try await shot("-inactive")
                NSApp.terminate(nil)
            } catch {
                let detail = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
                Self.fail(detail ?? error.localizedDescription)
            }
        }
    }
}
