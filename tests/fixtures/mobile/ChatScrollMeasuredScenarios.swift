// The scroll driver's scenarios for what the recordings of the running app showed: a card, the Changes chip or a running line that is there at once, and words selected with a finger that rests.
import CoreGraphics
import Foundation

func measuredScenarios(_ out: inout [String: Any]) {
  // the chip comes (48) and goes while following: at its place at once, what is seen moves there; a line the page animates itself comes in small steps and is
  // followed step by step, and so is the keyboard
  let s = chat(2000)
  s.g.sudden = true
  out["m1.chip"] = [s.dock(128), s.dock(80), s.dock(90), s.dock(96)]
  s.g.sudden = false
  out["m1.keyboard"] = [s.dock(420), s.dock(96)]
  s.g.sudden = true
  s.g.reduceMotion = true
  out["m1.reduceMotion"] = [s.dock(144)]
  // the first layout of a chat is at once, whatever the dock does
  let n = Sim()
  n.g.sudden = true
  n.g.streaming = true
  _ = n.open(0)
  out["m1.fresh"] = [n.dock(160), n.content(2000), n.dock(80)]
  // a glide on its way up goes on to the new end, whether the dock grows, a line is typed or the chip goes; one that is past the new end eases back to it
  let u = chat(2000, streaming: true)
  _ = u.content(2100)
  u.g.sudden = true
  u.g.gliding = true
  var way: [String] = []
  for (offset, dock) in [(1320, 128), (1330, 134), (1350, 86), (1398, 40)] as [(CGFloat, CGFloat)] {
    u.g.offset = offset
    way.append(u.dock(dock))
  }
  out["m1.whileGliding"] = way

  // the working line goes at the end of a turn (36): down with a motion; rows read again and much shorter, a chat just opened and Reduce Motion: at once
  let l = chat(2000, streaming: true)
  var gone = [l.content(1964), l.content(1700)]
  l.g.gliding = true
  l.g.offset = 960
  gone.append(l.content(1690))
  l.g.gliding = false
  l.g.reduceMotion = true
  gone.append(l.content(1660))
  let o = chat(2000)
  gone.append(o.content(1964))
  out["m1.lineGone"] = gone

  // pinned, the reply's end in sight, a card of 200 comes over it and goes again: the list goes up with it and comes back to the pin
  let p = chat(2000, streaming: true)
  p.g.sudden = true
  out["m2.card"] = [p.pin("m", top: 2000), p.content(2500), p.dock(280), p.dock(80)]
  // the reply grew under the card: it goes only as far down as the reply's end needs
  let q = chat(2000, streaming: true)
  q.g.sudden = true
  out["m2.grewUnderCard"] = [q.pin("m", top: 2000), q.content(2500), q.dock(280), q.content(2650), q.dock(80)]
  // the same at a reader's own place that has the end in sight; one that has not stays
  let f = chat(2000)
  _ = f.pin("m", top: 1500)
  _ = f.own()
  f.g.sudden = true
  let away = chat(2000)
  _ = away.drag(to: 600)
  _ = away.up()
  away.g.sudden = true
  out["m2.free"] = [f.dock(400), away.dock(400)]

  // a finger rests on a running reply and begins to select words: nothing moves while it is down, nor when it lifts, nor as the reply grows
  let w = chat(2000, streaming: true)
  var held = [w.down(), w.content(2100)]
  w.g.selecting = true
  held += [w.up(), w.content(2300), w.status.mode, "\(w.status.away)"]
  // the next touch far from the end leaves the place, one at the end follows again
  w.g.selecting = false
  held += [w.down(), w.up(), w.content(2400)]
  out["m3.selecting"] = held
  let e = chat(2000, streaming: true)
  _ = e.down()
  e.g.selecting = true
  var again = [e.up()]
  e.g.selecting = false
  again += [e.down(), e.up(), e.content(2060)]
  out["m3.atEnd"] = again
  // under a pin the blank stays as far as the place needs it
  let b = chat(2000, streaming: true)
  _ = b.pin("m", top: 2000)
  _ = b.down()
  b.g.selecting = true
  out["m3.pinned"] = [b.up(), b.content(2300)]
  // a double tap selects after the finger is up, when the page already follows again: the next growth finds the words selected and stays
  let d = chat(2000, streaming: true)
  _ = d.down()
  var late = [d.up(), d.content(2040)]
  d.g.selecting = true
  late += [d.content(2100), d.content(2050)]
  out["m3.late"] = late
  shiftScenarios(&out)
}

/// Rows above the ones in sight that join or go while the end is followed (a page of older messages, the row above them changing its height), and how that is told from a change at the end.
func shiftScenarios(_ out: inout [String: Any]) {
  func joined(_ s: Sim, above: CGFloat, end: CGFloat = 0) -> [String] {
    s.g.content += above + end
    return [s.send(.rowsShifted(above)), s.send(.content)]
  }
  let s = chat(2000, streaming: true)
  out["m4.above"] = joined(s, above: 600) + joined(s, above: -15)
  out["m4.both"] = joined(s, above: 600, end: 100) + joined(s, above: -40, end: -36)
  // a finger rests on the list: the rows moved under it, the reply's growth waits
  _ = s.down()
  out["m4.finger"] = joined(s, above: 600, end: 100) + [s.up()]
  // somebody else's place, a pin, and the end with Reduce Motion
  let f = chat(2000, streaming: true)
  _ = f.drag(to: 600)
  let p = chat(2000, streaming: true)
  _ = p.pin("m", top: 2000)
  let r = chat(2000, streaming: true)
  r.g.reduceMotion = true
  out["m4.others"] = [f.send(.rowsShifted(300)), p.send(.rowsShifted(300))] + joined(r, above: 600)
  // a pin's room is worked out from the content alone, so the event left it as it was
  out["m4.pinRoom"] = [p.content(2100)]

  typealias Row = ChatRowShift.Row
  func row(_ id: Int, _ top: CGFloat, _ height: CGFloat) -> Row { Row(id: id, top: top, bottom: top + height) }
  let before = [row(1, 16, 44), row(2, 68, 700), row(3, 776, 100), row(4, 884, 40)]
  func by(_ after: [Row], _ sight: CGFloat) -> Double { Double(ChatRowShift.by(from: before, to: after, sight: sight)) }
  // a page (9) of 592 joins above 2, which is the first in sight or just above it
  let page = [row(1, 16, 44), row(9, 68, 592), row(2, 668, 700), row(3, 1376, 100), row(4, 1484, 40)]
  // 2 grows by 40 while it is written: it is the first in sight and has not moved, though 3 and 4 below it have
  let written = [row(1, 16, 44), row(2, 68, 740), row(3, 816, 100), row(4, 924, 40)]
  // 1 is 8 shorter and 3 is read again as 5: 4 is the first in sight that is still there; with 4 gone too it is 2, above the view
  let again = [row(1, 16, 36), row(2, 60, 700), row(5, 768, 100), row(4, 876, 40)]
  let swapped = [row(1, 16, 36), row(2, 60, 700), row(6, 768, 60), row(7, 836, 40)]
  out["m4.by"] = [by(page, 300), by(page, 780), by(written, 300), by(again, 780), by(swapped, 780), by([], 300), by(before, 300)]
  // the rows of the running app when the computer took its newest rows back (4,800 high) and 1,200 of older rows joined a moment later
  let left = [row(1, 16, 44), row(12, 68, 38), row(13, 118, 28)]
  let joined2 = [row(1, 16, 44), row(14, 68, 1199), row(12, 1275, 38), row(13, 1325, 28)]
  out["m4.measured"] = [Double(ChatRowShift.by(from: left, to: joined2, sight: 100))]
  // a reply (2) over a message that waits (3) and the empty place at the end of a turn (4): a line more, a new step (5) between them, the message itself taller,
  // a step far up that opens (every row under it), a tall block, and the turn's end that gets taller below
  func under(_ after: [Row], _ grew: CGFloat) -> [Int] { ChatRowShift.under(from: before, to: after, grew: grew) }
  let line = [row(1, 16, 44), row(2, 68, 724), row(3, 800, 100), row(4, 908, 40)]
  let step = [row(1, 16, 44), row(2, 68, 700), row(5, 776, 44), row(3, 828, 100), row(4, 936, 40)]
  let itself = [row(1, 16, 44), row(2, 68, 700), row(3, 776, 124), row(4, 908, 40)]
  let block = [row(1, 16, 44), row(2, 68, 900), row(3, 976, 100), row(4, 1084, 40)]
  let last = [row(1, 16, 44), row(2, 68, 700), row(3, 776, 100), row(4, 884, 64)]
  out["m6.under"] = [under(line, 24), under(step, 52), under(itself, 24), under(block, 200), under(last, 24), under(before, 0)]
  // the page goes up with its own motion then, also when a glide of ours is about to arrive; one that is still far goes on, and Reduce Motion is at once
  let h = chat(2000, streaming: true)
  h.g.holding = true
  var held = [h.content(2024)]
  h.g.gliding = true
  h.g.offset = 1290
  held.append(h.content(2048))
  h.g.offset = 600
  held.append(h.content(2072))
  h.g.gliding = false
  h.g.reduceMotion = true
  held.append(h.content(2096))
  out["m6.held"] = held
  pressedScenarios(&out)
}

/// A button of a row is pressed (a card is answered): the finger comes and goes without a drag, and what it stood in gets shorter.
private func pressedScenarios(_ out: inout [String: Any]) {
  let a = chat(2000, streaming: true)
  out["m5.pin"] = [a.pin("m", top: 2000), a.content(2300), a.down(), a.up(), a.shrink(2100), a.content(2200)]
  let b = chat(2000, streaming: true)
  out["m5.resting"] = [b.pin("m", top: 2000), b.content(2300), b.down(), b.shrink(2100), b.up()]
  // they hold words of a row: their own place, with the blank it needs
  let c = chat(2000, streaming: true)
  _ = c.pin("m", top: 2000)
  _ = c.content(2300)
  out["m5.own"] = [c.own(), c.shrink(2100), c.shrink(1900)]
  // with no blank the shorter content is the limit, as it always was
  let d = chat(2000, streaming: true)
  out["m5.noBlank"] = [d.drag(to: 1200), d.up(), d.shrink(1800)]
  // the finger stops a glide to the pin where it is seen: it goes on
  let e = chat(2000, streaming: true)
  _ = e.pin("m", top: 2000)
  e.g.offset = 1600
  out["m5.glide"] = [e.down(), e.up()]
  // a row over the pinned one goes under a resting finger: the list goes with the row; one the finger stopped on its way up waits for the finger
  let r = chat(2000, streaming: true)
  let w = chat(2000, streaming: true)
  _ = w.pin("m", top: 2000)
  w.g.offset = 1600
  out["m5.rowUnderFinger"] = [r.pin("m", top: 2000), r.down(), r.row(1960), r.up(), w.down(), w.row(1960), w.up()]
  // the keyboard lifted the list past the pin and the reply went on under it: a tap moves nothing
  let l = chat(2000, streaming: true)
  _ = l.pin("m", top: 2000)
  _ = l.content(2500)
  out["m5.lifted"] = [l.dock(280), l.content(2650), l.down(), l.up()]
  // the reply and its card have used up the blank: the message still keeps its place when the card goes
  let f = chat(2000, streaming: true)
  _ = f.pin("m", top: 2000)
  out["m5.filled"] = [f.content(2700), f.down(), f.up(), f.shrink(2500), f.content(2560)]
  // the same with the keyboard up: the end stood above it, and no blank is left there
  let k = chat(2000, streaming: true)
  _ = k.pin("m", top: 2000)
  _ = k.content(2500)
  _ = k.dock(280)
  out["m5.filledLifted"] = [k.shrink(2450), k.shrink(2300)]
  // a line under the header comes or goes in the layout that closes the card: the header has put the message at its place already
  for (key, header) in [("m5.filledHeader", CGFloat(144)), ("m5.filledHeaderGone", CGFloat(60))] {
    let h = chat(2000, streaming: true)
    _ = h.pin("m", top: 2000)
    _ = h.content(2700)
    out[key] = h.shrink(2570, header: header)
  }
}
