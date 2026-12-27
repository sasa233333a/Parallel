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
        guard args.count == 3, ["--check-first", "--check-restart"].contains(args[1]),
              let id = UUID(uuidString: args[2]) else { return nil }
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("parallel-\(id.uuidString)")
        return Acceptance(directory: directory, dark: args[1] == "--check-restart")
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
                // The content view never intersects the three native buttons.
                guard window.isVisible, window.styleMask.contains(.resizable),
                      !window.styleMask.contains(.fullSizeContentView),
                      window.frame.height > web.bounds.height else { Self.fail("window geometry") }
                for kind in [NSWindow.ButtonType.closeButton, .miniaturizeButton, .zoomButton] {
                    guard let button = window.standardWindowButton(kind), !button.isHidden else {
                        Self.fail("window controls")
                    }
                }
                window.setContentSize(NSSize(width: 820, height: 640))
                guard try await run("narrow") == "resized" else { Self.fail("resize") }
                window.setContentSize(NSSize(width: 1230, height: 740))
                window.center()
                let theme = try await run(dark ? "restart" : "first")
                guard theme == (dark ? "dark" : "light") else { Self.fail("appearance") }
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
                window.setContentSize(NSSize(width: 1230, height: 740))
                window.center()
                try await Task.sleep(nanoseconds: 1_600_000_000)
                guard window.isVisible, web.window === window else { Self.fail("reopen") }
                guard try await run("reopened") == "ready" else { Self.fail("restored content") }
                let state: [String: Any] = [
                    "window": window.windowNumber, "theme": theme, "scale": window.backingScaleFactor,
                    "contentWidth": web.bounds.width, "contentHeight": web.bounds.height,
                    "titleHeight": window.frame.height - web.bounds.height,
                    "resize": true, "reopen": true, "controls": true
                ]
                let json = try JSONSerialization.data(withJSONObject: state)
                try json.write(to: directory.appendingPathComponent("\(theme).ready"), options: .atomic)
                let done = directory.appendingPathComponent("\(theme).done")
                for _ in 0..<150 {
                    if FileManager.default.fileExists(atPath: done.path) {
                        NSApp.terminate(nil)
                        return
                    }
                    try await Task.sleep(nanoseconds: 100_000_000)
                }
                Self.fail("capture timeout")
            } catch {
                let detail = (error as NSError).userInfo["WKJavaScriptExceptionMessage"] as? String
                Self.fail(detail ?? error.localizedDescription)
            }
        }
    }
}
