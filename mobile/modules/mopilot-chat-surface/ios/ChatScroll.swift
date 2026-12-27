// The chat scroll's decisions as a pure value type: an event and the geometry in, the new insets, offset and way of moving out. No views, no clocks.
import CoreGraphics
import Foundation

/// What the chat's list does when something happens. Section 5 of the design is the table below, one function per row, one `case` per column
/// (end, pinned, free), so a change to a rule is a change to one line. Names: C content height, V view height, T top inset, B = obscured + gap,
/// y offset. `realEnd` is where the last row stands just above the dock; `room` is the blank kept under a sent message so it can reach the top.
struct ChatScroll {
  enum Mode: Equatable {
    /// Following: the last line stays in sight.
    case end
    /// A sent message stands at the top (the id is its mark) and the reply grows under it.
    case pinned(String)
    /// The reader's own place: nothing moves it but them.
    case free
  }

  /// How an offset is reached. `withKeyboard` is inside the animation block of the keyboard (or of a dock that changed height). `ease`: the offset is at its
  /// place at once, as UIKit's limit wants it when something got shorter, and what is seen moves there with the glide's own spring. `along`: at once, with rows
  /// that moved in the content, so nothing on the screen moves and a glide or an ease of ours goes on.
  enum Move: Equatable { case none, now, glide, withKeyboard, ease, along }

  struct Geometry {
    var content: CGFloat
    var view: CGFloat
    var top: CGFloat
    /// How much of the view's bottom the dock (composer, keyboard) covers.
    var obscured: CGFloat
    var gap: CGFloat = ChatScroll.gap
    var offset: CGFloat
    /// A turn is running, or the chat has been open for a while: what grows or goes is followed with a motion. Not at opening, where every change is at once.
    var streaming = false
    var reduceMotion = false
    /// A finger is on the list (tracking or dragging) or UIKit's own deceleration is running: a bounce past the end may be in progress.
    var tracking = false
    var decelerating = false
    /// The dock changed with nothing animating it (no keyboard on its way): a card, the Changes chip or a running line that is there at once.
    var sudden = false
    /// A glide of ours is running.
    var gliding = false
    /// Something stands under the words that grew and is held where it is seen (see `ChatRowShift.under`).
    var holding = false
    /// Words of a row are selected: the place is the reader's.
    var selecting = false
    /// The content got shorter and UIKit held the offset back to it before the blank could take what was lost: the place was the offset plus this.
    var cut: CGFloat = 0

    var bottom: CGFloat { obscured + gap }
    var realEnd: CGFloat { max(-top, content + bottom - view) }
  }

  enum Event {
    /// The content's height changed (grew or shrank: the core compares with the last one it saw).
    case content
    /// The rows in sight stand this much further down in the content (up: less than 0): a page joined above them, or something there went. Told before the
    /// `content` of the same change, which is then the rest of it: what happened at the end.
    case rowsShifted(CGFloat)
    /// The dock's covered height changed (keyboard, a typed line, a running line).
    case dock
    /// The list's own size changed.
    case resized
    /// The header's height changed (it was `from`; the geometry holds the new one).
    case topChanged(from: CGFloat)
    /// UIKit's own motion (a deceleration or a bounce) is over and no finger is down: what had to wait for it is written now.
    case rested
    /// The pinned row's top, in content coordinates, is now this.
    case rowMoved(CGFloat)
    case fingerDown
    case dragBegan
    /// The offset changed under the reader's own finger or glide.
    case userMoved
    /// The finger is up and its glide is over.
    case settled
    /// The offset changed by something that is not the reader and not us (status bar tap, VoiceOver, Find, a quote).
    case movedElsewhere
    case pin(id: String, rowTop: CGFloat)
    case toEnd
    /// A jump from outside (Find, MoMo's card focus): this offset, now. It wins over following in the same frame.
    case scrollTo(CGFloat)
    /// The pinned row is gone and nothing took its place in the same commit: the pin ends, the room goes, and the offset is clamped to the real end.
    case pinLost
    case newChat
  }

  struct Answer: Equatable {
    var insetTop: CGFloat
    var insetBottom: CGFloat
    /// nil: the offset stays.
    var offset: CGFloat?
    var move: Move
    /// UIKit's own animation (a deceleration, a scroll it began) must be stopped before this write, or it runs on toward its old target.
    var stopsUIKit = false
    /// For a glide that starts more than 1.5 V away: go here at once first, then glide.
    var jumpFirst: CGFloat?
  }

  struct Status: Equatable {
    var following: Bool
    var away: Bool
    /// The mode in a word, so JavaScript mirrors it and guesses nothing: "following", "pinned" or "free".
    var mode: String
  }

  // The numbers of the design, in one place.
  static let gap: CGFloat = 16
  /// A sent message stands this far under the header.
  static let pinMargin: CGFloat = 8
  /// A pinned row pushed down by more than this from where the pin settled (rows joined above) is ignored: the pin stays live and follows when the row comes back.
  static let pinLoss: CGFloat = 160
  /// A followed list with no finger and no deceleration, further past the real end than this, goes back to it.
  static let idleBlank: CGFloat = 8
  /// A reader's place with a blank under it is kept while at least this much of the rows is in sight there (about a one-line message).
  static let leastRows: CGFloat = 40
  /// Within this of the end counts as at the end.
  static let nearEnd: CGFloat = 4
  /// Further than this from the end shows the jump disc.
  static let awayDistance: CGFloat = 80
  /// A dock that changes by more than this in one step with nothing animating it (`sudden`) is followed with a motion; smaller steps are an animation of the
  /// page's own (the composer growing by a line) and are followed frame by frame.
  static let dockStep: CGFloat = 16
  /// Rows that got shorter by no more than this (the working line went) are followed down with a motion; more is another set of rows, at once.
  static let goneRows: CGFloat = 160
  /// A glide starting further than this many view heights away first jumps to one view height before its target.
  static let farViews: CGFloat = 1.5

  private(set) var mode: Mode = .end
  private(set) var room: CGFloat = 0
  /// Whether the first layout of a chat is still to come: until the content has a size, every move is at once.
  private(set) var fresh = true
  /// A finger is down or its glide is on: nothing of ours moves the offset (the insets still follow).
  private(set) var held = false
  /// A drag began in this touch: its own moves are what counts when they let go; a touch with no drag is judged where it stands.
  private var dragged = false
  /// Whether the reader stood at the end at their own last move, judged with the content as it was then.
  private(set) var atEndAtOwnMove = true
  private(set) var pinTop: CGFloat = 0
  /// The highest place the pinned row has stood since the pin: a push down is measured from here, so many small ones cannot walk the pin away.
  private var pinAnchor: CGFloat = 0
  private var lastContent: CGFloat = 0
  /// The furthest offset UIKit held after the last event: a place past it is a bounce, not where the reader is.
  private var lastEnd: CGFloat = 0
  /// The dock's height as the last dock event saw it: only a dock event moves it, so a content change in the same layout does not eat the dock's growth.
  private var lastObscured: CGFloat = 0

  private enum Go {
    case stay
    case to(CGFloat, Move)
  }

  /// Where the pinned row's top makes the offset: the row stands at T + pinMargin.
  private func pinOffset(_ g: Geometry) -> CGFloat { max(-g.top, pinTop - g.top - Self.pinMargin) }
  /// Where the end would be if the content were taller than the list: below the top inset when the chat is short. UIKit's own limit is built on this one, not on `realEnd`.
  private func openEnd(_ g: Geometry) -> CGFloat { g.content + g.bottom - g.view }
  /// The blank the pin needs under the content so its offset can be reached. In a chat shorter than the list `realEnd` is clamped to the top, but UIKit's limit
  /// is `openEnd + room`, so the room is measured from the unclamped end; a pin at the very top needs none.
  private func roomForPin(_ g: Geometry) -> CGFloat {
    let wanted = pinOffset(g)
    return wanted <= -g.top ? 0 : max(0, wanted - openEnd(g))
  }
  /// The blank a reader's own place needs, no more: a pin the reader left, a reply that filled part of it, or a place something else chose.
  private mutating func trimRoom(_ g: Geometry) { room = min(room, max(0, g.offset - openEnd(g))) }
  /// The furthest offset UIKit holds: the content's end plus the blank, never above the top.
  private func end(_ g: Geometry) -> CGFloat { max(-g.top, openEnd(g) + room) }
  /// The list keeps its place when its rows get shorter: under a pin, also one whose reply has used up the blank, and over the blank a pin left behind.
  var holdsPlace: Bool { if case .pinned = mode { return true } else { return room > 0 } }
  /// Where the reader is, a bounce past the end left out.
  private func place(_ g: Geometry) -> CGFloat { min(g.offset + g.cut, lastEnd) }
  /// How far down the reader's own place may be after the rows got shorter, the dock gave room back or the list changed its size: under a pin they left the blank takes
  /// what was lost, so nothing moves; without one the real end is the limit.
  private mutating func placeLimit(_ g: Geometry) -> CGFloat {
    if room > 0 { room = max(0, place(g) - openEnd(g)) }
    return end(g)
  }

  /// The place is the reader's from here on: nothing follows until they are at the end again.
  private mutating func hand() {
    mode = .free
    atEndAtOwnMove = false
  }

  mutating func apply(_ event: Event, _ g: Geometry) -> Answer {
    var go: Go = .stay
    var automatic = true
    switch event {
    // content grew or shrank
    case .content:
      let grew = g.content - lastContent
      // words selected while following (a double tap selects after the finger is up): the page stays under them
      if g.selecting, mode == .end { hand() }
      switch mode {
      case .end:
        if !g.streaming || fresh || -grew > Self.goneRows { go = .to(g.realEnd, .now) }
        // held with the page's own motion, which one run by our frames could not keep step with; a glide that is still far goes on
        else if g.holding, g.realEnd - g.offset <= 2 * ChatRowShift.smallGrowth { go = .to(g.realEnd, .ease) }
        else { go = .to(g.realEnd, grew >= 0 || (g.gliding && g.realEnd > g.offset) ? .glide : .ease) }
      case .pinned:
        room = grew >= 0 ? max(0, room - grew) : roomForPin(g)
        // never past the pin: the keyboard may have lifted the list over it, or the header's new height has already put it there in this layout
        if g.cut > 0 { go = .to(min(g.offset + g.cut, max(g.offset, pinOffset(g))), .along) }
      case .free:
        if grew < 0 {
          // almost no row is left in sight there: the blank goes, so the view is never blank
          if g.content - place(g) - g.top < Self.leastRows { room = 0 }
          let limit = placeLimit(g)
          if g.cut > 0 || g.offset > limit { go = .to(min(g.offset + g.cut, limit), .now) }
        }
        // a reply that grows into the blank of a pin the reader left fills it: only what keeps their place reachable stays
        if grew > 0 { trimRoom(g) }
      }
      if g.content > 0, g.view > 0 { fresh = false }
    // rows above the ones in sight: following goes with the rows, also under a resting finger (they moved under it). A pin has its own rule (`rowMoved`),
    // and in the reader's own place React Native keeps the first visible row
    case .rowsShifted(let by):
      guard mode == .end else { break }
      lastContent += by
      go = .to(g.offset + by, .along)
      automatic = false
    // the dock grew (keyboard up, a line typed) or shrank
    case .dock:
      let grew = g.obscured - lastObscured
      let endBefore = max(-g.top, lastContent + lastObscured + g.gap - g.view)
      let way: Move = g.sudden && !fresh && abs(grew) > Self.dockStep ? .ease : .withKeyboard
      switch mode {
      // a glide that is on its way up goes on to the new end
      case .end: go = .to(g.realEnd, g.sudden && g.gliding && g.realEnd > g.offset ? .glide : way)
      case .pinned, .free:
        if case .pinned = mode { room = roomForPin(g) }
        // a pin that is still gliding up is judged where it is going, not where it is now: the row will stand at the top
        var seen = g.offset
        if case .pinned = mode { seen = max(seen, pinOffset(g)) }
        if grew > 0 {
          // the real end was in sight: it stays above the dock, otherwise nothing moves
          if seen >= endBefore - Self.nearEnd, g.realEnd > seen { go = .to(g.realEnd, way) }
        } else {
          let limit = mode == .free ? placeLimit(g) : end(g)
          if g.offset > limit { go = .to(limit, way) }
        }
      }
    // the list's size or the header changed
    case .resized:
      switch mode {
      case .end: go = .to(g.realEnd, .now)
      case .pinned:
        room = roomForPin(g)
        go = .to(pinOffset(g), .now)
      case .free:
        let limit = placeLimit(g)
        if g.offset > limit { go = .to(limit, .now) }
      }
    // the header's height changed: the reader's place stays (the content did not move), except at the very top, which stays at the top
    case .topChanged(let from):
      switch mode {
      case .end: go = .to(g.realEnd, .now)
      case .pinned:
        room = roomForPin(g)
        go = .to(pinOffset(g), .now)
      case .free:
        let limit = placeLimit(g)
        if g.offset <= -from + 1 {
          go = .to(-g.top, .now)
        } else if g.offset > limit {
          go = .to(limit, .now)
        }
      }
    // UIKit's own motion is over: the write that waited for it
    case .rested:
      switch mode {
      case .end: go = .to(g.realEnd, .now)
      case .pinned: go = .to(pinOffset(g), .now)
      case .free: break
      }
    // rows above the pinned one changed
    case .rowMoved(let top):
      if case .pinned = mode, top - pinAnchor <= Self.pinLoss {
        // at its place the list goes with the row also under a resting finger: the row moved under it
        if abs(g.offset - pinOffset(g)) < 1 { automatic = false }
        pinTop = top
        pinAnchor = min(pinAnchor, top)
        room = roomForPin(g)
        go = .to(pinOffset(g), .now)
      }
    // a finger came down: the list holds still. A tap leaves a pin as it is (they press a button of a row), a drag ends it
    case .fingerDown:
      held = true
      dragged = false
    // a drag began: any drag leaves the end
    case .dragBegan:
      held = true
      dragged = true
      hand()
    // the reader's own move: where they stand now is what counts when they let go
    case .userMoved:
      atEndAtOwnMove = g.offset >= g.realEnd - Self.nearEnd
    // finger up and glide over: back at the end follows again, with a glide to catch up
    case .settled:
      held = false
      defer { dragged = false }
      if g.selecting {
        // they hold words of a row: nothing runs away from under the selection, also with the finger up, until they touch the list again
        hand()
        trimRoom(g)
      } else if atEndAtOwnMove || (!dragged && abs(g.offset - g.realEnd) <= Self.nearEnd) {
        // the place the reader let go at is the end as it is now (a clamp may have brought the end to them), whatever their last own move was
        mode = .end
        room = 0
        go = .to(g.realEnd, .glide)
      } else if case .pinned = mode {
        // the finger stopped the glide up to the pin: it goes on. A dock may have lifted the list past the pin: that stays
        if g.offset < pinOffset(g) { go = .to(pinOffset(g), .glide) }
      } else {
        trimRoom(g)
        // the rows went away under a resting finger
        if g.offset > end(g) { go = .to(end(g), .now) }
      }
      automatic = false
    // something else moved the list: it wins over following, and the end wins over staying
    case .movedElsewhere:
      let atEnd = g.offset >= g.realEnd - Self.nearEnd
      switch mode {
      case .end:
        if !atEnd { hand() }
      case .pinned:
        hand()
        trimRoom(g)
      case .free:
        if atEnd {
          mode = .end
          room = 0
          atEndAtOwnMove = true
        }
      }
    // pin(id): room so the row can stand at T + 8, then glide there
    case .pin(let id, let rowTop):
      mode = .pinned(id)
      pinTop = rowTop
      pinAnchor = rowTop
      atEndAtOwnMove = false
      room = roomForPin(g)
      go = .to(pinOffset(g), .glide)
      automatic = false
    // toEnd(): no room, glide to the end
    case .toEnd:
      mode = .end
      room = 0
      atEndAtOwnMove = true
      go = .to(g.realEnd, .glide)
      automatic = false
    // a jump from outside: the end if it lands there, the reader's own place otherwise; set in the same call, so a growth in the same frame cannot pull it back
    case .scrollTo(let target):
      let clamped = min(max(-g.top, target), end(g))
      let atEnd = clamped >= g.realEnd - Self.nearEnd
      mode = atEnd ? .end : .free
      if atEnd { room = 0 }
      atEndAtOwnMove = atEnd
      go = .to(atEnd ? g.realEnd : clamped, .now)
      automatic = false
    // the pin lost its row: never leave a blank view
    case .pinLost:
      if case .pinned = mode {
        hand()
        room = 0
        if g.offset > g.realEnd { go = .to(g.realEnd, .now) }
      }
    // another chat: forget everything, first layout at once
    case .newChat:
      self = ChatScroll()
      fresh = !(g.content > 0 && g.view > 0)
      go = .to(g.realEnd, .now)
      automatic = false
    }
    switch event {
    case .rowsShifted: break
    case .dock, .newChat: (lastContent, lastObscured) = (g.content, g.obscured)
    default: lastContent = g.content
    }
    let limit = end(g)
    lastEnd = limit
    // what UIKit cut from the reader's place comes back also under a resting finger: that is what holds the list still
    if automatic, held, g.cut == 0 { go = .stay }
    // a bounce past the end is UIKit's: a write of ours that would cut it waits for the rest (`rested`, `settled`)
    if automatic, g.tracking || g.decelerating, g.offset > limit { go = .stay }
    // following with no finger and no deceleration, left blank past the end by something that did not write: back to the end
    if case .stay = go, mode == .end, !held, !g.tracking, !g.decelerating, g.offset > g.realEnd + Self.idleBlank { go = .to(g.realEnd, .now) }
    return answer(g, go)
  }

  private func answer(_ g: Geometry, _ go: Go) -> Answer {
    var out = Answer(insetTop: g.top, insetBottom: g.bottom + room, offset: nil, move: .none, jumpFirst: nil)
    guard case .to(let target, var move) = go, abs(target - g.offset) >= 0.25 else { return out }
    if g.reduceMotion, move == .glide || move == .ease { move = .now }
    out.offset = target
    out.move = move
    switch mode {
    case .end, .pinned: out.stopsUIKit = true
    case .free: break
    }
    if move == .glide, abs(target - g.offset) > Self.farViews * g.view {
      out.jumpFirst = target > g.offset ? target - g.view : target + g.view
    }
    return out
  }

  /// Where a glide of ours is heading right now, read again every frame: the end or the pin. nil: the reader owns the list, no glide may run.
  func glideTarget(_ g: Geometry) -> CGFloat? {
    switch mode {
    case .pinned: return pinOffset(g)
    case .end: return g.realEnd
    case .free: return nil
    }
  }

  /// The facts JavaScript is told: the mode and "away" (the jump disc), which leaves out a glide of ours that is on its way to the end or a pin.
  func status(_ g: Geometry, gliding: Bool) -> Status {
    let word: String
    switch mode {
    case .end: word = "following"
    case .pinned: word = "pinned"
    case .free: word = "free"
    }
    return Status(following: mode == .end, away: !gliding && g.realEnd - g.offset > Self.awayDistance, mode: word)
  }
}

/// Which keyboard lifts a dock: `focus` only when the field being typed in is inside the surface or the dock, `always` whenever the keyboard covers it (a
/// dock with no field of its own: a sheet's bottom bar whose field is elsewhere).
enum DockScope: String {
  case focus, always

  init(prop: String) { self = DockScope(rawValue: prop) ?? .focus }

  func lifts(responderInside: Bool) -> Bool { self == .always || responderInside }
}

/// The glide: a critically damped spring on the offset, exact for any step, so a slow frame lands where a fast one would.
enum ChatSpring {
  /// The slowest frame a step is allowed to cover.
  static let longestFrame: Double = 0.05
  static let omega: CGFloat = 18
  static let restDistance: CGFloat = 0.25
  static let restSpeed: CGFloat = 5
  /// The most it may pass its target (a velocity carried into a closer target).
  static let overshoot: CGFloat = 0.5

  struct State: Equatable {
    var position: CGFloat
    var velocity: CGFloat
    var done: Bool
  }

  /// The time one frame of a glide covers. A display link's timestamp is 0 until its first callback, so the first frame has no earlier one to measure from:
  /// it covers one frame of the display (`nominal`), not the time since the epoch.
  static func frameTime(timestamp: Double, last: Double?, nominal: Double) -> CGFloat {
    guard let last else { return CGFloat(min(longestFrame, max(0.001, nominal))) }
    return CGFloat(min(longestFrame, max(0.001, timestamp - last)))
  }

  static func step(position: CGFloat, velocity: CGFloat, target: CGFloat, dt: CGFloat) -> State {
    let a = position - target
    let b = velocity + omega * a
    let decay = CGFloat(exp(Double(-omega * dt)))
    var x = target + (a + b * dt) * decay
    var v = (b - omega * (a + b * dt)) * decay
    let past = x - target
    if abs(past) > overshoot, a == 0 || a * past < 0 {
      x = target + (past > 0 ? overshoot : -overshoot)
      v = 0
    }
    if abs(x - target) < restDistance, abs(v) < restSpeed { return State(position: target, velocity: 0, done: true) }
    return State(position: x, velocity: v, done: false)
  }
}

/// Which touches are "a finger on the list": inside the list's frame and not on the dock or anything the dock draws (composer, send, jump disc, a menu above
/// it), in the surface's coordinates. A tap or a long press there is not the reader holding the list.
enum ChatTouch {
  /// `dockDraws` asks the dock's view tree whether anything it holds (also outside its rect) is under the point. Its rect alone says nothing: the composer floats in it, and beside it is the list.
  static func isOnList(_ point: CGPoint, list: CGRect, dockDraws: (CGPoint) -> Bool = { _ in false }) -> Bool {
    list.contains(point) && !dockDraws(point)
  }
}

/// Several bubbles may carry one mark id at once (the outbox bubble and the pending copy, for a frame): the one higher up counts.
enum ChatMarkChoice {
  static func highest(_ tops: [CGFloat]) -> CGFloat? { tops.min() }
}
