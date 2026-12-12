// What the widgets say from the App Group files at a given moment: which chats wait (pushes laid over each computer's last read), the usage left, how old it all is, and when that changes. Old data is marked, very old data is dropped, and a window past its reset gives no percentage. Foundation only.
import Foundation

enum WidgetAge {
  /// Data older than this is not shown at all (contract.ts KEEP_SECONDS).
  static let keep = 86_400
  /// A chat read older than this says when it is from.
  static let needsOld = 900
  static let ahead = 300
  /// A usage reading older than this says when it is from (shared/claudeRateLimit.mjs USAGE_READ_FRESH_MS).
  static let usageOld = 600
}

struct NeedsDigest {
  enum State {
    /// The app has not said who may be shown: signed out, or never opened.
    case signedOut
    /// No computer's chats are known recently enough to say anything.
    case noData
    case known
  }
  var state: State
  var count: Int
  /// Up to two chats: the title where it may be shown, the fixed words otherwise.
  var lines: [String]
  /// When the oldest part of this was read.
  var asOf: Int?
  var old: Bool
  /// Paired computers with nothing recent: the count leaves them out.
  var unread: Int
}

struct UsageLine {
  var harness: String
  var name: String
  /// Percent left in the tightest window that is still running; nil when there is none to show.
  var left: Int?
  var window: String?
  var asOf: Int?
  var old: Bool
  /// Every window read has reset since: the old percentage says nothing.
  var reset: Bool
}

enum WidgetDigest {
  static let fixedLine = "A chat needs you"
  static let agents = [("claude", "Claude"), ("codex", "Codex")]

  /// A stamp far ahead of the clock (the phone's was set back) is not recent either: its age cannot be told.
  private static func recent(_ at: Int, _ now: Int) -> Bool { now - at < WidgetAge.keep && at - now <= WidgetAge.ahead }

  /// `open` is asked for a sealed title only while this phone's titles switch is on.
  static func needs(_ data: WidgetData, now: Int, open: (_ sealed: String, _ ref: String) -> String?) -> NeedsDigest {
    guard let gate = data.gate else { return NeedsDigest(state: .signedOut, count: 0, lines: [], asOf: nil, old: false, unread: 0) }
    let computers = data.computers.filter { recent($0.at, now) }
    var rows: [String: (since: Int, st: String?)] = [:]
    for computer in computers {
      for need in computer.needs { rows[need.ref] = (need.since, need.st) }
    }
    var pushed: [Int] = []
    for push in data.pushes.sorted(by: { $0.at < $1.at }) where recent(push.at, now) {
      // a later read of the computer the push is about, or one that covered its chat, has the answer already
      if data.computers.contains(where: { recent($0.at, now) && $0.at > push.at && ($0.pair == push.pair || $0.seen.contains(push.ref)) }) {
        continue
      }
      if push.needs {
        rows[push.ref] = (rows[push.ref]?.since ?? push.at, push.st)
        pushed.append(push.at)
      } else {
        rows[push.ref] = nil
      }
    }
    let unread = gate.pairs.filter { pair in !computers.contains { $0.pair == pair } }.count
    if computers.isEmpty && pushed.isEmpty { return NeedsDigest(state: .noData, count: 0, lines: [], asOf: nil, old: true, unread: unread) }
    let newest = rows.sorted { $0.value.since != $1.value.since ? $0.value.since > $1.value.since : $0.key < $1.key }
    let lines = newest.prefix(2).map { row -> String in
      if gate.titles, let sealed = row.value.st, let title = open(sealed, row.key) { return title }
      return fixedLine
    }
    let asOf = computers.map { $0.at }.min() ?? pushed.max()
    let old = unread > 0 || asOf.map { now - $0 >= WidgetAge.needsOld } ?? true
    return NeedsDigest(state: .known, count: rows.count, lines: Array(lines), asOf: asOf, old: old, unread: unread)
  }

  /// One line for Claude and one for Codex, from whichever computer read that agent last.
  static func usage(_ data: WidgetData, now: Int) -> [UsageLine] {
    agents.map { harness, name in
      let readings = data.computers.flatMap { $0.usage }.filter { $0.harness == harness && !$0.windows.isEmpty }
      let newest = readings.max { ($0.windows.map { $0.at }.max() ?? 0) < ($1.windows.map { $0.at }.max() ?? 0) }
      let windows = (newest?.windows ?? []).filter { recent($0.at, now) }
      let running = windows.filter { window in window.resetsAt.map { $0 > now } ?? true }
      guard let tightest = running.min(by: { $0.left < $1.left }) else {
        return UsageLine(harness: harness, name: name, left: nil, window: nil, asOf: windows.map { $0.at }.max(), old: true, reset: !windows.isEmpty)
      }
      let old = tightest.stale || now - tightest.at >= WidgetAge.usageOld
      return UsageLine(harness: harness, name: name, left: tightest.left, window: tightest.label, asOf: tightest.at, old: old, reset: false)
    }
  }

  /// The moments in the next six hours at which what is shown changes by age alone, for the timeline.
  static func changes(_ data: WidgetData, now: Int) -> [Int] {
    var at: [Int] = []
    for computer in data.computers {
      at += [computer.at + WidgetAge.needsOld, computer.at + WidgetAge.keep]
      for window in computer.usage.flatMap({ $0.windows }) {
        at += [window.at + WidgetAge.usageOld, window.at + WidgetAge.keep]
        if let reset = window.resetsAt { at.append(reset) }
      }
    }
    at += data.pushes.map { $0.at + WidgetAge.keep }
    return Array(Set(at.filter { $0 > now && $0 <= now + 21_600 }).sorted().prefix(12))
  }

  // MARK: words

  static func clock(_ at: Int, now: Int, calendar: Calendar = .current, locale: Locale = .current) -> String {
    let date = Date(timeIntervalSince1970: TimeInterval(at))
    let formatter = DateFormatter()
    formatter.calendar = calendar
    formatter.timeZone = calendar.timeZone
    formatter.locale = locale
    formatter.timeStyle = .short
    formatter.dateStyle = .none
    let today = calendar.isDate(date, inSameDayAs: Date(timeIntervalSince1970: TimeInterval(now)))
    return (today ? "" : "yesterday ") + formatter.string(from: date)
  }

  static func headline(_ digest: NeedsDigest) -> String {
    switch digest.state {
    case .signedOut: return "Open MoPilot"
    case .noData: return "Open MoPilot to update"
    case .known:
      if digest.count == 0 { return "Nothing needs you" }
      return digest.count == 1 ? "1 chat needs you" : "\(digest.count) chats need you"
    }
  }

  /// "as of 14:02", and how many computers are left out; nil for fresh, whole data.
  static func note(_ digest: NeedsDigest, now: Int, calendar: Calendar = .current, locale: Locale = .current) -> String? {
    guard digest.state == .known, digest.old else { return nil }
    var parts: [String] = []
    if let at = digest.asOf { parts.append("as of \(clock(at, now: now, calendar: calendar, locale: locale))") }
    if digest.unread > 0 { parts.append(digest.unread == 1 ? "1 computer not read" : "\(digest.unread) computers not read") }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }

  static func value(_ line: UsageLine) -> String {
    line.left.map { "\($0)% left" } ?? (line.reset ? "Reset" : "No data")
  }

  static func detail(_ line: UsageLine, now: Int, calendar: Calendar = .current, locale: Locale = .current) -> String? {
    if line.left == nil { return line.reset ? "Open to refresh" : nil }
    guard line.old, let at = line.asOf else { return line.window }
    let when = "as of \(clock(at, now: now, calendar: calendar, locale: locale))"
    return line.window.map { "\($0) · \(when)" } ?? when
  }
}
