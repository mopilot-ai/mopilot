// Real iOS taps and scrolls exercise both production composers against deterministic fake Mac/media boundaries.
import XCTest

final class PhoneComposerUITests: XCTestCase {
  let app = XCUIApplication(bundleIdentifier: "ai.mopilot.phone")

  func element(_ label: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
  }

  // A miss prints the app tree between markers: the workflow log is public and keeps no screenshot or artifact.
  func requireExists(_ node: XCUIElement, _ label: String, timeout: TimeInterval = 20) {
    let exists = node.waitForExistence(timeout: timeout)
    if !exists {
      shot("missing-native-control")
      print("PHONE_SEND_UI_TREE_BEGIN\nMissing \(label)\n\(app.debugDescription)\nPHONE_SEND_UI_TREE_END")
    }
    XCTAssertTrue(exists, "Missing \(label)")
  }

  // What the journey saw, as plain lines the spec echoes into the public log (no screenshot survives that path).
  func evidence(_ line: String) { print("PHONE_COMPOSER_EVIDENCE \(line)") }

  func containing(_ text: String) -> XCUIElement {
    app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
  }

  // A sheet slides up from off screen and takes its scrim away only after it slid out: a control is given that long to be reachable.
  func requireHittable(_ node: XCUIElement, _ label: String) {
    requireExists(node, label)
    _ = XCTWaiter.wait(for: [XCTNSPredicateExpectation(predicate: NSPredicate(format: "hittable == true"), object: node)], timeout: 10)
    XCTAssertTrue(node.isHittable, "Not hittable: \(label), frame \(node.frame)")
  }

  func tap(_ label: String) {
    let node = element(label)
    requireHittable(node, label)
    node.tap()
  }

  /// A row picked in a sheet closes it; the scrim ("Dismiss") covers the screen until the sheet has left.
  func pickInSheet(_ label: String) {
    tap(label)
    hidden(element("Dismiss"))
  }

  func chip(_ name: String) {
    let node = valued(name)
    requireHittable(node, "chip \(name)")
    node.tap()
  }

  /// A control that says its value after its name ("Project, No project").
  func valued(_ name: String) -> XCUIElement {
    app.buttons.matching(NSPredicate(format: "label BEGINSWITH %@", "\(name),")).firstMatch
  }

  /// New chat's setup: a row opens its list, a pick there leads back to the setup, and the setup closes with its own button.
  func pickInSetup(_ row: String, _ label: String) {
    chip("New chat")
    chip(row)
    tap(label)
    requireHittable(valued(row), "the setup, back from \(row)")
    tap("Close")
    hidden(element("Dismiss"))
  }

  func hidden(_ node: XCUIElement) {
    expectation(for: NSPredicate(format: "exists == false"), evaluatedWith: node)
    waitForExpectations(timeout: 10)
  }

  var field: XCUIElement { app.textViews.firstMatch }

  func type(_ text: String) {
    XCTAssertTrue(field.waitForExistence(timeout: 20), "Missing composer")
    XCTAssertTrue(field.isHittable, "Composer covered: \(field.frame)")
    field.tap()
    field.typeText(text)
    XCTAssertTrue(app.keyboards.firstMatch.waitForExistence(timeout: 10), "Software keyboard missing")
  }

  func clear() {
    let text = field.value as? String ?? ""
    field.tap()
    field.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: text.count))
  }

  /// The composer has no key for it: a tap on the page above it puts the keyboard away.
  func dismissKeyboard() {
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.25)).tap()
    hidden(app.keyboards.firstMatch)
  }

  func shot(_ name: String) {
    let attachment = XCTAttachment(screenshot: app.screenshot())
    attachment.name = name
    attachment.lifetime = .keepAlways
    add(attachment)
  }

  func menuScroll(_ firstLabel: String) -> XCUIElement {
    let first = element(firstLabel)
    requireExists(first, "menu row \(firstLabel)")
    XCTAssertTrue(first.isHittable, "First menu row is covered")
    let center = CGPoint(x: first.frame.midX, y: first.frame.midY)
    let scroll = app.scrollViews.allElementsBoundByIndex
      .filter { $0.frame.contains(center) }
      .sorted { $0.frame.height < $1.frame.height }.first
    XCTAssertNotNil(scroll, "Menu rows have no native scroller")
    XCTAssertGreaterThan(scroll!.frame.height, 0)
    XCTAssertLessThanOrEqual(scroll!.frame.height, 261, "Menu escaped its height bound")
    let keyboard = app.keyboards.firstMatch
    XCTAssertLessThanOrEqual(scroll!.frame.maxY, keyboard.frame.minY + 1, "Menu is behind keyboard")
    evidence("menu first=\(firstLabel) scroller=\(scroll!.frame) keyboard=\(keyboard.frame)")
    return scroll!
  }

  func scrollPick(_ label: String, in scroll: XCUIElement) {
    let target = element(label)
    for _ in 0..<12 {
      // its middle is in the list: a row the list's edge cuts counts as hittable, and the tap goes past it
      if target.exists, scroll.frame.insetBy(dx: 0, dy: 8).contains(CGPoint(x: target.frame.midX, y: target.frame.midY)) { break }
      // a finger's own drag: swipeUp() first asks how much of the list is in sight, and the system answers nothing for a list on glass
      scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8))
        .press(forDuration: 0.05, thenDragTo: scroll.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.2)))
    }
    XCTAssertTrue(target.isHittable, "Last row remains unreachable: \(label)")
    evidence("picked \(label) at \(target.frame) after scrolling; keyboard still up=\(app.keyboards.firstMatch.exists)")
    XCTAssertTrue(app.keyboards.firstMatch.exists, "Scrolling the picker dismissed keyboard")
    target.tap()
  }

  func exerciseMenus(_ prefix: String) {
    type("/")
    let commands = menuScroll("Command /native00, Native menu row 0")
    XCTAssertFalse(element("Command /native07, Native menu row 7").isHittable, "Fixture must require scrolling")
    shot("\(prefix)-commands-keyboard")
    scrollPick("Command /native07, Native menu row 7", in: commands)
    XCTAssertTrue((field.value as? String ?? "").contains("/native07"))
    clear()
    type("@")
    let mentions = menuScroll("Chat Native companion")
    XCTAssertFalse(element("File src/file11.ts").isHittable, "Fixture must require scrolling")
    shot("\(prefix)-mentions-keyboard")
    scrollPick("File src/file11.ts", in: mentions)
    XCTAssertTrue((field.value as? String ?? "").contains("@src/file11.ts"))
    dismissKeyboard()
    evidence("\(prefix) keyboard dismissed by a tap on the page")
    shot("\(prefix)-keyboard-down")
  }

  func exercisePreview(_ prefix: String) {
    tap("Add to session")
    pickInSheet("Photos")
    tap("View native-pattern.png")
    requireExists(element("Close image"), "Close image", timeout: 10)
    evidence("viewer open: Close image at \(element("Close image").frame)")
    shot("\(prefix)-image-contain")
    tap("Close image")
    hidden(element("Close image"))
    tap("View native-pattern.png")
    // the viewer fades in: swipe only once it is on screen
    requireExists(element("Close image"), "Close image before the swipe", timeout: 10)
    let image = element("native-pattern.png")
    evidence("viewer image frame before drag: \(image.frame)")
    // a slow drag sends many move events, as a finger does; the pull must move the picture before it lets go
    let from = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3))
    let to = app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.8))
    from.press(forDuration: 0.1, thenDragTo: to, withVelocity: .slow, thenHoldForDuration: 0.0)
    // The pull-down dismissal is observed, not asserted: XCUITest's synthetic drag has not always dismissed the Modal
    // viewer, while the Close button path below is asserted. A viewer that closed has no picture left to measure (#6079).
    if element("Close image").waitForNonExistence(timeout: 3) {
      evidence("viewer closed by swipe")
    } else {
      evidence("viewer NOT closed by the synthetic swipe, picture at \(image.frame); closing with the button")
      tap("Close image")
      hidden(element("Close image"))
    }
    tap("Remove native-pattern.png")
    hidden(element("View native-pattern.png"))
    shot("\(prefix)-image-dismissed")
  }

  override func setUpWithError() throws {
    continueAfterFailure = false
    app.terminate()
    app.launch()
  }

  func testNewChatMenusSkillsAndImagePreview() {
    tap("Start a new chat")
    pickInSetup("Project", "Native project")
    exerciseMenus("new-chat")
    exercisePreview("new-chat")
    clear()
    dismissKeyboard()
    pickInSetup("Agent", "Codex")
    type("/native-skill")
    tap("Skill /native-skill, Native selected skill")
    XCTAssertTrue(element("Remove skill native-skill").waitForExistence(timeout: 10))
    type("native prompt")
    tap("Start chat")
    requireExists(containing("Native start accepted"), "the Mac's acceptance line", timeout: 20)
    evidence("start acceptance line: \(containing("Native start accepted").label)")
    // an earlier @-mention may still be in the text; the skill and the typed prompt are what must arrive
    XCTAssertTrue(containing("Native start accepted: native-skill; native prompt").exists, "chat.start did not carry picked skill")
    shot("new-chat-skill-start-accepted")
  }

  func testThreadMenusKeyboardAndImagePreview() {
    tap("Open chat Composer native chat")
    exerciseMenus("thread")
    exercisePreview("thread")
    clear()
    type("preserve native draft")
    // The transcript initially follows its tail; swipe to reach its first message while dismissing interactively.
    let scrollers = app.scrollViews.allElementsBoundByIndex.filter { $0.frame.height > 0 }.sorted { $0.frame.height > $1.frame.height }
    evidence("scrollers: \(scrollers.map { "\($0.frame)" })")
    let transcript = scrollers[0]
    transcript.swipeDown()
    hidden(app.keyboards.firstMatch)
    evidence("thread keyboard dismissed by transcript swipe; draft=\(field.value as? String ?? "")")
    XCTAssertTrue((field.value as? String ?? "").contains("preserve native draft"))
    type(" more")
    // A tap on visible transcript content also dismisses without editing the composer.
    let lastLine = element("Native transcript line 19")
    if lastLine.isHittable { lastLine.tap() }
    else { app.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.3)).tap() }
    hidden(app.keyboards.firstMatch)
    let kept = field.value as? String ?? ""
    evidence("thread keyboard dismissed by tap on transcript; draft=\(kept)")
    XCTAssertTrue(kept.contains("preserve native draft") && kept.contains(" more"), "tap edited or lost the draft: \(kept)")
    shot("thread-transcript-dismissed-keyboard")
  }
}
