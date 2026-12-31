import SwiftUI
import WebKit

/// The website's spam check (Cloudflare Turnstile), which only runs in a web view.
/// It stays out of sight unless it needs the person to do something.
struct SpamCheck: View {
    let siteKey: String
    /// The check only accepts the site's own origin.
    let baseURL: URL
    let onToken: (String?) -> Void
    let onFailure: () -> Void

    @State private var isInteractive = false
    @State private var hasAnswered = false

    var body: some View {
        SpamCheckWebView(siteKey: siteKey, baseURL: baseURL) { message in
            if case .interactive = message {} else { hasAnswered = true }
            switch message {
            case .token(let token): onToken(token)
            case .expired: onToken(nil)
            case .failed: onFailure()
            case .interactive(let shown): isInteractive = shown
            }
        }
        .frame(height: isInteractive ? 72 : 1)
        .accessibilityHidden(!isInteractive)
        .task {
            // The website gives up after as long. A challenge someone is working through gets all the time it needs.
            try? await Task.sleep(for: .seconds(20))
            if !Task.isCancelled, !hasAnswered, !isInteractive { onFailure() }
        }
    }
}

nonisolated enum SpamCheckMessage: Equatable {
    case token(String)
    case expired
    case failed
    case interactive(Bool)

    init?(_ body: Any) {
        guard let body = body as? [String: Any], let type = body["type"] as? String else { return nil }
        switch type {
        case "token":
            guard let token = body["value"] as? String else { return nil }
            self = .token(token)
        case "expired": self = .expired
        case "failed": self = .failed
        case "before-interactive": self = .interactive(true)
        case "after-interactive": self = .interactive(false)
        default: return nil
        }
    }

    /// The action matches `TURNSTILE_ACTION` on the server, which refuses tokens made for anything else.
    static func page(siteKey: String) -> String {
        let key = siteKey.filter { $0.isLetter || $0.isNumber || $0 == "_" || $0 == "-" }
        return """
            <!doctype html>
            <meta name="viewport" content="width=device-width, initial-scale=1">
            <meta name="color-scheme" content="light dark">
            <body style="margin:0;background:transparent;text-align:center">
            <div id="check"></div>
            <script>
            const post = (type, value) => window.webkit.messageHandlers.spamCheck.postMessage({ type, value });
            function ready() {
              turnstile.render("#check", {
                sitekey: "\(key)",
                action: "sign-in",
                appearance: "interaction-only",
                callback: (token) => post("token", token),
                "expired-callback": () => post("expired"),
                "error-callback": () => post("failed"),
                "unsupported-callback": () => post("failed"),
                "before-interactive-callback": () => post("before-interactive"),
                "after-interactive-callback": () => post("after-interactive"),
              });
            }
            </script>
            <script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=ready" onerror="post('failed')"></script>
            """
    }
}

private struct SpamCheckWebView: UIViewRepresentable {
    let siteKey: String
    let baseURL: URL
    let onMessage: (SpamCheckMessage) -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onMessage: onMessage) }

    func makeUIView(context: Context) -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(context.coordinator, name: "spamCheck")
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = context.coordinator
        view.isOpaque = false
        view.backgroundColor = .clear
        view.scrollView.backgroundColor = .clear
        view.scrollView.isScrollEnabled = false
        view.loadHTMLString(SpamCheckMessage.page(siteKey: siteKey), baseURL: baseURL)
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {
        context.coordinator.onMessage = onMessage
    }

    static func dismantleUIView(_ view: WKWebView, coordinator: Coordinator) {
        view.configuration.userContentController.removeScriptMessageHandler(forName: "spamCheck")
    }

    final class Coordinator: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
        var onMessage: (SpamCheckMessage) -> Void

        init(onMessage: @escaping (SpamCheckMessage) -> Void) {
            self.onMessage = onMessage
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            if let message = SpamCheckMessage(message.body) { onMessage(message) }
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            onMessage(.failed)
        }
    }
}
