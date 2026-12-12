// The share extension's entry: draws the sheet over the host app and ends the request when it is sent or cancelled.
import SwiftUI
import UIKit

@objc(ShareViewController)
final class ShareViewController: UIViewController {
  override func viewDidLoad() {
    super.viewDidLoad()
    let providers = (extensionContext?.inputItems as? [NSExtensionItem] ?? []).flatMap { $0.attachments ?? [] }
    let model = ShareModel(providers: providers) { [weak self] sent in
      if sent { self?.extensionContext?.completeRequest(returningItems: nil) }
      else { self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled)) }
    }
    let host = UIHostingController(rootView: ShareSheet(model: model))
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
  }
}
