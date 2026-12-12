// Tests for the predicted-value readback of background text writes.

import XCTest
@testable import HelperCore

final class TextReadbackTests: XCTestCase {
    /// A field on a fake clock: read n returns `values[n]`, then the last one again.
    private final class Field {
        var time = 0.0
        var reads = 0
        let values: [String?]
        let readSeconds: Double
        init(_ values: [String?], readSeconds: Double = 0) {
            self.values = values
            self.readSeconds = readSeconds
        }
        func read() -> String? {
            time += readSeconds
            defer { reads += 1 }
            return values[min(reads, values.count - 1)]
        }
    }

    private func verdict(_ field: Field, before: String?, selection: Range<Int>?, text: String, replace: Bool = false) -> TextWriteVerdict {
        textWriteVerdict(before: before, selection: selection, text: text, replace: replace,
                         now: { field.time }, sleep: { field.time += $0 }, read: field.read)
    }

    func testExpectedValueSplicesTheSelection() {
        XCTAssertEqual(expectedTextValue(current: "hello world", selection: 6..<11, inserting: "there"), "hello there")
        XCTAssertEqual(expectedTextValue(current: "ab", selection: 2..<2, inserting: "c"), "abc")
        XCTAssertEqual(expectedTextValue(current: "", selection: nil, inserting: "x"), "x")
        XCTAssertEqual(expectedTextValue(current: "😀b", selection: 2..<3, inserting: "c"), "😀c")
    }

    func testExpectedValueIsNilWhenItCannotBeKnown() {
        XCTAssertNil(expectedTextValue(current: "ab", selection: nil, inserting: "c"))
        XCTAssertNil(expectedTextValue(current: "ab", selection: 1..<3, inserting: "c"))
        XCTAssertNil(expectedTextValue(current: "ab", selection: -1..<1, inserting: "c"))
        XCTAssertNil(expectedTextValue(current: "😀", selection: 1..<1, inserting: "c"))
        XCTAssertNil(expectedTextValue(current: "😀", selection: 0..<1, inserting: "c"))
    }

    func testSelectionFromAnAccessibilityRange() {
        XCTAssertEqual(textSelection(location: 2, length: 3), 2..<5)
        XCTAssertNil(textSelection(location: -1, length: 0))
        XCTAssertNil(textSelection(location: 0, length: -1))
        XCTAssertNil(textSelection(location: Int.max, length: 1))
    }

    func testAValueThatLandsLateIsConfirmed() {
        let field = Field(["ab", "ab", "ab", "abc"])
        XCTAssertEqual(verdict(field, before: "ab", selection: 2..<2, text: "c"), .confirmed)
        XCTAssertEqual(field.reads, 4)
    }

    func testAFieldStillFillingRestartsTheQuietWindow() {
        // one more character every 16 reads of 25 ms: 1.2 s in all, never quiet for 0.5 s
        let values = ["", "h", "he", "hel"].flatMap { Array(repeating: $0, count: 16) } + ["help"]
        XCTAssertEqual(verdict(Field(values), before: "", selection: 0..<0, text: "help"), .confirmed)
    }

    func testAFieldThatNeverChangesIsIneffectiveAfterTheQuietWindow() {
        let field = Field(["ab"])
        XCTAssertEqual(verdict(field, before: "ab", selection: 2..<2, text: "c"), .ineffective)
        XCTAssertGreaterThanOrEqual(field.time, 0.5)
        XCTAssertLessThan(field.time, 1)
    }

    func testAFieldStillChangingAtTheCapIsUnverifiable() {
        let field = Field((0..<200).map { String(repeating: "x", count: $0) })
        XCTAssertEqual(verdict(field, before: "", selection: 0..<0, text: "never"), .unverifiable)
        XCTAssertLessThan(field.time, 2.1)
    }

    func testAReadThatBlocksPastTheCapIsUnverifiable() {
        XCTAssertEqual(verdict(Field(["ab"], readSeconds: 3), before: "ab", selection: 2..<2, text: "c"), .unverifiable)
    }

    func testAnUnreadableFieldIsUnverifiable() {
        XCTAssertEqual(verdict(Field([nil]), before: "ab", selection: 2..<2, text: "c"), .unverifiable)
        XCTAssertEqual(verdict(Field(["ab", nil]), before: "ab", selection: 2..<2, text: "c"), .unverifiable)
        XCTAssertEqual(verdict(Field(["z"]), before: nil, selection: nil, text: "c"), .unverifiable)
        XCTAssertEqual(verdict(Field(["c"]), before: nil, selection: nil, text: "c"), .confirmed)
    }

    func testAChangedValueIsNeverIneffective() {
        // the app reformatted around the text: it is there
        XCTAssertEqual(verdict(Field(["abC c!"]), before: "ab", selection: 2..<2, text: "c"), .confirmed)
        // it changed into something else: typing again could double it
        XCTAssertEqual(verdict(Field(["abC"]), before: "ab", selection: 2..<2, text: "c"), .unverifiable)
        XCTAssertEqual(verdict(Field(["12/04"]), before: "", selection: nil, text: "1204", replace: true), .unverifiable)
    }

    func testReplacingASelectionWithTheSameTextProvesNothing() {
        let field = Field(["abc"])
        XCTAssertEqual(verdict(field, before: "abc", selection: 1..<2, text: "b"), .unverifiable)
        XCTAssertEqual(field.reads, 0)
    }

    func testTheSpliceBeatsContainment() {
        // "a" is already in the field and the value changed elsewhere before the insert arrived
        XCTAssertEqual(verdict(Field(["banana ", "banana a"]), before: "banana", selection: 6..<6, text: " a"), .confirmed)
        let field = Field(["a!", "aa"])
        XCTAssertEqual(verdict(field, before: "a", selection: 1..<1, text: "a"), .confirmed)
        XCTAssertEqual(field.reads, 2)
    }

    func testWithoutASelectionContainingTheTextConfirms() {
        XCTAssertEqual(verdict(Field(["ab", "abc"]), before: "ab", selection: nil, text: "c"), .confirmed)
        XCTAssertEqual(verdict(Field(["ab"]), before: "ab", selection: nil, text: "c"), .ineffective)
    }

    func testNoBreakSpacesReadAsSpaces() {
        XCTAssertEqual(verdict(Field(["a\u{00A0}"]), before: "a", selection: 1..<1, text: " "), .confirmed)
    }

    func testReplaceAndDeletion() {
        XCTAssertEqual(verdict(Field(["old", "new"]), before: "old", selection: nil, text: "new", replace: true), .confirmed)
        XCTAssertEqual(verdict(Field(["new"]), before: "new", selection: nil, text: "new", replace: true), .confirmed)
        XCTAssertEqual(verdict(Field(["old"]), before: "old", selection: nil, text: "new", replace: true), .ineffective)
        XCTAssertEqual(verdict(Field(["ab", "a"]), before: "ab", selection: 1..<2, text: ""), .confirmed)
        XCTAssertEqual(verdict(Field(["ab"]), before: "ab", selection: 1..<2, text: ""), .ineffective)
    }

    func testTheDefaultClockReadsAHeldValueAtOnce() {
        XCTAssertEqual(textWriteVerdict(before: "", selection: nil, text: "x", replace: true, read: { "x" }), .confirmed)
        var values = ["", "x"]
        XCTAssertEqual(textWriteVerdict(before: "", selection: nil, text: "x", replace: true, read: { values.count > 1 ? values.removeFirst() : values[0] }), .confirmed)
    }

    private func read(_ values: [String], before: String?, selection: Range<Int>?, text: String, replace: Bool = false) -> TextWriteVerdict {
        verdict(Field(values), before: before, selection: selection, text: text, replace: replace)
    }

    func testAPartialWriteIsNotConfirmedByTextTheFieldAlreadyHeld() {
        XCTAssertEqual(read(["hello worldh"], before: "hello world", selection: 11..<11, text: "hello"), .unverifiable)
        XCTAssertEqual(read(["hello worldh"], before: "hello world", selection: nil, text: "hello"), .unverifiable)
        XCTAssertEqual(read(["hello world, hello!"], before: "hello world", selection: 11..<11, text: "hello"), .confirmed)
    }

    func testADeletionWithoutAPredictionNeedsAChange() {
        XCTAssertEqual(read(["😀"], before: "😀", selection: 1..<1, text: ""), .ineffective)
        XCTAssertEqual(read(["😀", ""], before: "😀", selection: 1..<1, text: ""), .confirmed)
        XCTAssertEqual(read(["x"], before: nil, selection: nil, text: ""), .unverifiable)
        XCTAssertEqual(read(["a"], before: "abc", selection: 1..<2, text: ""), .unverifiable)
    }

    func testAChangeThatRevertsIsNotIneffective() {
        XCTAssertEqual(read(["ab", "abx", "ab"], before: "ab", selection: 2..<2, text: "c"), .unverifiable)
        XCTAssertEqual(read(["abx", "ab"], before: "ab", selection: 2..<2, text: "c"), .unverifiable)
    }

    func testKeystrokesThatChangedNothingAreReportedIneffective() {
        let reply = read(["ab"], before: "ab", selection: 2..<2, text: "c").reply
        XCTAssertEqual(reply["effect"] as? String, "ineffective")
        XCTAssertNil(reply["readback"])
        for verdict in [TextWriteVerdict.confirmed, .unverifiable] {
            XCTAssertEqual(verdict.reply["effect"] as? String, verdict.rawValue)
            XCTAssertEqual(verdict.reply["readback"] as? Bool, true)
        }
    }

    private func again(_ first: TextWriteVerdict?, admitted: Bool = true, cancelled: Bool = false, userTookOver: Bool = false,
                       before: String? = "old", current: String? = "old") throws -> Bool {
        try mayWriteAgain(first: first, admitted: admitted, cancelled: cancelled, userTookOver: userTookOver, before: before, current: current)
    }

    func testASecondWriteNeedsAnUnchangedField() throws {
        XCTAssertTrue(try again(.ineffective))
        XCTAssertTrue(try again(nil))
        XCTAssertTrue(try again(nil, before: nil, current: nil))
        XCTAssertFalse(try again(.unverifiable))
        XCTAssertFalse(try again(.ineffective, current: "old, and typed by the user"))
        XCTAssertFalse(try again(.ineffective, current: nil))
    }

    func testARunningRequestSeesItsTurnRevoked() {
        let gate = TurnGate()
        XCTAssertTrue(gate.runningStillAdmitted())
        XCTAssertTrue(gate.begins("app.setText", TurnToken(chat: "c", turn: 2)))
        XCTAssertTrue(gate.runningStillAdmitted())
        gate.revoke(chat: "c", through: 2)
        XCTAssertFalse(gate.runningStillAdmitted())
        XCTAssertFalse(gate.begins("app.setText", TurnToken(chat: "c", turn: 2)))
    }

    func testASecondWriteIsRefusedWhenTheCallMayNoLongerAct() {
        func reason(_ body: () throws -> Bool) -> String? {
            do { _ = try body() } catch { return (error as? HelperError)?.message }
            return nil
        }
        XCTAssertEqual(reason { try again(.ineffective, admitted: false) }, HelperError.staleTurn.message)
        XCTAssertEqual(reason { try again(.ineffective, cancelled: true) }, HelperError.aborted.message)
        XCTAssertTrue(reason { try again(.ineffective, userTookOver: true) }?.hasPrefix("unsupported(user_active)") ?? false)
    }
}
