// Proving a background text write: the value the field should hold, and reading it until it settles.
// Adapted from Orca's TextInsertionReadback (MIT, Copyright (c) 2026 Lovecast Inc.); see native/helper/TextReadback.NOTICE.

import Foundation

/// What a text write was seen to do. `ineffective` invites writing the text again, so it means the field never changed.
public enum TextWriteVerdict: String, Equatable {
    case confirmed
    case ineffective
    /// The field stopped answering, was still changing, or changed into something that proves nothing either way.
    case unverifiable

    /// A request's reply fields. `readback` has main keep the verdict whatever its probes saw; an `ineffective` one
    /// carries none, since main keeps that anyway and its probes' account of it stands.
    public var reply: [String: Any] {
        self == .ineffective ? ["effect": rawValue] : ["effect": rawValue, "readback": true]
    }
}

/// A field's selection (AXSelectedTextRange, UTF-16 offsets) as a range; nil for the garbage some apps report.
public func textSelection(location: Int, length: Int) -> Range<Int>? {
    guard location >= 0, length >= 0 else { return nil }
    let (end, overflow) = location.addingReportingOverflow(length)
    return overflow ? nil : location..<end
}

/// The value a field should hold once `text` replaces its selection. Nil when it can't be known: a non-empty
/// field with no selection, or a range outside the value or inside a character.
public func expectedTextValue(current: String, selection: Range<Int>?, inserting text: String) -> String? {
    let units = Array(current.utf16)
    guard let range = selection ?? (units.isEmpty ? 0..<0 : nil), range.lowerBound >= 0, range.upperBound <= units.count else { return nil }
    let prefix = Array(units[..<range.lowerBound]), suffix = Array(units[range.upperBound...])
    let before = String(decoding: prefix, as: UTF16.self), after = String(decoding: suffix, as: UTF16.self)
    // a boundary inside a surrogate pair decodes to U+FFFD, which no field would read back
    guard Array(before.utf16) == prefix, Array(after.utf16) == suffix else { return nil }
    return before + text + after
}

/// Chromium contenteditables store trailing or repeated spaces as no-break spaces.
private func sameText(_ a: String, _ b: String) -> Bool {
    a.replacingOccurrences(of: "\u{00A0}", with: " ") == b.replacingOccurrences(of: "\u{00A0}", with: " ")
}

/// How often `text` occurs in `value`.
private func occurrences(of text: String, in value: String) -> Int {
    let spaced = { (s: String) in s.replacingOccurrences(of: "\u{00A0}", with: " ") }
    return text.isEmpty ? 0 : spaced(value).components(separatedBy: spaced(text)).count - 1
}

/// Reads a field until the write shows, since apps apply accessibility writes and keystrokes after the call
/// returns: each change restarts the quiet window, up to `capSeconds` in all. `replace` expects the field to
/// hold `text`; otherwise `text` replaces `selection` in `before` (empty text: a deletion). `now` is seconds.
public func textWriteVerdict(before: String?, selection: Range<Int>?, text: String, replace: Bool,
                             quietSeconds: Double = 0.5, capSeconds: Double = 2, intervalSeconds: Double = 0.025,
                             now: () -> Double = CFAbsoluteTimeGetCurrent, sleep: (Double) -> Void = { Thread.sleep(forTimeInterval: $0) },
                             read: () -> String?) -> TextWriteVerdict {
    let expected = replace ? text : before.flatMap { expectedTextValue(current: $0, selection: selection, inserting: text) }
    // the selection already holds the text: the value reads the same whether or not the write arrived
    if !replace, let expected, let before, sameText(expected, before) { return .unverifiable }
    // text the field already held proves nothing: containment counts only one occurrence more
    func added(_ value: String) -> Bool { occurrences(of: text, in: value) > occurrences(of: text, in: before ?? "") }
    func landed(_ value: String) -> Bool {
        if let expected { return sameText(value, expected) }
        // a deletion that can't be predicted: any change from a value that was read
        if text.isEmpty { return before != nil && value != before }
        return added(value)
    }
    let start = now()
    var value = read()
    var changed = value != before
    // an accessibility read can block: the quiet window counts from the answer, not the ask
    var quietDeadline = now() + quietSeconds
    while let current = value {
        if landed(current) { return .confirmed }
        let time = now()
        // past the cap the field may still be filling
        if time >= start + capSeconds { return .unverifiable }
        if time >= quietDeadline {
            if !changed { return .ineffective }
            // it changed, even if it changed back, but not into the prediction: never a reason to write again
            return !replace && added(current) ? .confirmed : .unverifiable
        }
        sleep(intervalSeconds)
        value = read()
        changed = changed || value != before
        if value != current { quietDeadline = now() + quietSeconds }
    }
    return .unverifiable
}

/// Asked before replace mode writes the whole value after its first write (`first`; nil: the app refused it) did
/// not show. The wait takes seconds, so it throws when the call may no longer act, and is false unless that write
/// changed nothing and the field still reads as it did.
public func mayWriteAgain(first: TextWriteVerdict?, admitted: Bool, cancelled: Bool, userTookOver: Bool, before: String?, current: String?) throws -> Bool {
    guard admitted else { throw HelperError.staleTurn }
    guard !cancelled else { throw HelperError.aborted }
    guard !userTookOver else { throw HelperError.unsupported("user_active", "the user started using the app, so its text wasn't written again") }
    return first != .unverifiable && current == before
}
