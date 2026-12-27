import UIKit
import WebKit

// A separate content world observes the page's theme without exposing a general
// native command handler. Keep the system appearance available to matchMedia.
@MainActor
private final class ThemeObserver: NSObject, WKScriptMessageHandler {
    weak var controller: CalendarController?

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard let controller, controller.page?.accepts(message) == true else { return }
        switch message.body as? String {
        case "light": controller.barStyle = .darkContent
        case "dark": controller.barStyle = .lightContent
        default: controller.barStyle = .default
        }
    }
}

final class CalendarController: UIViewController, WKNavigationDelegate {
    fileprivate let page = Bundle.main.url(forResource: "index", withExtension: "html",
                                          subdirectory: "Web").map { LocalPage(url: $0) }
    fileprivate var barStyle = UIStatusBarStyle.default {
        didSet { setNeedsStatusBarAppearanceUpdate() }
    }
    override var preferredStatusBarStyle: UIStatusBarStyle { barStyle }

    private var webView: WKWebView?
    private var keyboardHeight: CGFloat = 0
    private let retry = UIButton(type: .system)

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        retry.setTitle("无法打开本机日程，轻点重试", for: .normal)
        retry.titleLabel?.font = .preferredFont(forTextStyle: .body)
        retry.titleLabel?.adjustsFontForContentSizeCategory = true
        retry.titleLabel?.numberOfLines = 0
        retry.addTarget(self, action: #selector(start), for: .touchUpInside)
        retry.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(retry)
        NSLayoutConstraint.activate([
            retry.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            retry.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            retry.widthAnchor.constraint(lessThanOrEqualTo: view.safeAreaLayoutGuide.widthAnchor, constant: -32),
            retry.heightAnchor.constraint(greaterThanOrEqualToConstant: 44)
        ])
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) {
            (controller: CalendarController, _: UITraitCollection) in
            controller.updateMetrics()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)),
                                               name: UIResponder.keyboardWillChangeFrameNotification,
                                               object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardSettled),
                                               name: UIResponder.keyboardDidShowNotification,
                                               object: nil)
        start()
    }

    @objc private func start() {
        guard let page else { return }
        retry.isHidden = true
        // The navigation delegate sees documents, not every subresource. Install
        // the network block before the first load, even when the device is online.
        let rules = """
        [
          {"trigger":{"url-filter":"^https?:"},"action":{"type":"block"}},
          {"trigger":{"url-filter":"^wss?:"},"action":{"type":"block"}},
          {"trigger":{"url-filter":"^ftp:"},"action":{"type":"block"}}
        ]
        """
        WKContentRuleListStore.default().compileContentRuleList(
            forIdentifier: "LocalOnly", encodedContentRuleList: rules
        ) { [weak self] list, _ in
            guard let self else { return }
            guard let list else {
                self.retry.isHidden = false
                return
            }
            self.open(page, rules: list)
        }
    }

    private func open(_ page: LocalPage, rules: WKContentRuleList) {
        let configuration = WKWebViewConfiguration()
        let content = configuration.userContentController
        content.add(rules)
        content.addScriptMessageHandler(LocalStore(page: page), contentWorld: .page, name: "storage")
        let observer = ThemeObserver()
        observer.controller = self
        content.add(observer, contentWorld: .defaultClient, name: "appearance")
        let script = """
        (() => {
          function observe() {
            const root = document.documentElement;
            \(metrics)
            const notify = () => window.webkit.messageHandlers.appearance.postMessage(root.dataset.theme || 'system');
            new MutationObserver(notify).observe(root, {attributes:true, attributeFilter:['data-theme']});
            notify();
          }
          if (document.documentElement) observe();
          else document.addEventListener('DOMContentLoaded', observe, {once:true});
        })();
        """
        content.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart,
                                          forMainFrameOnly: true, in: .defaultClient))
        let browser = WKWebView(frame: view.bounds, configuration: configuration)
        browser.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        browser.navigationDelegate = self
        browser.allowsLinkPreview = false
        browser.isOpaque = false
        browser.backgroundColor = .systemBackground
        browser.scrollView.contentInsetAdjustmentBehavior = .never
        browser.scrollView.bounces = false
        browser.scrollView.keyboardDismissMode = .interactive
        view.addSubview(browser)
        webView = browser
        browser.loadFileURL(page.url, allowingReadAccessTo: page.url.deletingLastPathComponent())
    }

    private var metrics: String {
        let scale = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traitCollection).pointSize / 17
        return """
        root.style.setProperty('--ios-scale', '\(scale)');
        root.style.setProperty('--ios-keyboard', '\(keyboardHeight)px');
        root.toggleAttribute('data-keyboard', \(keyboardHeight > 0 ? "true" : "false"));
        """
    }

    private func updateMetrics() {
        let script = "(() => { const root = document.documentElement; if (root) { \(metrics) } })();"
        webView?.evaluateJavaScript(script, completionHandler: nil)
    }

    @objc private func keyboardChanged(_ notification: Notification) {
        guard let screen = view.window?.screen,
              let rect = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        let overlap = view.bounds.intersection(view.convert(rect, from: screen.coordinateSpace))
        // A floating iPad keyboard should not shrink an entire split-view column.
        keyboardHeight = !overlap.isNull && overlap.maxY == view.bounds.maxY && overlap.width >= view.bounds.width - 1
            ? overlap.height : 0
        updateMetrics()
    }

    @objc private func keyboardSettled() {
        // WebKit can pan its outer scroll view to the original field position
        // while our inner sheet has already reflowed above the keyboard.
        guard let browser = webView, keyboardHeight > 0 else { return }
        browser.scrollView.setContentOffset(.zero, animated: false)
        browser.evaluateJavaScript("""
        (() => {
        const focused = document.activeElement;
        if (focused?.closest('.sheet-body, .journal')) {
          focused.scrollIntoView({block:'nearest', inline:'nearest', behavior:'instant'});
        }
        })();
        """, completionHandler: nil)
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard action.targetFrame?.isMainFrame == true, page?.matches(action.request.url) == true else {
            return .cancel
        }
        return .allow
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        updateMetrics()
        #if targetEnvironment(simulator) && CALENDAR_CHECKS
        SimulatorChecks(browser: webView).start()
        #endif
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard let page, webView === self.webView else { return }
        webView.loadFileURL(page.url, allowingReadAccessTo: page.url.deletingLastPathComponent())
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        showRetry(for: webView, error: error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        showRetry(for: webView, error: error)
    }

    private func showRetry(for browser: WKWebView, error: Error) {
        guard browser === webView, (error as NSError).code != NSURLErrorCancelled else { return }
        browser.removeFromSuperview()
        webView = nil
        barStyle = .default
        retry.isHidden = false
    }
}
