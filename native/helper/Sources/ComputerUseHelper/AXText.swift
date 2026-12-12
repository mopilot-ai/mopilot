// A text element's value and selection through accessibility: what the background typing routes read and write.

import ApplicationServices
import CoreGraphics
import HelperCore

func axRange(_ e: AXUIElement) -> CFRange? {
    guard let v = axAttr(e, kAXSelectedTextRangeAttribute), CFGetTypeID(v) == AXValueGetTypeID() else { return nil }
    var r = CFRange()
    return AXValueGetValue(v as! AXValue, .cfRange, &r) ? r : nil
}

func axSelection(_ e: AXUIElement) -> Range<Int>? {
    axRange(e).flatMap { textSelection(location: $0.location, length: $0.length) }
}

func axSetRange(_ e: AXUIElement, _ location: Int, _ length: Int) -> Bool {
    var r = CFRange(location: location, length: length)
    guard let v = AXValueCreate(.cfRange, &r) else { return false }
    return AXUIElementSetAttributeValue(e, kAXSelectedTextRangeAttribute as CFString, v) == .success
}

func axSetString(_ e: AXUIElement, _ name: String, _ s: String) -> Bool {
    AXUIElementSetAttributeValue(e, name as CFString, s as CFString) == .success
}

func axValueString(_ e: AXUIElement) -> String? {
    axAttr(e, kAXValueAttribute) as? String
}

extension Helper {
    /// Rechecked before replace mode writes a field a second time (mayWriteAgain): `since` (ms) is when the first write began.
    func mayRewrite(_ el: AXUIElement, pid: pid_t, _ params: [String: Any], first: TextWriteVerdict?, before: String?, since: Double) throws -> Bool {
        let idle = guardTap.userIdle(hidIdle: CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: CGEventType(rawValue: ~0)!))
        let tookOver = frontmostPid() == pid && userActedDuring(elapsedSeconds: (nowMs() - since) / 1000, userIdleSeconds: idle)
        return try mayWriteAgain(first: first, admitted: turns.runningStillAdmitted(), cancelled: batchCancelled(params["batchId"] as? String),
                                 userTookOver: tookOver, before: before, current: axValueString(el))
    }
}
