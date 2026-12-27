// Drives ChatScroll.swift on a Mac: short scripts of events, each step printed as "offset room mode move", and the spring's numbers. Prints one JSON object for tests/phoneChatScroll.test.ts.
import CoreGraphics
import Foundation

var out: [String: Any] = [:]

// MARK: table, one case per cell

// content grew
do {
  let s = chat(2000)
  out["grew.end"] = [s.content(2060)]
  s.g.streaming = true
  out["grew.end.streaming"] = [s.content(2100)]
  s.g.reduceMotion = true
  out["grew.end.reduceMotion"] = [s.content(2140)]
}
do {
  // sent: the row at 2000 stands at the top, room fills the rest of the screen; the reply grows under it and the room shrinks, the view is still
  let s = chat(2000, streaming: true)
  out["grew.pinned"] = [s.pin("m", top: 2000), s.content(2100), s.content(2400), s.content(3200)]
}
do {
  let s = chat(2000)
  out["grew.free"] = [s.drag(to: 700), s.up(), s.content(2100), s.content(2400)]
}
// content shrank
do {
  let s = chat(2000)
  out["shrank.end"] = [s.content(1700)]
  let f = chat(2000)
  out["shrank.free"] = [f.drag(to: 1100), f.up(), f.content(1900), f.content(1500)]
  let p = chat(2000)
  out["shrank.pinned"] = [p.pin("m", top: 1900), p.content(2100), p.content(2000), p.content(1950)]
}
// the pinned row moved
do {
  let s = chat(2000)
  out["rowMoved.small"] = [s.pin("m", top: 1900), s.row(1990), s.row(1950)]
  let t = chat(2000)
  out["rowMoved.lost"] = [t.pin("m", top: 1900), t.row(2100), t.row(2262), t.content(2400)]
  let u = chat(2000)
  out["rowMoved.notPinned"] = [u.row(2500), u.drag(to: 500), u.row(3000)]
}
// the dock grew or shrank
do {
  let s = chat(2000)
  out["dock.end"] = [s.dock(420), s.dock(80), s.dock(110), s.dock(80)]
  // the real end in sight, pinned with room: nothing moves while room is above the dock
  let p = chat(2000)
  out["dock.pinned.roomLeft"] = [p.pin("m", top: 2000), p.dock(420), p.dock(80)]
  // pinned, but the reply has grown past the screen: the end is out of sight, so nothing moves
  let q = chat(2000, streaming: true)
  out["dock.pinned.endOut"] = [q.pin("m", top: 2000), q.content(4000), q.dock(420), q.dock(80)]
  // free, from a pin whose room is still under the content: the end is in sight, the offset is past it, nothing moves
  let f = chat(2000)
  out["dock.free.roomLeft"] = [f.pin("m", top: 2000), f.own(), f.dock(420), f.dock(80)]
  // free and 6 pt above the real end: out of sight (the last row is under the dock), nothing moves
  let g = chat(2000)
  out["dock.free.justOut"] = [g.drag(to: 1290), g.up(), g.dock(420), g.dock(80)]
  // free well above the end: nothing moves
  let h = chat(2000)
  out["dock.free.away"] = [h.drag(to: 600), h.up(), h.dock(420), h.dock(80), h.dock(140)]
}
// finger down, drag, glide over
do {
  let s = chat(2000, streaming: true)
  out["finger.end"] = [s.down(), s.content(2080), s.dock(300), s.up()]
  let p = chat(2000)
  out["finger.pinned"] = [p.pin("m", top: 2000), p.down(), p.content(2500), p.up()]
  let d = chat(2000)
  out["drag.end"] = [d.drag(to: 1290)]
  let e = chat(2000)
  out["drag.pinned"] = [e.pin("m", top: 2000), e.drag(to: 1500), e.content(2600)]
}
// moved by something else
do {
  let s = chat(2000)
  out["else.end.away"] = [s.other(to: 100)]
  let t = chat(2000)
  out["else.end.stays"] = [t.other(to: 1294)]
  let u = chat(2000)
  out["else.pinned"] = [u.pin("m", top: 2000), u.other(to: 1000)]
  let v = chat(2000)
  out["else.free"] = [v.drag(to: 100), v.up(), v.other(to: 1292), v.content(2200)]
  let w = chat(2000)
  out["else.free.notYet"] = [w.drag(to: 100), w.up(), w.other(to: 1280), w.content(2200)]
}
// pin, toEnd
do {
  let s = chat(2000)
  out["pin.fromEnd"] = [s.content(2100), s.pin("m", top: 2060)]
  let f = chat(2000)
  out["pin.fromFree"] = [f.drag(to: 300), f.up(), f.pin("m", top: 2060)]
  let e = chat(2000)
  out["pin.farGlide"] = [e.drag(to: -100), e.up(), e.pin("m", top: 2060), "jumps=\(e.jumps.map { Int($0) })"]
  let t = chat(2000)
  out["toEnd.fromPinned"] = [t.pin("m", top: 2000), t.toEnd()]
  let u = chat(2000)
  out["toEnd.fromFree"] = [u.drag(to: 300), u.up(), u.toEnd()]
  let w = chat(2000)
  out["toEnd.alreadyThere"] = [w.toEnd()]
  // scrollTo (a jump from outside) and pinLost (the pinned row is gone)
  let j = Sim()
  out["scrollTo.leavesEnd"] = [j.open(1500), j.scrollTo(300), j.content(1700)]
  let j2 = Sim()
  out["scrollTo.toEnd"] = [j2.open(1500), j2.scrollTo(300), j2.scrollTo(900), j2.content(1700)]
  let pl = Sim()
  out["pinLost.clamps"] = [pl.open(1500), pl.pin("m", top: 1300), pl.content(900), pl.pinLost(), pl.content(1000)]
  let pl2 = Sim()
  out["pinLost.notPinned"] = [pl2.open(1500), pl2.pinLost()]
}
// the list's size
do {
  let s = chat(2000)
  out["resize.end"] = [s.resize(700)]
  let p = chat(2000)
  out["resize.pinned"] = [p.pin("m", top: 1900), p.resize(700)]
  let f = chat(2000)
  out["resize.free"] = [f.drag(to: 1200), f.up(), f.resize(900), f.resize(700)]
}
// another chat
do {
  let s = chat(2000)
  out["newChat"] = [s.pin("m", top: 2000), s.drag(to: 300), s.open(5000), s.open(300)]
}

// MARK: behaviours of section 8 that the core decides

// 1 a chat opens at its end in its first frame: short, long, saved rows then the computer's rows, a running reply that does not fill the screen
do {
  let short = Sim()
  let long = Sim()
  let a = Sim(); a.g.streaming = true
  let b = Sim(); b.g.streaming = true
  out["b1.short"] = [short.open(300)]
  out["b1.long"] = [long.open(0), long.content(30000)]
  // saved rows, then the computer's rows: both land at the end, the second glides (it is streaming) after a jump to one view before it
  out["b1.savedThenComputer"] = [a.open(900), a.content(30000), "jumps=\(a.jumps.map { Int($0) })"]
  out["b1.runningShort"] = [b.open(0), b.content(120), b.content(400), b.content(900)]
}
// 2 following a running reply: the last line stays in sight and each step is small
do {
  let s = chat(2000, streaming: true)
  var steps: [String] = []
  var c: CGFloat = 2000
  for _ in 0..<6 { c += 3; steps.append(s.content(c)) }
  out["b2.follow"] = steps
}
// 3 any drag up leaves the end; then nothing that arrives moves it
do {
  let s = chat(2000, streaming: true)
  out["b3.drag"] = [s.drag(to: 1250), s.content(2100), s.dock(300), s.content(2500), s.up(), s.content(2600)]
}
// 4 the list can always be scrolled up while a reply streams: a drag begun between two growths wins
do {
  let s = chat(2000, streaming: true)
  out["b4.scrollUp"] = [s.content(2020), s.drag(to: 1250), s.content(2040), s.move(to: 1000), s.content(2060), s.up()]
}
// 5 a finger resting holds; letting go catches up
do {
  let s = chat(2000, streaming: true)
  out["b5.rest"] = [s.down(), s.content(2200), s.content(2400), s.up()]
}
// 6 within 4 pt follows again, 5 or more does not
do {
  let a = chat(2000)
  let b = chat(2000)
  out["b6.within4"] = [a.drag(to: 1000), a.move(to: 1292), a.up(), a.content(2100)]
  out["b6.five"] = [b.drag(to: 1000), b.move(to: 1291), b.up(), b.content(2100)]
}
// 7 keyboard open, close, candidate bar, at the end; scrolled up nothing moves. Distance last row to dock: realEnd - y = 0 after every step
do {
  let s = chat(2000)
  var steps: [String] = []
  var dist: [Int] = []
  for o in [80, 420, 470, 420, 80] as [CGFloat] { steps.append(s.dock(o)); dist.append(Int(s.g.realEnd - s.g.offset)) }
  out["b7.keyboard"] = steps
  out["b7.distance"] = dist
  let u = chat(2000)
  out["b7.scrolledUp"] = [u.drag(to: 600), u.up(), u.dock(420), u.dock(470), u.dock(80)]
}
// 8 typing a second and third line
do {
  let s = chat(2000)
  let u = chat(2000)
  out["b8.lines"] = [s.dock(420), s.dock(446), s.dock(472)]
  out["b8.scrolledUp"] = [u.drag(to: 600), u.up(), u.dock(106), u.dock(132)]
}
// 9 the Changes chip or the running line appears: at the end it moves with the dock, elsewhere nobody
do {
  let s = chat(2000)
  let u = chat(2000)
  out["b9.chip"] = [s.dock(116), s.dock(80)]
  out["b9.chip.away"] = [u.drag(to: 500), u.up(), u.dock(116), u.dock(80)]
}
// 10 send: the message stands at the top, the reply grows under it, the view is still; the disc shows once the reply's end is more than 80 under the composer
do {
  let s = chat(2000, streaming: true)
  var steps: [String] = []
  var disc: [Bool] = []
  steps.append(s.content(2060)) // the new bubble
  steps.append(s.pin("m", top: 2000))
  disc.append(s.status.away)
  for c in [2100, 2500, 2800, 2900, 3100] as [CGFloat] {
    steps.append(s.content(c))
    disc.append(s.status.away)
  }
  out["b10.send"] = steps
  out["b10.disc"] = disc
  out["b10.inset"] = [Int(s.inset)]
}
// 11 send again while room is still there; send with the keyboard up; a five-line text
do {
  let s = chat(2000, streaming: true)
  out["b11.again"] = [s.pin("a", top: 2000), s.content(2100), s.pin("b", top: 2150), s.content(2300)]
  let k = chat(2000)
  k.g.obscured = 420
  out["b11.keyboardUp"] = [k.send(.dock), k.pin("m", top: 2000), k.dock(80), k.dock(420)]
  let five = chat(2000)
  out["b11.fiveLines"] = [five.dock(190), five.content(2200), five.pin("m", top: 2150), five.dock(80)]
}
// 12 rows read again and ending higher: never a blank screen
do {
  let s = chat(3000)
  let f = chat(3000)
  out["b12.reread"] = [s.content(1500), s.content(3000)]
  out["b12.reread.free"] = [f.drag(to: 2200), f.up(), f.content(1500), f.content(3000)]
}
// 13 rows joined above: React Native shifts the offset by the same amount before we look
do {
  let s = chat(2000)
  s.g.offset += 600
  out["b13.follow"] = [s.content(2600)]
  let f = chat(2000)
  out["b13.free"] = [f.drag(to: 700), f.up(), { f.g.offset += 600; return f.content(2600) }()]
  let p = chat(2000)
  out["b13.pinned"] = [p.pin("m", top: 1900), { p.g.offset += 50; p.g.content = 2050; return p.row(1950) }(), { p.g.offset += 600; p.g.content = 2650; return p.row(2550) }()]
}
// 14 find, a quote, the status bar, VoiceOver win over following
do {
  let s = chat(2000, streaming: true)
  out["b14.wins"] = [s.other(to: 200), s.content(2100), s.content(2200)]
}
// 15 app to the background during a drag or a glide and back: the view sends the end of the touch, and the list settles where it is
do {
  let s = chat(2000, streaming: true)
  out["b15.background"] = [s.down(), s.drag(to: 800), s.content(2100), s.up(), s.content(2200)]
  let t = chat(2000, streaming: true)
  out["b15.backgroundAtEnd"] = [t.down(), t.content(2100), t.up()]
}
// 17 iPad window resize keeps the end or the first visible row
do {
  let s = chat(2000)
  let f = chat(2000)
  out["b17.resize"] = [s.resize(1000), s.resize(600)]
  out["b17.resize.free"] = [f.drag(to: 900), f.up(), f.resize(1000), f.resize(600)]
}
// 18 reduce motion: every move at once, the keyboard keeps the system's animation; Dynamic Type is content growth
do {
  let s = chat(2000, streaming: true)
  s.g.reduceMotion = true
  out["b18.reduceMotion"] = [s.content(2100), s.dock(420), s.drag(to: 300), s.up(), s.toEnd(), s.pin("m", top: 2200)]
}

reviewScenarios(&out)
gapScenarios(&out)
findingScenarios(&out)
measuredScenarios(&out)

// MARK: status and glide target
do {
  let s = chat(2000)
  out["status.end"] = ["\(s.status)"]
  _ = s.drag(to: 1200)
  out["status.away"] = ["\(s.status)", "\(s.core.status(s.g, gliding: true))"]
  // free: the reader owns the list, there is no target
  out["glideTarget.free"] = [s.target]
  let e = chat(2000)
  out["glideTarget"] = [e.target]
  _ = e.pin("m", top: 2000)
  out["glideTarget.pinned"] = [e.target]
}

// MARK: spring
do {
  var x: CGFloat = 0, v: CGFloat = 0
  var frames = 0
  var maxPast: CGFloat = 0
  var settled = false
  var monotone = true
  var last: CGFloat = 0
  while frames < 600 && !settled {
    let r = ChatSpring.step(position: x, velocity: v, target: 1000, dt: 1.0 / 120)
    x = r.position; v = r.velocity; settled = r.done; frames += 1
    maxPast = max(maxPast, x - 1000)
    if x < last { monotone = false }
    last = x
  }
  out["spring.frames"] = frames
  out["spring.final"] = Int(x)
  out["spring.maxPast"] = Double(maxPast)
  out["spring.monotone"] = monotone
}
do {
  // the same motion in one big step and in two halves lands in the same place
  let one = ChatSpring.step(position: 0, velocity: 200, target: 500, dt: 0.1)
  let h1 = ChatSpring.step(position: 0, velocity: 200, target: 500, dt: 0.05)
  let h2 = ChatSpring.step(position: h1.position, velocity: h1.velocity, target: 500, dt: 0.05)
  out["spring.exactDx"] = Double(abs(one.position - h2.position))
  out["spring.exactDv"] = Double(abs(one.velocity - h2.velocity))
}
do {
  // the target moves while the offset is flying: the speed it had is kept, and it only speeds on toward the new target
  var x: CGFloat = 0, v: CGFloat = 0
  for _ in 0..<12 { let r = ChatSpring.step(position: x, velocity: v, target: 1000, dt: 1.0 / 120); x = r.position; v = r.velocity }
  let before = v
  let r = ChatSpring.step(position: x, velocity: v, target: 1400, dt: 1.0 / 120)
  out["spring.retarget"] = [Double(before), Double(r.velocity), Double(r.position - x)]
  var past: CGFloat = 0
  var y = x, w = v
  for _ in 0..<2000 {
    let q = ChatSpring.step(position: y, velocity: w, target: 1400, dt: 1.0 / 120)
    y = q.position; w = q.velocity; past = max(past, y - 1400)
    if q.done { break }
  }
  out["spring.retarget.past"] = Double(past)
  // a target that moves back behind a fast offset: it may not pass it by more than half a point
  var p: CGFloat = 0, u: CGFloat = 3000
  var worst: CGFloat = 0
  for _ in 0..<600 {
    let q = ChatSpring.step(position: p, velocity: u, target: 40, dt: 1.0 / 120)
    p = q.position; u = q.velocity; worst = max(worst, p - 40)
    if q.done { break }
  }
  out["spring.fastPast"] = Double(worst)
  out["spring.endsAt"] = Double(p)
}
do {
  let r = ChatSpring.step(position: 100.1, velocity: 2, target: 100, dt: 1.0 / 120)
  out["spring.rest"] = [r.done, Double(r.position), Double(r.velocity)]
  let m = ChatSpring.step(position: 100.1, velocity: 50, target: 100, dt: 1.0 / 120)
  out["spring.notRest"] = m.done
}

do {
  // the constants themselves: the first step of a fall, and where rest starts
  let one = ChatSpring.step(position: 0, velocity: 0, target: 100, dt: 1.0 / 60)
  out["spring.firstStep"] = [Double(one.position), Double(one.velocity)]
  out["spring.restDistance"] = [ChatSpring.step(position: 100.3, velocity: 0, target: 100, dt: 1.0 / 120).done, ChatSpring.step(position: 100.2, velocity: 0, target: 100, dt: 0.0001).done]
  out["spring.restSpeed"] = [ChatSpring.step(position: 100.05, velocity: 6, target: 100, dt: 0.0001).done, ChatSpring.step(position: 100.05, velocity: 4, target: 100, dt: 0.0001).done]
  out["spring.constants"] = [Double(ChatSpring.omega), Double(ChatSpring.restDistance), Double(ChatSpring.restSpeed), Double(ChatSpring.overshoot), ChatSpring.longestFrame]
}

let data = try JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
print(String(data: data, encoding: .utf8)!)
