// The menu of something held (a message, a code block, a link): the system's own, opening beside what the finger is on. An action sheet stood in the middle of the screen.
import UIKit

/// A button nobody sees, beside what is held; the menu is its own, opened by us, and it goes with the menu.
final class HeldMenu: UIButton {
  struct Item {
    let title: String
    let icon: String?
  }

  private var ended: ((Int) -> Void)?

  /// Opens the menu beside the view with this `tag` (React Native gives each of its views one), over whatever is in front. It stands beside the line of text under the
  /// `finger` (points of what is in front) where there is no such view, and on a view that takes half of the screen. `floor` is the top of the keyboard in the window,
  /// 0 without one. `ended` gets the place of the choice, -1 for none. False: this iOS cannot open a button's menu by itself, and nothing was shown.
  static func open(
    beside tag: Int, finger: CGPoint, floor: CGFloat, title: String, items: [Item], ended: @escaping (Int) -> Void
  ) -> Bool {
    guard #available(iOS 17.4, *), let front = inFront(), let window = front.window else { return false }
    // all of the window, in the terms of what is in front: over a sheet a menu may stand past the sheet's edge
    var room = front.convert(window.bounds.inset(by: window.safeAreaInsets), from: window)
    if floor > 0 { room.size.height = min(room.maxY, front.convert(CGPoint(x: 0, y: floor), from: nil).y) - room.minY }
    room = room.insetBy(dx: 0, dy: 8)  // as near as the system lets a menu come to an edge or to the keyboard
    var held = CGRect(x: finger.x - 1, y: finger.y - 14, width: 2, height: 28)
    if tag > 0, let view = front.viewWithTag(tag) {
      let whole = view.convert(view.bounds, to: front)
      if whole.height < front.bounds.height / 2 { held = whole }
    }
    let middle = front.convert(CGPoint(x: 0, y: window.bounds.midY), from: nil).y
    let button = HeldMenu(frame: stand(held, room, middle: middle, height: tall(title, items.map(\.title), front.traitCollection, window.bounds.width)))
    button.ended = ended
    button.isAccessibilityElement = false
    button.showsMenuAsPrimaryAction = true
    button.preferredMenuElementOrder = .fixed
    button.menu = UIMenu(title: title, children: items.enumerated().map { place, item in
      UIAction(title: item.title, image: item.icon.flatMap { UIImage(systemName: $0) }) { [weak button] _ in button?.end(place) }
    })
    front.addSubview(button)
    button.performPrimaryAction()
    return true
  }

  /// The line a menu of `height` grows from, so that it stands beside what is held and not on it. The system opens a menu down from a line in the upper half of the window
  /// and up from one in the lower half, whether it has room there or not. So the line is right under what is held in the upper half and right over what is held in the
  /// lower half; for what lies across the `middle`, or has no room on that side, it is the far edge of the menu's place. With room on neither side the menu is on it.
  static func stand(_ held: CGRect, _ room: CGRect, middle: CGFloat, height: CGFloat) -> CGRect {
    let gap: CGFloat = 6
    let under = max(held.maxY + gap, room.minY)
    let over = min(held.minY - gap, room.maxY) - 1
    let below = under + height <= room.maxY
    let above = over - height >= room.minY
    let line = { (y: CGFloat) in CGRect(x: held.minX, y: y, width: held.width, height: 1) }
    if below, under + 1 <= middle { return line(under) }
    if above, over >= middle { return line(over) }
    if below { return line(under + height) }
    if above { return line(over - height) }
    let on = held.intersection(room)
    return on.isNull ? CGRect(x: room.midX, y: room.midY, width: 1, height: 1) : on
  }

  /// How tall the system draws a menu, not less but for a point or two: a row is the lines of its label and a little over one line more, and the lines of the title come
  /// on top (measured on iOS 27 in eight text sizes). A menu is 250 points wide; in the accessibility sizes it is as wide as the `window` but for a margin.
  static func tall(_ title: String, _ labels: [String], _ traits: UITraitCollection, _ window: CGFloat) -> CGFloat {
    let wide = traits.preferredContentSizeCategory.isAccessibilityCategory ? window - 88 : nil
    let lines = { (words: String, style: UIFont.TextStyle, width: CGFloat) -> CGFloat in
      let room = CGSize(width: wide ?? width, height: .greatestFiniteMagnitude)
      let font = UIFont.preferredFont(forTextStyle: style, compatibleWith: traits)
      return ceil((words as NSString).boundingRect(with: room, options: .usesLineFragmentOrigin, attributes: [.font: font], context: nil).height)
    }
    let more = UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits).lineHeight * 1.1
    let rows = labels.reduce(20) { $0 + more + lines($1, .body, 144) }
    return title.isEmpty ? rows : rows + 22 + lines(title, .subheadline, 214)
  }

  /// What a touch reaches now: the page, or the sheet over it.
  private static func inFront() -> UIView? {
    let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
    let window = scenes.first { $0.activationState == .foregroundActive }?.windows.first { $0.isKeyWindow }
    var front = window?.rootViewController
    while let over = front?.presentedViewController, !over.isBeingDismissed { front = over }
    return front?.view
  }

  private func end(_ place: Int) {
    let tell = ended
    ended = nil
    tell?(place)
  }

  // the choice may be told before the menu has gone or after: the button waits for both
  override func contextMenuInteraction(
    _ interaction: UIContextMenuInteraction, willEndFor configuration: UIContextMenuConfiguration, animator: UIContextMenuInteractionAnimating?
  ) {
    super.contextMenuInteraction(interaction, willEndFor: configuration, animator: animator)
    let gone = { [self] in
      DispatchQueue.main.async {
        self.end(-1)
        self.removeFromSuperview()
      }
    }
    if let animator { animator.addCompletion(gone) } else { gone() }
  }
}
