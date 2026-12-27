// The scroll driver's scenarios for the code review's findings on the core: the mode in the state, a shrink under a kept blank, the dock's own last height, the higher mark, a touch on what the dock draws, and the events a mutant could drop.
import CoreGraphics
import Foundation

func findingScenarios(_ out: inout [String: Any]) {
  // 4: the surface says its mode with every state, so JavaScript guesses none
  let m = chat(2000)
  let word = { (s: Sim) in s.status.mode }
  var modes = [word(m)]
  _ = m.pin("m", top: 2000)
  modes.append(word(m))
  _ = m.down()
  modes.append(word(m))
  _ = m.up()
  _ = m.own()
  modes.append(word(m))
  _ = m.toEnd()
  modes.append(word(m))
  _ = m.drag(to: 300)
  modes.append(word(m))
  out["f4.mode"] = modes

  // 6: free with a blank kept under a pin the reader touched, rows read again and so much shorter that none is in sight: the blank goes and the place is the real end's
  let s = chat(1500)
  out["f6.shrink"] = [s.pin("m", top: 1450), s.own(), s.content(1000), s.content(500), "\(s.inset)", "\(s.reachable)"]

  // 8: a content change and a dock change in one layout: the dock's growth is still seen. The reader is free, 2 pt from the real end.
  let a = chat(1000)
  _ = a.drag(to: 200)
  _ = a.up()
  a.g.offset = 294
  a.g.content = 1002
  a.g.obscured = 420
  out["f8.both"] = [a.send(.content), a.send(.dock)]
  let b = chat(1000)
  _ = b.drag(to: 200)
  _ = b.up()
  b.g.offset = 294
  out["f8.dockOnly"] = [b.dock(420)]

  // 10 and 11: a touch on what the dock draws is not the list's; of two marks of one id the higher one counts
  let list = CGRect(x: 0, y: 0, width: 400, height: 800)
  let composer = CGRect(x: 16, y: 700, width: 368, height: 56)
  let disc = CGRect(x: 340, y: 640, width: 44, height: 44)
  let draws = { (p: CGPoint) in composer.contains(p) || disc.contains(p) }
  out["f10.touch"] = [
    ChatTouch.isOnList(CGPoint(x: 100, y: 300), list: list, dockDraws: draws),
    ChatTouch.isOnList(CGPoint(x: 100, y: 750), list: list, dockDraws: draws),
    ChatTouch.isOnList(CGPoint(x: 360, y: 670), list: list, dockDraws: draws),
    ChatTouch.isOnList(CGPoint(x: 360, y: 670), list: list),
    ChatTouch.isOnList(CGPoint(x: 100, y: 900), list: list, dockDraws: draws),
    ChatTouch.isOnList(CGPoint(x: 8, y: 730), list: list, dockDraws: draws),
  ]
  out["f11.highest"] = [ChatMarkChoice.highest([300, 100, 200]).map { "\($0)" } ?? "nil", ChatMarkChoice.highest([]).map { "\($0)" } ?? "nil"]

  // 12: UIKit's own motion is over (rested) writes in end and in a pin, and leaves a free reader alone; a header change moves a follower and a pin
  let r = chat(2000)
  r.g.offset = 1100
  let rp = chat(2000)
  _ = rp.pin("m", top: 1900)
  rp.g.offset = 1000
  let rf = chat(2000)
  _ = rf.drag(to: 300)
  _ = rf.up()
  out["f12.rested"] = [r.rested(), rp.rested(), rf.rested()]
  let te = chat(2000)
  let tp = chat(2000)
  _ = tp.pin("m", top: 1900)
  out["f12.top"] = [te.top(140), tp.top(140)]
}
