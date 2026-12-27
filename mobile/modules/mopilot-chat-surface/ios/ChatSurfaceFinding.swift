// Finding the chat's list among the surface's scroll views, keeping the status bar tap for it, the marks of the rows, and which touches count as the list's.
import UIKit

extension ChatSurfaceView {
  func add(mark: ChatMarkView, id: String) {
    // a class in a dictionary's default subscript is not stored by a method call: store it by hand
    let table = marks[id] ?? NSHashTable<ChatMarkView>.weakObjects()
    table.add(mark)
    marks[id] = table
    setNeedsLayout()
  }

  func remove(mark: ChatMarkView, id: String) {
    marks[id]?.remove(mark)
    if marks[id]?.count == 0 { marks[id] = nil }
    setNeedsLayout()
  }

  /// The top of a row, in the list's content coordinates; of two marks with one id the higher one counts.
  func rowTop(_ id: String) -> CGFloat? {
    guard let list, let marks = marks[id] else { return nil }
    return ChatMarkChoice.highest(marks.allObjects.filter { $0.window != nil }.map { $0.convert(.zero, to: list).y })
  }

  /// The pinned row's own place, before every commit: when a row over it goes and one as tall comes under it (a turn's end line, as the next message is saved),
  /// the content's size says nothing, and the message stood under the header until something else asked for a layout.
  func lookAtPin() {
    guard case .pinned(let id) = core.mode, let top = rowTop(id), abs(top - seenRowTop) > 0.5 else { return }
    setNeedsLayout()
  }

  /// Where the list's rows stand in its content. They are the children of the one view, as tall as the content, that React Native puts in the scroll view (in a
  /// container of its own); React's tag names a row for as long as it is mounted, and a reused view gets another. A row that is fading is no measure: one that was
  /// taken out stays in the view where it stood until it has faded.
  func rows(of list: UIScrollView) -> [ChatRowShift.Row] {
    rowViews(of: list).map { ChatRowShift.Row(id: $0.tag, top: $0.frame.minY, bottom: $0.frame.maxY) }
  }

  private func rowViews(of list: UIScrollView) -> [UIView] {
    var holder: UIView = list
    while let inner = holder.subviews.first(where: { abs($0.frame.height - list.contentSize.height) < 1 }) { holder = inner }
    return holder === list ? [] : holder.subviews.filter { $0.alpha == 1 }
  }

  /// What stands under a running reply that just grew by a line: a message that waits. It is held where it is seen, or every line would push it down and bring it
  /// back, with its buttons. The empty place at a turn's end holds nothing.
  func viewsUnder(grew: CGFloat) -> [UIView] {
    guard let list, streaming, grew > 0 else { return [] }
    let ids = ChatRowShift.under(from: places, to: rows(of: list), grew: grew)
    return ids.isEmpty ? [] : rowViews(of: list).filter { ids.contains($0.tag) && !$0.subviews.isEmpty }
  }

  /// The list: of the scroll views that are not in the dock, not text views and not sideways scrollers, the biggest one. Looked for again whenever
  /// the one held has left the subtree, because the list may mount after the surface and siblings may be scroll views too.
  static func findList(in view: UIView) -> UIScrollView? {
    var best: UIScrollView?
    func walk(_ node: UIView) {
      for child in node.subviews {
        if child is KeyboardDockView { continue }
        if let scroll = child as? UIScrollView, !(child is UITextView) {
          let wide = scroll.bounds.width > 0 && scroll.contentSize.width > scroll.bounds.width + 1 && scroll.contentSize.height <= scroll.bounds.height + 1
          let area = scroll.bounds.width * scroll.bounds.height
          if !wide, area > (best.map { $0.bounds.width * $0.bounds.height } ?? 0) { best = scroll }
          // a text view or a scroller inside the list is not a candidate; the list's own rows are not searched
          continue
        }
        walk(child)
      }
    }
    walk(view)
    return best
  }

  /// On iPhone the status bar tap scrolls the one scroll view that has `scrollsToTop`; a chat shows many text views and code scrollers whose default is yes.
  func keepStatusBarTapForList() {
    guard !sweepScheduled else { return }
    sweepScheduled = true
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { [weak self] in
      guard let self else { return }
      self.sweepScheduled = false
      // one that has left the chat (its row was unmounted, and React Native may use it on another screen by now) has its tap back
      for scroll in self.swept.allObjects where !scroll.isDescendant(of: self) {
        scroll.scrollsToTop = true
        self.swept.remove(scroll)
      }
      func walk(_ node: UIView) {
        for child in node.subviews {
          if let scroll = child as? UIScrollView {
            if scroll === self.list {
              scroll.scrollsToTop = true
            } else if scroll.scrollsToTop {
              scroll.scrollsToTop = false
              self.swept.add(scroll)
            }
          }
          walk(child)
        }
      }
      if self.list != nil { walk(self) }
    }
  }

  /// Whether a touch at this point (in the surface's coordinates) is a finger on the list: inside its frame and not on anything the dock draws.
  func isOnList(_ point: CGPoint) -> Bool {
    guard let list else { return false }
    let dock = findDock(in: self)
    return ChatTouch.isOnList(point, list: convert(list.bounds, from: list)) { [weak self] at in
      guard let self, let dock else { return false }
      return dock.draws(at: dock.convert(at, from: self))
    }
  }

  func findDock(in view: UIView) -> KeyboardDockView? {
    for child in view.subviews {
      if let dock = child as? KeyboardDockView { return dock }
      if let found = findDock(in: child) { return found }
    }
    return nil
  }
}
