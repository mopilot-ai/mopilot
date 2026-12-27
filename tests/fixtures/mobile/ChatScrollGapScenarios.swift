// The scroll driver's scenarios for the gaps of the second design round (pin anchor, rest at the end, dock scope, a new mount, UIKit's own motion, the header's height), filling the same output object.
import CoreGraphics
import Foundation

func gapScenarios(_ out: inout [String: Any]) {
// MARK: G5 - the 160 pt are measured from where the pin last settled; beyond it the move is ignored and the pin stays live
do {
  // twenty points at a time: the old per-commit rule walked the pin down for ever, the anchor stops it at 160
  let a = chat(2000)
  var walk: [String] = [a.pin("m", top: 1900)]
  for t in stride(from: 1920, through: 2100, by: 20) { walk.append(a.row(CGFloat(t))) }
  out["g5.walk"] = walk
  // the row comes back inside (the record replaced the outbox bubble): followed again, the pin never ended
  out["g5.back"] = [a.row(1950), a.content(2300), a.row(2040)]
  // rows dropped above move it up by any amount, and the anchor moves with it
  let b = chat(2000)
  out["g5.up"] = [b.pin("m", top: 1900), b.row(1500), b.row(1600), b.row(1700)]
}

// MARK: G6 - a finger up within 4 of the real end as it is now follows again, whatever the last own move was
do {
  let a = chat(2000)
  // the reader left at 1290 (6 away); the content got shorter and the list clamped the offset to the new end; touch and let go
  out["g6.clamped"] = [a.drag(to: 1290), a.up(), a.content(1400), a.down(), a.up(), a.content(1500)]
  let b = chat(2000)
  out["g6.within4"] = [b.drag(to: 1000), b.up(), { b.g.offset = 1292; return b.down() }(), b.up()]
  let c = chat(2000)
  out["g6.five"] = [c.drag(to: 1000), c.up(), { c.g.offset = 1291; return c.down() }(), c.up()]
  // a pin with its room left under the content: y is past the real end, not near it
  let d = chat(2000)
  out["g6.pinRoom"] = [d.pin("m", top: 2000), d.down(), d.up()]
}

// MARK: G12 - the dock's scope
out["g12.scope"] = [
  DockScope.focus.lifts(responderInside: true), DockScope.focus.lifts(responderInside: false),
  DockScope.always.lifts(responderInside: true), DockScope.always.lifts(responderInside: false),
  DockScope(prop: "always") == .always, DockScope(prop: "focus") == .focus, DockScope(prop: "other") == .focus,
]

// MARK: G14 - a new mount starts at its end, whatever it held before
do {
  let s = chat(2000, streaming: true)
  _ = s.pin("m", top: 2000)
  _ = s.drag(to: 300)
  out["g14.again"] = [s.open(2000), "\(s.core.mode)", "\(s.core.room)"]
}

// MARK: G15 - UIKit's own motion
do {
  // a write in end or pinned stops UIKit's animation first; in free it does not
  let e = chat(2000)
  _ = e.content(2100)
  let p = chat(2000)
  _ = p.pin("m", top: 2000)
  let f = chat(2000)
  _ = f.drag(to: 300)
  _ = f.up()
  _ = f.scrollTo(500)
  out["g15.stops"] = ["\(e.last.stopsUIKit)", "\(p.last.stopsUIKit)", "\(f.last.stopsUIKit)", "\(Sim().last.stopsUIKit)"]
  // a write that would cut a bounce (past the limit, a finger or a deceleration) waits; one that does not cut it goes
  let a = chat(2000)
  a.g.offset = 1400
  a.g.decelerating = true
  let first = a.content(2050)
  a.g.decelerating = false
  a.g.tracking = true
  let second = a.content(2060)
  a.g.tracking = false
  out["g15.bounce"] = [first, second, a.rested()]
  let b = chat(2000)
  b.g.offset = 1000
  b.g.decelerating = true
  out["g15.notCut"] = [b.content(2050)]
  // the same wait in a pin: the row's place is written when the list rests
  let c = chat(2000)
  _ = c.pin("m", top: 1900)
  c.g.offset = 2000
  c.g.decelerating = true
  let held = c.row(1950)
  c.g.decelerating = false
  out["g15.pinWaits"] = [held, c.rested()]
  // end, no finger, not decelerating, more than 8 past the real end: back to the real end
  let d = chat(2000)
  d.g.offset = 1304
  let at8 = d.row(100)
  d.g.offset = 1304.5
  let past8 = d.row(100)
  d.g.offset = 1400
  d.g.decelerating = true
  let moving = d.row(100)
  d.g.decelerating = false
  d.g.offset = 1400
  _ = d.down()
  d.g.offset = 1400
  let finger = d.row(100)
  out["g15.idle"] = [at8, past8, moving, finger]
}

// MARK: G16 - the header's height changed
do {
  let a = chat(2000)
  _ = a.drag(to: 1000)
  _ = a.up()
  out["g16.stays"] = [a.top(140)]
  let b = chat(2000)
  _ = b.drag(to: -100)
  _ = b.up()
  out["g16.atTop"] = [b.top(140), b.top(100)]
  let b2 = chat(2000)
  _ = b2.drag(to: -99)
  _ = b2.up()
  let b3 = chat(2000)
  _ = b3.drag(to: -98)
  _ = b3.up()
  out["g16.atTop.edge"] = [b2.top(140), b3.top(140)]
  let c = chat(300)
  out["g16.end"] = [c.top(140)]
  let d = chat(2000)
  out["g16.end.long"] = [d.top(140)]
  let e = chat(2000)
  out["g16.pinned"] = [e.pin("m", top: 1900), e.top(140)]
}
}
