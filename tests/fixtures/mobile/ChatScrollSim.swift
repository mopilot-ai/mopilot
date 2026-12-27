// A model of one chat list for the scroll driver: the core, a geometry of 800 under a 100 header, and one method per thing that can happen, each returning "offset room mode move".
import CoreGraphics
import Foundation

/// A list 800 high under a header 100 high, with a dock 80 high and the gap of 16: B = 96, so the real end of C is C - 704 (never under -100).
final class Sim {
  var core = ChatScroll()
  var g = ChatScroll.Geometry(content: 0, view: 800, top: 100, obscured: 80, offset: -100)
  var jumps: [CGFloat] = []
  var last = ChatScroll.Answer(insetTop: 0, insetBottom: 0, offset: nil, move: .none, jumpFirst: nil)

  var modeName: String {
    switch core.mode {
    case .end: return "end"
    case .pinned(let id): return "pin:\(id)"
    case .free: return "free"
    }
  }

  @discardableResult
  func send(_ event: ChatScroll.Event) -> String {
    let answer = core.apply(event, g)
    last = answer
    if let first = answer.jumpFirst { jumps.append(first) }
    if let offset = answer.offset { g.offset = offset }
    return "\(Int(g.offset.rounded())) r\(Int(core.room.rounded())) \(modeName) \(answer.move)"
  }

  var inset: CGFloat { g.bottom + core.room }
  var status: ChatScroll.Status { core.status(g, gliding: false) }
  /// Where a glide of ours would head now ("nil": none may run).
  var target: String { core.glideTarget(g).map { "\(Int($0.rounded()))" } ?? "nil" }
  /// The insets the last answer asks for, as "top bottom".
  var insets: String { "\(Int(last.insetTop.rounded())) \(Int(last.insetBottom.rounded()))" }
  /// Whether UIKit can hold the offset with the last answer's insets: its limit is the content plus the bottom inset minus the view, never above the top.
  var reachable: Bool { g.offset <= max(-g.top, g.content + last.insetBottom - g.view) + 0.01 }

  func open(_ content: CGFloat) -> String { g.content = content; g.offset = -100; return send(.newChat) }
  func content(_ c: CGFloat) -> String { g.content = c; return send(.content) }
  func dock(_ o: CGFloat) -> String { g.obscured = o; return send(.dock) }
  /// The content gets shorter as UIKit does it: the offset is held back to it first, with the blank as it was. The view tells the core so only where the list keeps its place.
  func shrink(_ c: CGFloat) -> String {
    let place = g.offset
    g.content = c
    g.offset = min(place, max(-g.top, c + last.insetBottom - g.view))
    g.cut = core.holdsPlace ? place - g.offset : 0
    defer { g.cut = 0 }
    return send(.content)
  }
  /// The same in the layout that also changes the header's height: the view measures what was cut, then tells the core of the header, then of the content.
  func shrink(_ c: CGFloat, header: CGFloat) -> [String] {
    let place = g.offset, from = g.top
    g.content = c
    g.offset = min(place, max(-g.top, c + last.insetBottom - g.view))
    let cut = core.holdsPlace ? place - g.offset : 0
    g.top = header
    let first = send(.topChanged(from: from))
    g.cut = cut
    defer { g.cut = 0 }
    return [first, send(.content)]
  }
  func down() -> String { send(.fingerDown) }
  func drag(to y: CGFloat) -> String { g.offset = y; send(.dragBegan); return send(.userMoved) }
  func move(to y: CGFloat) -> String { g.offset = y; return send(.userMoved) }
  func up() -> String { send(.settled) }
  /// Words of a row are held and let go again: the place is the reader's from then on, with the blank as it is.
  func own() -> String {
    _ = down()
    g.selecting = true
    defer { g.selecting = false }
    return up()
  }
  func other(to y: CGFloat) -> String { g.offset = y; return send(.movedElsewhere) }
  func pin(_ id: String, top: CGFloat) -> String { send(.pin(id: id, rowTop: top)) }
  func toEnd() -> String { send(.toEnd) }
  func scrollTo(_ y: CGFloat) -> String { send(.scrollTo(y)) }
  func pinLost() -> String { send(.pinLost) }
  func resize(_ v: CGFloat) -> String { g.view = v; return send(.resized) }
  func row(_ top: CGFloat) -> String { send(.rowMoved(top)) }
  func rested() -> String { send(.rested) }
  func top(_ t: CGFloat) -> String { let old = g.top; g.top = t; return send(.topChanged(from: old)) }
}

/// A chat of `c` high already open and following.
func chat(_ c: CGFloat, streaming: Bool = false) -> Sim {
  let s = Sim()
  s.g.streaming = streaming
  _ = s.open(c)
  return s
}
