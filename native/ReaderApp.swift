import SwiftUI
import WebKit

#if os(macOS)
import AppKit
import UniformTypeIdentifiers
#else
import UIKit
#endif

@main
struct ReaderApp: App {
    var body: some Scene {
        #if os(macOS)
        WindowGroup("Читай быстрее") {
            ReaderWindow().frame(minWidth: 500, minHeight: 500)
        }
        .defaultSize(width: 1100, height: 820)
        #else
        WindowGroup {
            ReaderView().ignoresSafeArea(edges: .bottom)
        }
        #endif
    }
}

@MainActor
final class ReaderActions: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private let document = Bundle.main.url(forResource: "reader", withExtension: "html")!

    func makeWebView() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "readerCopy")
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        #if os(macOS)
        view.uiDelegate = self
        #endif
        view.loadFileURL(document, allowingReadAccessTo: document)
        return view
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        let url = action.request.url?.standardizedFileURL
        decisionHandler(url == document.standardizedFileURL ? .allow : .cancel)
    }

    func userContentController(_ controller: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == "readerCopy", message.frameInfo.isMainFrame,
              let url = Bundle.main.url(forResource: "safari-shortcut", withExtension: "txt"),
              let text = try? String(contentsOf: url, encoding: .utf8) else { return }
        #if os(macOS)
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(text, forType: .string)
        #else
        UIPasteboard.general.string = text
        #endif
    }

    #if os(macOS)
    private weak var readyView: WKWebView?
    private var pendingPDF: URL?

    func openPDF(_ url: URL) {
        guard url.isFileURL else { return }
        pendingPDF = url
        requestPendingPDF()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        readyView = webView
        requestPendingPDF()
    }

    private func requestPendingPDF() {
        guard let url = pendingPDF, let view = readyView else { return }
        // Use the same file input as a manual import. WebKit grants access to this file only.
        view.evaluateJavaScript("document.getElementById('pdf-file').showPicker()") { [weak self] _, error in
            guard error != nil, self?.pendingPDF == url else { return }
            self?.pendingPDF = nil
            let alert = NSAlert()
            alert.messageText = "Не удалось открыть «\(url.lastPathComponent)»"
            alert.informativeText = "Нажмите «Открыть PDF» в читалке и выберите файл."
            if let window = view.window { alert.beginSheetModal(for: window) }
            else { alert.runModal() }
        }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
        if frame.isMainFrame, let selected = pendingPDF {
            pendingPDF = nil
            completionHandler([selected])
            return
        }
        let panel = NSOpenPanel()
        panel.allowedContentTypes = [.pdf]
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = false
        let finish: (NSApplication.ModalResponse) -> Void = { result in
            completionHandler(result == .OK ? panel.urls : nil)
        }
        if let window = webView.window {
            panel.beginSheetModal(for: window, completionHandler: finish)
        } else {
            panel.begin(completionHandler: finish)
        }
    }
    #endif
}

#if os(macOS)
struct ReaderWindow: View {
    @StateObject private var actions = ReaderActions()

    var body: some View {
        ReaderView(actions: actions).onOpenURL(perform: actions.openPDF)
    }
}

struct ReaderView: NSViewRepresentable {
    let actions: ReaderActions
    func makeNSView(context: Context) -> WKWebView { actions.makeWebView() }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
#else
struct ReaderView: UIViewRepresentable {
    func makeCoordinator() -> ReaderActions { ReaderActions() }
    func makeUIView(context: Context) -> WKWebView { context.coordinator.makeWebView() }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
#endif
