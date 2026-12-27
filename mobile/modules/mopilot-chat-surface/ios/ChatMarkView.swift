// A zero-size mark inside a row: "this row is message <id>", so the surface can find the row's top without JavaScript measuring it.
import ExpoModulesCore
import UIKit

/// Several bubbles may stand for one sent message in turn (outbox, pending, the computer's record) and all carry the same id. The surface looks
/// a mark up by id and reads its place when it lays out, so when one goes and the same id comes in the same commit the pin simply goes on.
final class ChatMarkView: ExpoView {
  /// The message's id (not `id`: React Native maps that to its own `nativeID`).
  var markId = "" {
    didSet {
      guard markId != oldValue, window != nil else { return }
      surface?.remove(mark: self, id: oldValue)
      join()
    }
  }
  private weak var surface: ChatSurfaceView?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    isUserInteractionEnabled = false
    isAccessibilityElement = false
    accessibilityElementsHidden = true
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { leave() } else { join() }
  }

  private func join() {
    var up = superview
    while let view = up, !(view is ChatSurfaceView) { up = view.superview }
    guard let found = up as? ChatSurfaceView, !markId.isEmpty else { return }
    surface = found
    found.add(mark: self, id: markId)
  }

  private func leave() {
    surface?.remove(mark: self, id: markId)
    surface = nil
  }

  override func prepareForRecycle() {
    leave()
    super.prepareForRecycle()
  }
}
