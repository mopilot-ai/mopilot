// The widget files in the App Group (mobile/src/widgets/contract.ts writes the app's side): reading them, and the notification extension's record of what a push said about one chat. No plaintext chat title is ever in them. Foundation only, so a Mac can compile and run it on its own.
import Foundation

struct WidgetGate: Codable {
  var v: Int
  var owner: String
  var titles: Bool
  var pairs: [String]
}

struct WidgetNeed: Codable {
  var ref: String
  var since: Int
  var st: String?
}

struct WidgetWindow: Codable {
  var label: String
  var left: Int
  var resetsAt: Int?
  var at: Int
  var stale: Bool
}

struct WidgetUsage: Codable {
  var harness: String
  var windows: [WidgetWindow]
}

/// One computer's chats and usage, as the app last read them.
struct WidgetComputer: Codable {
  var v: Int
  var owner: String
  var pair: String
  var at: Int
  var needs: [WidgetNeed]
  var seen: [String]
  var usage: [WidgetUsage]
}

/// What the last push about one chat said.
struct WidgetPushFile: Codable {
  var v: Int
  var owner: String
  var ref: String
  var needs: Bool
  var at: Int
  var pair: String?
  var st: String?
}

/// Everything the widgets may use: only the files of the account and the computers the gate names.
struct WidgetData {
  var gate: WidgetGate?
  var computers: [WidgetComputer]
  var pushes: [WidgetPushFile]
}

enum WidgetStore {
  static let root = "widgets"
  static let gateFile = "gate.json"
  static let computers = "computers"
  static let pushes = "pushes"
  static let maxSealed = 2048

  private static func read<T: Decodable>(_ type: T.Type, _ url: URL) -> T? {
    guard let data = try? Data(contentsOf: url) else { return nil }
    return try? JSONDecoder().decode(type, from: data)
  }

  private static func all<T: Decodable>(_ type: T.Type, _ folder: URL) -> [T] {
    let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
    return files.filter { $0.pathExtension == "json" }.sorted { $0.lastPathComponent < $1.lastPathComponent }.compactMap { read(type, $0) }
  }

  static func gate(group: URL) -> WidgetGate? {
    guard let gate = read(WidgetGate.self, group.appendingPathComponent(root).appendingPathComponent(gateFile)),
      gate.v == 1, !gate.owner.isEmpty
    else { return nil }
    return gate
  }

  static func load(group: URL) -> WidgetData {
    guard let gate = gate(group: group) else { return WidgetData(gate: nil, computers: [], pushes: []) }
    let base = group.appendingPathComponent(root)
    let mine = all(WidgetComputer.self, base.appendingPathComponent(computers))
      .filter { $0.v == 1 && $0.owner == gate.owner && gate.pairs.contains($0.pair) }
    let said = all(WidgetPushFile.self, base.appendingPathComponent(pushes))
      .filter { $0.v == 1 && $0.owner == gate.owner && ($0.pair.map { gate.pairs.contains($0) } ?? true) }
    return WidgetData(gate: gate, computers: mine, pushes: said)
  }

  /// A chat handle is the push's `ref`: base64url, and used as a file name.
  static func isRef(_ ref: String) -> Bool {
    !ref.isEmpty && ref.count <= 64 && ref.allSatisfy { $0.isASCII && ($0.isLetter || $0.isNumber || $0 == "-" || $0 == "_") }
  }

  /// Records what a push says about one chat: it needs the person, or it no longer does. `opens` says whether a computer's title key opens
  /// the sealed title, which is how the push is told to be that computer's. Writes nothing while the app has not said who may be shown
  /// (signed out, or no paired computer). True when something was written.
  @discardableResult
  static func take(group: URL, info: [AnyHashable: Any], now: Int, opens: (_ pair: String, _ sealed: String, _ ref: String) -> Bool) -> Bool {
    guard let kind = info["kind"] as? String, let ref = info["ref"] as? String, isRef(ref) else { return false }
    let needs: Bool
    switch kind {
    case "needsYou": needs = true
    case "done", "cleared": needs = false
    default: return false
    }
    guard let gate = gate(group: group), !gate.pairs.isEmpty else { return false }
    let folder = group.appendingPathComponent(root).appendingPathComponent(pushes)
    let file = folder.appendingPathComponent("\(ref).json")
    let held = read(WidgetPushFile.self, file)
    let count = (info["count"] as? Int) ?? Int(info["count"] as? String ?? "") ?? 1
    var pair: String?
    var st: String?
    if count <= 1, let sealed = info["st"] as? String, sealed.utf8.count <= maxSealed {
      pair = gate.pairs.first { opens($0, sealed, ref) }
      if pair != nil && needs && gate.titles { st = sealed }
    }
    if pair == nil, let before = held, before.owner == gate.owner { pair = before.pair }
    let value = WidgetPushFile(v: 1, owner: gate.owner, ref: ref, needs: needs, at: now, pair: pair, st: st)
    // no intermediate folders: a sign-out that removed everything just now must not be undone
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    var options: Data.WritingOptions = [.atomic]
    #if os(iOS)
      options.insert(.completeFileProtectionUntilFirstUserAuthentication)
    #endif
    guard let data = try? JSONEncoder().encode(value), (try? data.write(to: file, options: options)) != nil else { return false }
    return true
  }
}
