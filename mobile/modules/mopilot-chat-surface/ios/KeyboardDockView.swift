// Everything that rides on the keyboard (composer, running line, jump disc), lifted by its own transform inside the keyboard's own animation.
import ExpoModulesCore
import UIKit

/// It moves by `transform` only (Fabric sets center and bounds and leaves an unset transform alone), so no layout, no Yoga and no JavaScript
/// run while the keyboard slides. It tells its surface how much of the bottom it covers inside that same animation block, so the list's
/// offset rides the same curve, frame for frame.
final class KeyboardDockView: ExpoView {
  /// Which keyboards lift it (`focus`: only for a field inside; `always`: for any keyboard that covers it, a dock whose field is elsewhere).
  var scope = DockScope.focus
  private var lift: CGFloat = 0
  private var seenHeight: CGFloat = 0
  private weak var surface: ChatSurfaceView?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    NotificationCenter.default.addObserver(self, selector: #selector(keyboardHidden(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
  }

  deinit { NotificationCenter.default.removeObserver(self) }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    var up = superview
    while let view = up, !(view is ChatSurfaceView) { up = view.superview }
    surface = window == nil ? nil : up as? ChatSurfaceView
    seenHeight = -1
    setNeedsLayout()
  }

  override func prepareForRecycle() {
    transform = .identity
    lift = 0
    scope = .focus
    surface = nil
    super.prepareForRecycle()
  }

  /// A line typed, a queue caption or the running line changed the dock's height: the surface hears it at once.
  override func layoutSubviews() {
    super.layoutSubviews()
    guard bounds.height != seenHeight else { return }
    seenHeight = bounds.height
    surface?.dockChanged(obscured: bounds.height + lift, keyboard: false)
  }

  @objc private func keyboardChanged(_ note: Notification) {
    guard let window, let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
    // another app's or another scene's keyboard also posts this
    if let local = note.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? Bool, !local { return }
    // by default only when the field being typed in is ours (or the surface's): a field in a sheet above lifts its own sheet
    let inside = (UIResponder.firstResponder as? UIView)?.isDescendant(of: surface ?? self) ?? false
    guard scope.lifts(responderInside: inside) else { return }
    // the end frame is in screen coordinates; the window may not sit at the screen's origin (Stage Manager, an iPhone app on iPad)
    let frame = window.convert(end, from: window.screen.coordinateSpace)
    // with "Prefer Cross-Fade Transitions" the end frame can have no height, and an undocked or floating keyboard does not reach the window's bottom: then it is not covering the dock
    let docked = end.height > 0 && frame.maxY >= window.bounds.maxY - 1
    let top = docked ? frame.minY : window.bounds.maxY
    move(to: overlap(top, in: window), note)
  }

  @objc private func keyboardHidden(_ note: Notification) { move(to: 0, note) }

  /// Whether the dock or anything it draws is under this point (in the dock's own coordinates), also outside its rect: the jump disc and a menu above the composer
  /// overflow it, and React Native's hit test finds them (it also leaves out what is `pointerEvents` none, such as the fade).
  func draws(at point: CGPoint) -> Bool { hitTest(point, with: nil) != nil }

  /// How far the keyboard's end frame covers the dock's resting bottom edge, in window coordinates. `center` and `bounds` are not touched by the transform.
  private func overlap(_ keyboardTop: CGFloat, in window: UIWindow) -> CGFloat {
    guard let parent = superview else { return 0 }
    let restingBottom = parent.convert(CGPoint(x: 0, y: center.y + bounds.height / 2), to: window).y
    return max(0, restingBottom - keyboardTop)
  }

  private func move(to value: CGFloat, _ note: Notification) {
    guard value != lift else { return }
    lift = value
    let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? 0.25
    let curve = note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? Int ?? 7
    let change = {
      self.transform = CGAffineTransform(translationX: 0, y: -value)
      self.surface?.dockChanged(obscured: self.bounds.height + value, keyboard: true)
    }
    guard duration > 0 else {
      // the candidate bar and other changes that come with no animation: at once
      UIView.performWithoutAnimation(change)
      return
    }
    // the keyboard's own curve (the notification's curve number shifted into the options), so the dock and the keyboard are never apart
    let options: UIView.AnimationOptions = [UIView.AnimationOptions(rawValue: UInt(curve) << 16), .beginFromCurrentState, .allowUserInteraction]
    UIView.animate(withDuration: duration, delay: 0, options: options, animations: change)
  }
}

extension UIResponder {
  private static weak var found: UIResponder?

  /// The first responder of the app, by asking the system to send an action to it.
  static var firstResponder: UIResponder? {
    found = nil
    UIApplication.shared.sendAction(#selector(grabFirstResponder), to: nil, from: nil, for: nil)
    return found
  }

  @objc func grabFirstResponder() { UIResponder.found = self }
}
