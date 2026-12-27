import Foundation
import WebKit

// WebKit may resolve /var through /private/var. Compare actual files, never URL prefixes.
struct LocalPage {
    let url: URL

    func matches(_ candidate: URL?) -> Bool {
        guard let candidate, candidate.isFileURL, ["", "localhost"].contains(candidate.host ?? ""),
              candidate.query == nil else { return false }
        return candidate.resolvingSymlinksInPath().path == url.resolvingSymlinksInPath().path
    }

    @MainActor func accepts(_ message: WKScriptMessage) -> Bool {
        message.frameInfo.isMainFrame && matches(message.frameInfo.request.url)
    }
}

// Keep the file name and directory entirely native. All reads and writes share one
// queue, including when WebKit restarts while a write is still in flight.
private enum Snapshot {
    static let queue = DispatchQueue(label: "local.parallel.pilot.snapshot", qos: .userInitiated)

    static func access(write text: String?) throws -> Any {
        let manager = FileManager.default
        var folder = try manager.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                     appropriateFor: nil, create: true)
            .appendingPathComponent("LocalCalendar", isDirectory: true)
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try folder.setResourceValues(values)
        let file = folder.appendingPathComponent("snapshot.json")
        if let text {
            let data = Data(text.utf8)
            _ = try JSONSerialization.jsonObject(with: data, options: .fragmentsAllowed)
            try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
            return true
        }
        do {
            return try String(contentsOf: file, encoding: .utf8)
        } catch let error as CocoaError where error.code == .fileReadNoSuchFile {
            return NSNull()
        }
    }
}

@MainActor
final class LocalStore: NSObject, WKScriptMessageHandlerWithReply {
    private let page: LocalPage

    init(page: LocalPage) {
        self.page = page
        super.init()
    }

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard page.accepts(message), let request = message.body as? [String: Any],
              let op = request["op"] as? String else {
            replyHandler(nil, "无法访问本机日程")
            return
        }
        let text = request["value"] as? String
        guard op == "read" || (op == "write" && text != nil) else {
            replyHandler(nil, "日程存储请求无效")
            return
        }
        Snapshot.queue.async {
            do {
                let result = try Snapshot.access(write: op == "write" ? text : nil)
                DispatchQueue.main.async { replyHandler(result, nil) }
            } catch {
                DispatchQueue.main.async {
                    replyHandler(nil, op == "write" ? "无法保存本机日程" : "无法读取本机日程")
                }
            }
        }
    }
}
