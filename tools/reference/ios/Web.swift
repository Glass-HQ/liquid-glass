import UIKit
import WebKit

/// A web page of ours, so that WebKit gets the same touches as Apple's controls do:
/// URL is its address, SETUP runs in it before the touches and RESULT after them.
final class Web: UIViewController {
  private var page: WKWebView { view as! WKWebView }

  override func loadView() {
    let page = WKWebView()
    page.isInspectable = true
    // So that a place in the page is the same place on the screen.
    page.scrollView.contentInsetAdjustmentBehavior = .never
    page.load(URLRequest(url: URL(string: option("URL", ""))!))
    view = page
  }

  func settle() async {
    while page.isLoading { try? await Task.sleep(for: .milliseconds(50)) }
    try? await Task.sleep(for: .seconds(2))
    _ = await run("SETUP")
  }

  func run(_ key: String) async -> String {
    do {
      let value = try await page.callAsyncJavaScript(option(key, ""), contentWorld: .page)
      return value.map { "\($0)" } ?? ""
    } catch { return "\(error)" }
  }
}
