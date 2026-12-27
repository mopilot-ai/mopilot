// The small UIKit helpers of the chat surface: the display link of a glide, the delegate that hears drags, and the touch recognizer that only watches.
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// A glide's display link (up to 120 Hz). It calls back with the time since the last frame and holds the velocity the offset has.
final class Glide {
  var velocity: CGFloat = 0
  /// Where the spring is, unrounded: UIKit rounds the offset to a device pixel, so reading it back would lose steps under a third of a point and the glide would never arrive.
  var position: CGFloat?
  private var link: CADisplayLink?
  /// nil until the first frame: the link's timestamp is 0 until then, so there is no earlier frame to measure from.
  private var last: CFTimeInterval?
  private let onFrame: (CGFloat) -> Void

  /// The display link keeps its target alive, so the target is a go-between that only points back.
  private final class Proxy: NSObject {
    weak var owner: Glide?
    @objc func fire(_ link: CADisplayLink) { owner?.fire(link) }
  }

  init(onFrame: @escaping (CGFloat) -> Void) {
    self.onFrame = onFrame
    let proxy = Proxy()
    proxy.owner = self
    let link = CADisplayLink(target: proxy, selector: #selector(Proxy.fire(_:)))
    link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
    link.add(to: .main, forMode: .common)
    self.link = link
  }

  private func fire(_ link: CADisplayLink) {
    // a slow frame is a longer step of the same motion (the spring is exact), but not an unbounded one; the first frame covers one frame of the display
    let dt = ChatSpring.frameTime(timestamp: link.timestamp, last: last, nominal: link.targetTimestamp - link.timestamp)
    last = link.timestamp
    onFrame(dt)
  }

  func stop() {
    link?.invalidate()
    link = nil
  }

  deinit { stop() }
}

/// React Native's scroll view component fans its delegate's calls out to listeners like this one: the moments of a drag that the offset alone does not tell.
final class ScrollEdges: NSObject, UIScrollViewDelegate {
  var began: (() -> Void)?
  var ended: ((Bool) -> Void)?
  var decelerated: (() -> Void)?
  var scrolledToTop: (() -> Void)?

  func scrollViewWillBeginDragging(_ scrollView: UIScrollView) { began?() }
  func scrollViewDidEndDragging(_ scrollView: UIScrollView, willDecelerate decelerate: Bool) { ended?(decelerate) }
  func scrollViewDidEndDecelerating(_ scrollView: UIScrollView) { decelerated?() }
  func scrollViewDidScrollToTop(_ scrollView: UIScrollView) { scrolledToTop?() }
}

/// Tells that a finger is down and that all fingers are up, and nothing else: it never recognizes, never cancels or delays a touch, and lets every other recognizer work beside it.
final class ContactRecognizer: UIGestureRecognizer, UIGestureRecognizerDelegate {
  var down: (() -> Void)?
  var up: (() -> Void)?
  /// Whether a touch at this point (in the recognizer's view) is a finger on the list; the dock's touches are not.
  var onList: ((CGPoint) -> Bool)?
  private var fingers = Set<UITouch>()
  /// Whether a finger is on the list now, asked of the touches themselves. The scroll view's own `isTracking` cannot say: it turns false when a selection or a menu
  /// takes the finger over.
  var isDown: Bool { fingers.contains { $0.phase != .ended && $0.phase != .cancelled } }

  init() {
    super.init(target: nil, action: nil)
    cancelsTouchesInView = false
    delaysTouchesBegan = false
    delaysTouchesEnded = false
    delegate = self
  }

  override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
    if fingers.isEmpty { down?() }
    fingers.formUnion(touches)
    // never leaves .possible while a finger is down: a recognizer that began would take part in UIKit's exclusive recognition
  }

  override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {}

  override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches) }
  override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lift(touches) }

  private func lift(_ touches: Set<UITouch>) {
    fingers.subtract(touches)
    guard fingers.isEmpty else { return }
    // failing (not ending) is the way out of .possible that no other recognizer waits for
    state = .failed
    up?()
  }

  override func reset() { fingers = [] }

  func gestureRecognizer(_ g: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
    guard let view else { return true }
    return onList?(touch.location(in: view)) ?? true
  }
  func gestureRecognizer(_ g: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
  func gestureRecognizer(_ g: UIGestureRecognizer, shouldBeRequiredToFailBy other: UIGestureRecognizer) -> Bool { false }
  func gestureRecognizer(_ g: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool { false }
}

/// Calls back at the end of every turn of the main run loop, just before Core Animation commits what the turn changed: what is laid out then is seen in the same frame.
final class BeforeCommit {
  /// Core Animation's own observer is at 2,000,000.
  private static let order = 1_999_000
  private var observer: CFRunLoopObserver?

  init(_ work: @escaping () -> Void) {
    observer = CFRunLoopObserverCreateWithHandler(nil, CFRunLoopActivity.beforeWaiting.rawValue, true, Self.order) { _, _ in work() }
    CFRunLoopAddObserver(CFRunLoopGetMain(), observer, .commonModes)
  }

  deinit { CFRunLoopRemoveObserver(CFRunLoopGetMain(), observer, .commonModes) }
}

extension UIScrollView {
  /// Words of a row are selected (their text view is the first responder and holds a selection).
  var wordsSelected: Bool {
    guard let text = UIResponder.firstResponder as? UIView & UITextInput, text.isDescendant(of: self) else { return false }
    return text.selectedTextRange.map { !$0.isEmpty } ?? false
  }
}

extension Array {
  /// Takes everything out, in order.
  mutating func drain() -> [Element] {
    defer { removeAll() }
    return self
  }
}
