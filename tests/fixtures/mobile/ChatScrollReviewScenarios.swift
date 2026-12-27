// The scroll driver's scenarios for the review findings (glide ends, first frame, touches, short chat, dock mid-glide, blank trimming, table cells), filling the same output object.
import CoreGraphics
import Foundation

func reviewScenarios(_ out: inout [String: Any]) {
// MARK: review findings - a glide of ours never outlives following (the reader owns the list)
do {
  // a reply streams and a glide is on; then something else moves the list, the pin loses its row, or the pin's row goes: no glide may run any more
  let a = chat(2000, streaming: true)
  out["glide.stops.elsewhere"] = [a.content(2030), a.target, a.other(to: 100), a.target, a.content(2060), a.target]
  let b = chat(2000)
  out["glide.stops.rowMoved"] = [b.pin("m", top: 1900), b.target, b.row(2100), b.row(2262), b.target]
  let c = chat(2000)
  out["glide.stops.pinLost"] = [c.pin("m", top: 1900), c.target, c.pinLost(), c.target]
  let d = chat(2000, streaming: true)
  out["glide.stops.drag"] = [d.content(2030), d.target, d.send(.dragBegan), d.target]
  let e = chat(2000)
  out["glide.stops.finger"] = [e.pin("m", top: 1900), e.target, e.down(), e.target]
  // the same elsewhere-move that stays within 4 of the end keeps following, so its glide goes on
  let f = chat(2000, streaming: true)
  out["glide.stays.nearEnd"] = [f.content(2030), f.other(to: 1328), f.target]
}

// MARK: review findings - the first frame of a glide covers one frame, not the time since the epoch
do {
  // a display link's timestamp is 0 until its first callback; the first frame is one frame of the display (1/120 here), later frames are measured, never over 0.05 or under 0.001
  func ft(_ t: Double, _ last: Double?, _ nominal: Double = 1.0 / 120) -> Double { Double(ChatSpring.frameTime(timestamp: t, last: last, nominal: nominal)) }
  out["frameTime"] = [ft(12345.0, nil), ft(12345.0, nil, 1.0 / 60), ft(100.0166, 100.0), ft(100.2, 100.0), ft(100.0, 100.0), ft(12345.0, nil, 0.5), ft(12345.0, nil, 0.0)]
  // the pop of the first step of a 300 pt glide: one 120 Hz frame moves a few points, the old epoch-sized frame moved 47
  let first = ChatSpring.step(position: 0, velocity: 0, target: 300, dt: ChatSpring.frameTime(timestamp: 12345.0, last: nil, nominal: 1.0 / 120))
  let old = ChatSpring.step(position: 0, velocity: 0, target: 300, dt: CGFloat(min(0.05, 12345.0 - 0)))
  out["frameTime.firstStep"] = [Double(first.position), Double(old.position)]
}

// MARK: review findings - which touches are a finger on the list
do {
  let list = CGRect(x: 0, y: 0, width: 400, height: 800)
  // the composer the dock draws, with the list to its sides and under it
  let box = CGRect(x: 16, y: 700, width: 368, height: 56)
  func on(_ x: CGFloat, _ y: CGFloat, draws: @escaping (CGPoint) -> Bool = { box.contains($0) }) -> Bool { ChatTouch.isOnList(CGPoint(x: x, y: y), list: list, dockDraws: draws) }
  out["touch"] = [on(200, 300), on(200, 750), on(200, 699.5), on(200, 900), on(-1, 300), on(200, 750, draws: { _ in false }), on(8, 730), on(200, 780)]
}

// MARK: review findings - a pin in a chat shorter than the list can be reached (UIKit's limit is built on the unclamped end)
do {
  // 300 high chat in a 800 view, header 100, dock 96: the real end is clamped to the top, UIKit's limit is C + inset - V
  let s = chat(300)
  out["pin.short"] = [s.pin("m", top: 194), s.insets, "\(s.reachable)"]
  let t = chat(100)
  out["pin.short.tiny"] = [t.pin("m", top: 205), t.insets, "\(t.reachable)"]
  // a pin that is already at the top needs no room at all
  let u = chat(300)
  out["pin.short.top"] = [u.pin("m", top: 0), u.insets, "\(u.reachable)"]
  // a long chat is unchanged
  let v = chat(2000)
  out["pin.long.reachable"] = [v.pin("m", top: 2000), v.insets, "\(v.reachable)"]
  // free in a short chat holds back to UIKit's own limit, not the clamped end
  let w = chat(300)
  out["pin.short.free"] = [w.pin("m", top: 194), w.own(), w.content(280), "\(w.reachable)"]
}

// MARK: review findings - a pin that is still gliding is judged where it is going when the dock changes
do {
  // the offset is mid-glide (1600 of 1892, already past where the old end stood): the keyboard opens; the pin's place is above the new end and the pin goes on, nothing is written
  let s = chat(2000, streaming: true)
  _ = s.content(2183)
  _ = s.pin("m", top: 2000)
  s.g.offset = 1600
  out["dock.pin.midGlide"] = [s.dock(380), s.target]
  // the same with the pin's place already reached: unchanged
  let t = chat(2000)
  out["dock.pin.reached"] = [t.pin("m", top: 2000), t.dock(380), t.target]
  // a pin whose reply filled the room up to the end (offset 1892 of 1892): the keyboard lifts the end, and the view with it (within 4 counts as in sight)
  let n = chat(2000)
  out["dock.pinned.nearSight"] = [n.pin("m", top: 2000), n.content(2598), n.dock(120), n.dock(80)]
  // the same, exactly at the end: the old end is judged with the old dock, not the new
  let e = chat(2000)
  out["dock.pinned.atEnd"] = [e.pin("m", top: 2000), e.content(2596), e.dock(420), e.dock(80)]
}

// MARK: review findings - the blank a left pin keeps is filled by the reply that grows into it
do {
  let s = chat(2000)
  out["room.free.fills"] = [s.pin("m", top: 2000), s.own(), s.content(2200), s.content(2500), s.content(2700), s.insets, "\(s.reachable)"]
  // joined above: the offset and the content move together and nothing changes
  let j = chat(2000)
  out["room.free.joinAbove"] = [j.pin("m", top: 2000), j.own(), { j.g.offset += 300; return j.content(2300) }(), "\(j.reachable)"]
  // a reader who scrolled away from a pin keeps only the blank their place needs once they settle, so there is no empty range under a reply they left
  let tr = chat(2000)
  out["room.settleTrims"] = [tr.pin("m", top: 2000), tr.drag(to: 1000), "\(tr.core.room)", tr.up(), "\(tr.core.room)", "\(tr.reachable)"]
  // the finger resting on the list after a send: the same end
  let t = chat(150)
  out["room.tapAfterSend"] = [t.pin("m", top: 150), t.down(), t.up(), t.content(700), t.content(1500), t.insets]
}

// MARK: review findings - cells of the table that no scenario above pinned
do {
  // away is more than 80 above the real end: 79, 80 not, 81 yes
  let a = chat(2000)
  var away: [Bool] = []
  for y in [1217, 1216, 1215] as [CGFloat] { _ = a.drag(to: y); away.append(a.status.away) }
  out["away.edge"] = away
  // away is measured from the real end, not from the end plus a pin's room
  let b = chat(2000)
  out["away.room"] = [b.pin("m", top: 2000), b.drag(to: 1250), "\(b.status.away)"]
  // the first content of a running chat opens at once (the view has no size yet, or the content no height), and only then glides
  let f = Sim(); f.g.streaming = true
  out["fresh.running"] = [f.open(0), f.content(900), f.content(1000)]
  let h = Sim(); h.g.streaming = true
  h.g.view = 0
  out["fresh.noView"] = [h.open(0), h.content(900), { h.g.view = 800; return h.content(1000) }(), h.content(1100)]
  // following a reply that gets shorter goes at once, even while streaming
  let sh = chat(2000, streaming: true)
  out["end.shrink.streaming"] = [sh.content(1900)]
  // in a chat shorter than the list a free place is held back no higher than the top
  let sh2 = chat(300)
  out["shrank.short"] = [sh2.pin("m", top: 194), sh2.own(), sh2.content(100)]
  // the place under a left pin stays while a line of rows is in sight there, the blank takes what was lost; with less than that it is the real end's
  let fr = chat(2000)
  out["shrank.freeRoom"] = [
    fr.pin("m", top: 1900), fr.own(), fr.content(1980), "\(fr.reachable)", fr.content(1932), "\(fr.reachable)", fr.content(1931),
  ]
  // rows above the reader got shorter and React Native kept the first visible one: the same picture, the same blank
  let ra = chat(2000)
  out["shrank.freeRoom.above"] = [ra.pin("m", top: 1900), ra.own(), { ra.g.offset -= 500; return ra.content(1500) }(), "\(ra.reachable)"]
  // a finger pulls the list past its end while the rows get shorter: the blank is measured from the end, not from the bounce
  let rb = chat(2000)
  out["shrank.freeRoom.bounce"] = [rb.pin("m", top: 1900), rb.down(), { rb.g.tracking = true; return rb.drag(to: 1892) }(), rb.content(1990)]
  // the rows went away under a resting finger: nothing moves while it is down, then the list stands at its real end
  let rf = chat(2000)
  out["shrank.freeRoom.finger"] = [rf.pin("m", top: 1900), rf.own(), rf.down(), rf.content(1000), rf.up()]
  // the list or the header changes its size under a left pin: the place stays
  let rs = chat(2000)
  out["resize.freeRoom"] = [rs.pin("m", top: 1900), rs.own(), rs.resize(900), rs.top(140), "\(rs.reachable)", rs.resize(400)]
  // dock shrinks: a reader above is held back by the dock's new end; under a left pin nothing moves
  let d1 = chat(2000)
  out["dock.free.shrinkClamp"] = [d1.dock(420), d1.drag(to: 1500), d1.up(), d1.dock(80)]
  let d2 = chat(2000)
  out["dock.free.shrinkRoom"] = [d2.dock(420), d2.pin("m", top: 1900), d2.own(), d2.dock(80), "\(d2.reachable)"]
  // a header that grows places the pin again at once, and moves the insets
  let hd = chat(2000)
  out["resize.pinned.header"] = [hd.pin("m", top: 1900), { hd.g.top = 150; return hd.send(.resized) }(), hd.insets]
  // the pinned row moved up by a lot (rows above went away): the pin follows it
  let rm = chat(2000)
  out["rowMoved.up"] = [rm.pin("m", top: 1900), rm.row(1500), rm.row(1450)]
  // a drag with no move at all still leaves the end for good
  let dn = chat(2000)
  out["drag.noMove"] = [dn.send(.dragBegan), dn.up(), dn.content(2100)]
  // coming to rest at the end drops the blank of a pin and follows
  let st = chat(2000)
  out["settled.room"] = [st.pin("m", top: 2000), st.down(), st.drag(to: 1292), st.up()]
  // something else moved it: the end leaves following for good (a settle does not bring it back), a place within 4 of the end follows and drops its blank
  let el = chat(2000)
  out["else.end.thenSettled"] = [el.other(to: 100), el.up()]
  let ef = chat(2000)
  out["else.free.room"] = [ef.pin("m", top: 2000), ef.own(), ef.other(to: 1294), "\(ef.core.room)", ef.up()]
  // toEnd counts as being at the end: a settle follows
  let te = chat(2000)
  out["toEnd.thenSettled"] = [te.drag(to: 300), te.up(), te.toEnd(), te.down(), te.content(2100), te.up()]
  // growth never moves a free reader, not even one that stands past the end
  let gp = chat(2000)
  out["grew.free.past"] = [gp.drag(to: 1000), gp.up(), { gp.g.offset = 1600; return gp.content(2100) }()]
  // scrollTo: the top is the limit above; landing within 4 of the end is the end (and goes to it); the blank of a pin goes; a settle follows only from the end
  let sc = chat(2000)
  out["scrollTo.top"] = [sc.scrollTo(-500)]
  let sc2 = chat(2000)
  out["scrollTo.nearEnd"] = [sc2.scrollTo(600), sc2.scrollTo(1294), sc2.down(), sc2.content(2100), sc2.up()]
  let sc3 = chat(2000)
  out["scrollTo.fromPin"] = [sc3.pin("m", top: 2000), sc3.scrollTo(1300), "\(sc3.core.room)"]
  let sc4 = chat(2000)
  out["scrollTo.away"] = [sc4.scrollTo(600), sc4.up()]
  // a pin at the very top of the content stands at the top inset (never above it)
  let pt = chat(2000)
  out["pin.topClamp"] = [pt.pin("m", top: 0)]
  // sub-point moves are not made (under 0.25), a point is
  let sp = chat(2000)
  out["answer.threshold"] = [sp.content(2001), sp.content(2001.2), sp.content(2002)]
  // the insets of an answer: the top inset is the header's, the bottom one the dock and the gap plus the blank
  let ia = chat(2000)
  out["answer.insets"] = [ia.insets, ia.pin("m", top: 2000), ia.insets, { ia.g.top = 140; return ia.send(.resized) }(), ia.insets]
}
}
