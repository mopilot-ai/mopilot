// A view that tells iOS 26 a list slides under it, so the list's own edge effect (blur plus fade) is drawn behind this view's shape.
import ExpoModulesCore
import UIKit

/// The system draws the soft edge only behind views registered as "scroll edge elements" of a scroll view: UIKit takes the shape from the
/// descendants of the view that carries a `UIScrollEdgeElementContainerInteraction`. This view carries one and finds its scroll view by React
/// tag, so the effect follows the view's frame (a header that grows, a composer that opens) with no JS in the loop. A view with no children of
/// its own holds one nearly clear child so the system has a shape to follow. It never takes a touch of its own.
final class MoPilotEdgeView: ExpoView {
  /// The React tag of the list; set again whenever the list's native view changes.
  var scrollTag: Int? { didSet { if scrollTag != oldValue { attachSoon() } } }
  var edgeName: String = "top" { didSet { if edgeName != oldValue { attachSoon() } } }

  /// The shape the system follows when this view has no child that draws something.
  private let shape = UIView()
  private weak var attached: UIScrollView?
  private var interaction: AnyObject?
  private var tries = 0
  /// Whether the edge effect was hidden before this view asked for it, so letting go puts it back as it was.
  private var wasHidden = false

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    shape.backgroundColor = UIColor.black.withAlphaComponent(0.004)
    shape.isUserInteractionEnabled = false
    shape.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    addSubview(shape)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    shape.frame = bounds
    sendSubviewToBack(shape)
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { detach() } else { attachSoon() }
  }

  /// Only a child's own touches count: the shape and this view are never the target.
  override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
    let hit = super.hitTest(point, with: event)
    return (hit === self || hit === shape) ? nil : hit
  }

  private func attachSoon() {
    tries = 0
    DispatchQueue.main.async { [weak self] in self?.attach() }
  }

  /// The scroll view inside the view with the tag (React's own wrapper of a ScrollView or a list holds it a few levels down).
  private func scrollView(in root: UIView) -> UIScrollView? {
    if let scroll = root as? UIScrollView { return scroll }
    for child in root.subviews { if let found = scrollView(in: child) { return found } }
    return nil
  }

  private func attach() {
    #if compiler(>=6.2)
    guard #available(iOS 26.0, *), window != nil else { return }
    guard let tag = scrollTag, let root = appContext?.findView(withTag: tag, ofType: UIView.self), let scroll = scrollView(in: root) else {
      detach()
      // the list may not be mounted yet: look again for about two seconds
      tries += 1
      if scrollTag != nil, tries < 20 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in self?.attach() } }
      return
    }
    let rect: UIRectEdge = edgeName == "bottom" ? .bottom : .top
    if attached === scroll, let current = interaction as? UIScrollEdgeElementContainerInteraction, current.edge == rect { return }
    detach()
    let next = UIScrollEdgeElementContainerInteraction()
    next.scrollView = scroll
    next.edge = rect
    addInteraction(next)
    // a bottom edge has no effect until something asks for one (only a top edge under a bar has one of its own)
    let effect = rect == .bottom ? scroll.bottomEdgeEffect : scroll.topEdgeEffect
    wasHidden = effect.isHidden
    effect.isHidden = false
    effect.style = .soft
    attached = scroll
    interaction = next
    #endif
  }

  private func detach() {
    #if compiler(>=6.2)
    if #available(iOS 26.0, *) {
      if let current = interaction as? UIScrollEdgeElementContainerInteraction {
        removeInteraction(current)
        if let scroll = attached {
          let effect = current.edge == .bottom ? scroll.bottomEdgeEffect : scroll.topEdgeEffect
          effect.style = .automatic
          effect.isHidden = wasHidden
        }
      }
    }
    #endif
    attached = nil
    interaction = nil
  }

  deinit { detach() }
}
