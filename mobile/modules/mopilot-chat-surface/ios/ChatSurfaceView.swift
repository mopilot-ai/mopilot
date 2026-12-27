// The chat's one owner of the list's insets and offset: UIKit's facts go in, ChatScroll decides, the answer is written in the same frame.
import ExpoModulesCore
import UIKit

/// Wraps React Native's ScrollView, full height under the header and the keyboard. Every callback only records a fact and asks for a layout;
/// the decision and the write happen in `layoutSubviews`, after React Native's mount transaction and its own "keep the first visible row"
/// shift and before the frame is drawn, so a second correction in a later frame cannot happen.
final class ChatSurfaceView: ExpoView {
  let onState = EventDispatcher()
  let onSettled = EventDispatcher()

  /// A new value is another chat: start at its end and forget everything.
  var chat = "" {
    didSet {
      guard chat != oldValue else { return }
      startOver = true
      setNeedsLayout()
    }
  }
  /// The height of the header the content passes under.
  var topInset: CGFloat = 0 { didSet { setNeedsLayout() } }
  /// The space between the last row and the dock.
  var gap: CGFloat = ChatScroll.gap { didSet { setNeedsLayout() } }
  /// A turn is running: growth glides, also right after the chat opened.
  var streaming = false
  var enabled = true {
    didSet {
      guard enabled != oldValue else { return }
      if enabled { setNeedsLayout() } else { detach() }
    }
  }

  private(set) var core = ChatScroll()
  private(set) weak var list: UIScrollView?
  private var component: UIView?
  private var listener: ScrollEdges?
  private(set) var contact: ContactRecognizer?
  private var observations: [NSKeyValueObservation] = []
  /// A write of ours is on its way: UIKit's notices about it are not facts.
  private var writing = false
  private var startOver = true
  /// When the chat's first rows were laid out: for a moment after that every change is at once (the saved rows, then the computer's), later ones are followed with a motion.
  private var opened: CFTimeInterval = 0
  private var knownOffset: CGFloat = 0
  /// The offset before this layout: UIKit pulls the list back to its new limit as soon as its content gets shorter, and what was seen until then is where the motion starts.
  private var offsetBefore: CGFloat = 0
  private var cut: CGFloat = 0
  private var seenContent: CGFloat = 0
  private var seenView: CGFloat = 0
  private var seenTop: CGFloat = 0
  private var seenObscured: CGFloat = 0
  var seenRowTop: CGFloat = 0
  /// Where the rows stood after the last layout while the end is followed (see `followRows`).
  private(set) var places: [ChatRowShift.Row] = []
  private var lastStatus: ChatScroll.Status?
  /// The reader's own fling is on (a drag that let go with speed): offset changes then are theirs, not "something else".
  var flung = false
  /// A finger is down or its fling is on, from the moment of the touch (the core hears of it at the next layout).
  var touching = false
  var began: [ChatScroll.Event] = []
  var ended: [ChatScroll.Event] = []
  private var pin: Waiting?
  private var toEndAsked = false
  /// UIKit's own deceleration ended with no finger of ours: what waited for it is written at the next layout.
  var restedAsked = false
  private var watch: BeforeCommit?
  private var glide: Glide?
  var sweepScheduled = false
  /// The scroll views whose `scrollsToTop` the sweep turned off: React Native recycles them for other screens and does not turn it back on.
  let swept = NSHashTable<UIScrollView>.weakObjects()
  var marks: [String: NSHashTable<ChatMarkView>] = [:]
  /// How much of the bottom the dock covers; set by the dock inside the keyboard's animation block.
  private(set) var obscured: CGFloat = 0
  /// The dock's last change was its own (a card, the Changes chip, a running line), not the keyboard's.
  private var dockAlone = false

  /// A command that waits for its row's mark to be mounted, at most a second.
  private struct Waiting {
    let id: String
    let since: CFTimeInterval
  }

  // MARK: JavaScript's three functions

  func pin(_ id: String) {
    mainOnly()
    pin = Waiting(id: id, since: CACurrentMediaTime())
    expireLater()
    setNeedsLayout()
  }

  func toEnd() {
    mainOnly()
    toEndAsked = true
    setNeedsLayout()
  }

  /// A jump from outside (Find, MoMo's card focus), in the list's own coordinates (0 is the top of the content). It leaves following at once, in the
  /// same call, so a growth in the same frame cannot pull the view back. Content starts `topInset` above offset 0.
  func scrollTo(_ y: CGFloat) {
    mainOnly()
    guard list != nil else { return }
    stopGlide()
    step(.scrollTo(y - topInset))
    publish()
  }

  /// The module runs these on the main queue; a call from anywhere else would race the frame's layout on the same state.
  private func mainOnly() {
    #if DEBUG
    dispatchPrecondition(condition: .onQueue(.main))
    #endif
  }

  /// A wait that is over is dropped at the next layout, so ask for one when the second has passed.
  private func expireLater() {
    DispatchQueue.main.asyncAfter(deadline: .now() + 1.05) { [weak self] in self?.setNeedsLayout() }
  }

  // MARK: the dock and the marks

  /// The dock's covered height changed: with the keyboard (`keyboard`: inside its animation block, or at once for the candidate bar), when the list is laid out right
  /// there and moves with it as one, or because something in the dock came or went.
  func dockChanged(obscured value: CGFloat, keyboard: Bool) {
    guard value != obscured else { return }
    obscured = value
    dockAlone = !keyboard
    setNeedsLayout()
    if keyboard { layoutIfNeeded() }
  }

  // MARK: attaching to the list

  override func didMoveToWindow() {
    super.didMoveToWindow()
    if window == nil { pause() } else { setNeedsLayout() }
  }

  /// The surface left the window while React keeps it mounted (a full-screen cover, a swipe back that was cancelled): the glide and the touch state go, the
  /// reader's place, the room and the mode stay, so what comes back is the chat as it was. The full teardown is for unmount, recycling and a list that left.
  private func pause() {
    stopGlide()
    began = []
    ended = []
    flung = false
    touching = false
    polling = false
    pin = nil
    toEndAsked = false
    restedAsked = false
  }

  /// A recycled view serves another mount: it forgets the props of the last one, so a mount with the same chat value still starts at its end.
  override func prepareForRecycle() {
    detach()
    chat = ""
    topInset = 0
    gap = ChatScroll.gap
    streaming = false
    super.prepareForRecycle()
  }

  deinit { detach() }

  private func attach() -> Bool {
    if let held = list {
      if held.isDescendant(of: self) { return true }
      detach()
    }
    guard enabled, let found = Self.findList(in: self) else { return false }
    list = found
    component = found.superview
    let edges = ScrollEdges()
    edges.began = { [weak self] in self?.dragBegan() }
    edges.ended = { [weak self] willDecelerate in self?.dragEnded(willDecelerate: willDecelerate) }
    edges.decelerated = { [weak self] in self?.glideOver() }
    edges.scrolledToTop = { [weak self] in self?.setNeedsLayout() }
    listener = edges
    // React Native's component view fans the delegate's calls out to listeners (the selector, so no C++ headers)
    let add = NSSelectorFromString("addScrollListener:")
    if let component, component.responds(to: add) { component.perform(add, with: edges) }
    observations = [
      found.observe(\.contentOffset, options: []) { [weak self] _, _ in self?.noticed(offset: true) },
      found.observe(\.contentSize, options: []) { [weak self] _, _ in self?.noticed(offset: false) },
    ]
    let touch = ContactRecognizer()
    touch.onList = { [weak self] point in self?.isOnList(point) ?? false }
    touch.down = { [weak self] in self?.fingerDown() }
    touch.up = { [weak self] in self?.fingerUp() }
    addGestureRecognizer(touch)
    contact = touch
    watch = BeforeCommit { [weak self] in self?.lookAtPin() }
    NotificationCenter.default.addObserver(self, selector: #selector(becameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    startOver = true
    return true
  }

  /// Everything undone: Fabric reuses scroll views for other screens, so none may keep our observers, listener, recognizer or insets.
  func detach() {
    stopGlide()
    NotificationCenter.default.removeObserver(self)
    observations.forEach { $0.invalidate() }
    observations = []
    watch = nil
    if let component, let listener {
      let remove = NSSelectorFromString("removeScrollListener:")
      if component.responds(to: remove) { component.perform(remove, with: listener) }
    }
    listener = nil
    if let contact { removeGestureRecognizer(contact) }
    contact = nil
    if let list {
      list.contentInset = .zero
      list.verticalScrollIndicatorInsets = .zero
    }
    for scroll in swept.allObjects { scroll.scrollsToTop = true }
    swept.removeAllObjects()
    list = nil
    component = nil
    core = ChatScroll()
    began = []
    ended = []
    pin = nil
    toEndAsked = false
    restedAsked = false
    flung = false
    lastStatus = nil
    touching = false
    startOver = true
  }

  // MARK: facts

  /// Something UIKit or React Native did to the list. Content size set in this run-loop turn means an offset change in the same turn is
  /// React Native keeping the first visible row (it writes the offset inside the mount transaction), never "something else".
  private func noticed(offset: Bool) {
    if !offset { contentTouched = true }
    if !writing {
      if offset { settleIfStill() }
      setNeedsLayout()
    }
  }
  var contentTouched = false
  var polling = false

  // MARK: the frame

  private func geometry() -> ChatScroll.Geometry {
    guard let list else { return ChatScroll.Geometry(content: 0, view: 0, top: 0, obscured: 0, offset: 0) }
    return ChatScroll.Geometry(
      content: list.contentSize.height, view: list.bounds.height, top: topInset, obscured: obscured, gap: gap,
      offset: list.contentOffset.y, streaming: streaming || CACurrentMediaTime() - opened > 1, reduceMotion: UIAccessibility.isReduceMotionEnabled,
      tracking: list.isTracking || list.isDragging, decelerating: list.isDecelerating,
      sudden: dockAlone && UIView.inheritedAnimationDuration == 0, gliding: glide != nil)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard attach(), let list else { return }
    keepStatusBarTapForList()
    if startOver {
      startOver = false
      stopGlide()
      began = []
      ended = []
      pin = nil
      toEndAsked = false
      restedAsked = false
      flung = false
      touching = false
      step(.newChat)
      seenContent = list.contentSize.height
      seenView = list.bounds.height
      seenTop = topInset
      seenObscured = obscured
    }
    offsetBefore = knownOffset
    // in the order they happened: a finger came down, the offset moved, the geometry changed, a command came, the finger let go
    for event in began.drain() { step(event) }
    let shifted = followRows(list)
    classifyOffset(list)
    // before any write of ours in this layout
    cut = heldBack()
    if seenTop != topInset {
      let from = seenTop
      seenTop = topInset
      step(.topChanged(from: from))
    }
    if seenView != list.bounds.height {
      seenView = list.bounds.height
      step(.resized)
    }
    if shifted || seenContent != list.contentSize.height {
      step(.content)
      seenContent = list.contentSize.height
    }
    contentTouched = false
    if seenObscured != obscured {
      seenObscured = obscured
      step(.dock)
    }
    // the pinned row's own place, after the content: the room it needs is worked out from the new content
    if case .pinned(let id) = core.mode, let top = rowTop(id), abs(top - seenRowTop) > 0.5 {
      seenRowTop = top
      step(.rowMoved(top))
    }
    if case .pinned(let id) = core.mode, rowTop(id) == nil { step(.pinLost) }
    if restedAsked {
      restedAsked = false
      if !list.isTracking, !list.isDragging, !list.isDecelerating { step(.rested) }
    }
    commands()
    for event in ended.drain() {
      step(event)
      onSettled([:])
    }
    places = core.mode == .end || core.holdsPlace ? rows(of: list) : []
    publish()
  }

  /// A page joined above the rows in sight, or something above them changed its height: the list goes with the rows in the same frame, so nothing moves on the
  /// screen, and what is left of the change is what happened at the end. In the reader's own place React Native does this, under a pin the pinned row's own rule.
  private func followRows(_ list: UIScrollView) -> Bool {
    guard core.mode == .end, seenContent != list.contentSize.height, !places.isEmpty else { return false }
    let shift = ChatRowShift.by(from: places, to: rows(of: list), sight: offsetBefore + topInset)
    guard abs(shift) > 0.5 else { return false }
    step(.rowsShifted(shift))
    offsetBefore += shift
    seenContent += shift
    return true
  }

  /// What moved the offset since the last frame: the reader (finger or fling), React Native keeping the first visible row (it moved together
  /// with the content), or something else (status bar tap, VoiceOver, Find). Our own writes were noted when they were made.
  private func classifyOffset(_ list: UIScrollView) {
    let y = list.contentOffset.y
    guard abs(y - knownOffset) > 0.01 else { return }
    knownOffset = y
    if list.isTracking || list.isDragging || (flung && list.isDecelerating) {
      step(.userMoved)
    } else if !contentTouched, seenContent == list.contentSize.height {
      // not ours (every write of ours sets `knownOffset`), not the reader's, and not a shift that came with a content change
      step(.movedElsewhere)
    }
  }

  private func commands() {
    if let wanted = pin {
      if let top = rowTop(wanted.id) {
        pin = nil
        seenRowTop = top
        step(.pin(id: wanted.id, rowTop: top))
      } else if CACurrentMediaTime() - wanted.since > 1 {
        // dropped: JavaScript already counts the list as pinned, so it is told the mode again whatever it is
        pin = nil
        lastStatus = nil
      }
    }
    if toEndAsked {
      toEndAsked = false
      step(.toEnd)
    }
  }

  private func step(_ event: ChatScroll.Event) {
    var g = geometry()
    var under: [UIView] = []
    switch event {
    case .settled: g.selecting = list?.wordsSelected ?? false
    case .rowsShifted: g.offset = offsetBefore
    case .content where core.mode == .end:
      g.selecting = list?.wordsSelected ?? false
      under = viewsUnder(grew: g.content - seenContent)
      g.holding = !under.isEmpty
      if g.content < seenContent { g.offset = max(g.offset, offsetBefore) }
    case .content: g.cut = cut
    case .newChat: opened = CACurrentMediaTime()
    default: break
    }
    if core.fresh { opened = CACurrentMediaTime() }
    let answer = core.apply(event, g)
    write(answer, g)
    if answer.move == .ease { under.forEach { ease($0.layer, "position.y", from: seenContent - g.content) } }
    // the event may have handed the list to the reader (a drag, something else moved it, the pin was lost): a glide of ours ends in the same frame
    if glide != nil, core.glideTarget(geometry()) == nil { stopGlide() }
  }

  /// How far UIKit held the list back from its place when the content got shorter over a blank (a card was answered). The rows in sight say where that place
  /// is now: React Native may have moved the offset with rows above them.
  private func heldBack() -> CGFloat {
    guard let list, core.holdsPlace, list.contentSize.height < seenContent, !list.isDragging, !list.isDecelerating else { return 0 }
    let place = offsetBefore + ChatRowShift.by(from: places, to: rows(of: list), sight: offsetBefore + topInset)
    return place - list.contentOffset.y > 0.5 ? place - list.contentOffset.y : 0
  }

  private func write(_ answer: ChatScroll.Answer, _ g: ChatScroll.Geometry) {
    guard let list else { return }
    writing = true
    defer { writing = false }
    let inset = UIEdgeInsets(top: answer.insetTop, left: 0, bottom: answer.insetBottom, right: 0)
    if list.contentInset != inset {
      list.contentInset = inset
      list.verticalScrollIndicatorInsets = UIEdgeInsets(top: answer.insetTop, left: 0, bottom: g.bottom, right: 0)
    }
    knownOffset = list.contentOffset.y
    guard let target = answer.offset else { return }
    switch answer.move {
    case .none: break
    // a glide of ours goes on from there with the speed it has
    case .along: setOffset(target)
    case .now, .withKeyboard:
      cutUIKitMotion(answer)
      // inside the keyboard's animation block this write rides it; a glide that is running stops where it is seen
      stopGlide()
      setOffset(target)
    case .glide:
      cutUIKitMotion(answer)
      if let first = answer.jumpFirst { setOffset(first) }
      startGlide()
    case .ease:
      cutUIKitMotion(answer)
      stopGlide()
      setOffset(target)
      ease(list.layer, "bounds.origin.y", from: g.offset - target)
    }
  }

  /// The offset is at its place; what is seen starts `distance` away (more: further down the content) and moves there with the glide's spring. It is added on top of
  /// the offset by the render server, so UIKit's limit, a growth and a finger meanwhile see the real offset, and several add up.
  private func ease(_ layer: CALayer, _ key: String, from distance: CGFloat) {
    let motion = CASpringAnimation(keyPath: key)
    motion.isAdditive = true
    motion.fromValue = distance
    motion.toValue = 0
    motion.mass = 1
    motion.stiffness = ChatSpring.omega * ChatSpring.omega
    motion.damping = 2 * ChatSpring.omega
    motion.duration = motion.settlingDuration
    layer.add(motion, forKey: nil)
  }

  /// UIKit's own deceleration or animation would run on toward its old target after our write: it is stopped where it is first.
  private func cutUIKitMotion(_ answer: ChatScroll.Answer) {
    guard answer.stopsUIKit, let list, list.isDecelerating else { return }
    list.setContentOffset(list.contentOffset, animated: false)
  }

  private func setOffset(_ y: CGFloat) {
    guard let list else { return }
    list.contentOffset = CGPoint(x: list.contentOffset.x, y: y)
    // UIKit keeps whole pixels: remembered is what it holds, or a layout in the middle of a glide takes the rounding for somebody else's move and drops the pin
    knownOffset = list.contentOffset.y
  }

  private func publish() {
    guard list != nil else { return }
    let status = core.status(geometry(), gliding: glide != nil)
    guard status != lastStatus else { return }
    lastStatus = status
    onState(["following": status.following, "away": status.away, "mode": status.mode])
  }

  // MARK: the glide

  private func startGlide() {
    if glide == nil { glide = Glide { [weak self] dt in self?.tick(dt) } }
  }

  func stopGlide() {
    glide?.stop()
    glide = nil
  }

  /// One frame of the glide: the target is read again, the spring moves the offset, and the velocity it had is kept when the target moved.
  private func tick(_ dt: CGFloat) {
    // the rows changed since the last layout: the list goes with the ones that moved before the spring takes its step
    if contentTouched { layoutIfNeeded() }
    guard list != nil, let glide else { return }
    let g = geometry()
    // the reader owns the list now: a glide that outlived that would drag them to the end
    guard let target = core.glideTarget(g) else {
      stopGlide()
      return
    }
    writing = true
    defer { writing = false }
    // the spring's own position, unless something else moved the offset (more than the pixel rounding) since the last frame
    var from = g.offset
    if let own = glide.position, abs(own - g.offset) <= 1.5 { from = own }
    let r = ChatSpring.step(position: from, velocity: glide.velocity, target: target, dt: dt)
    glide.velocity = r.velocity
    glide.position = r.position
    setOffset(r.position)
    if r.done {
      stopGlide()
      publish()
    }
  }
}
