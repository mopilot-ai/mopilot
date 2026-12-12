// What the share extension writes for the app and reads from it (src/share/contract.ts is the other end): the recent-chat list, the message and file rules, and an item written so that it only counts once it is whole. Foundation only, so a Mac can compile and run it on its own.
import Foundation

struct ShareComputer: Codable, Equatable {
  var pairId: String
  var name: String
}

struct ShareChat: Codable, Equatable {
  var pairId: String
  var chatId: String
  var title: String
  var at: Int
}

struct ShareTargets: Codable, Equatable {
  var v: Int
  var owner: String
  var computers: [ShareComputer]
  var chats: [ShareChat]

  static func decode(_ data: Data) -> ShareTargets? {
    guard let targets = try? JSONDecoder().decode(ShareTargets.self, from: data), targets.v == 1, !targets.owner.isEmpty else { return nil }
    return targets
  }

  func computerName(_ pairId: String) -> String {
    computers.first { $0.pairId == pairId }?.name ?? "Computer"
  }
}

/// A file ready to be put in an item: where it is now, what it is called, its type and its bytes.
struct ShareSource {
  var url: URL
  var name: String
  var mime: String
  var size: Int
}

struct ShareItemFile: Codable, Equatable {
  var file: String
  var name: String
  var mime: String
  var size: Int
}

struct ShareItem: Codable, Equatable {
  var v: Int
  var id: String
  var at: Int
  var owner: String
  var pairId: String?
  var chatId: String?
  var text: String
  var files: [ShareItemFile]
}

enum ShareProblem: Error, Equatable {
  case empty
  case tooManyFiles
  case fileTooLarge(String)
  case fileEmpty(String)
  case textTooLong
  case storage

  var message: String {
    switch self {
    case .empty: return "Nothing to send."
    case .tooManyFiles: return "A message holds at most \(ShareLimits.maxFiles) files."
    case .fileTooLarge(let name): return "\(name) is larger than \(ShareLimits.maxFileBytes / 1_048_576) MB."
    case .fileEmpty(let name): return "\(name) is empty."
    case .textTooLong: return "The message is too long."
    case .storage: return "Couldn't save it on this iPhone. Free some space and try again."
    }
  }
}

enum ShareInbox {
  static let root = "share"
  static let inbox = "inbox"
  static let targets = "targets.json"
  static let item = "item.json"
  static let maxName = 200

  /// The note the person typed, then what the other app shared, as one message.
  static func compose(note: String, shared: [String]) -> String {
    let parts = [note] + [shared.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: "\n")]
    return parts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.joined(separator: "\n\n")
  }

  /// A name with no path or control characters, never empty, short enough for the app.
  static func safeName(_ suggested: String) -> String {
    let kept = suggested.unicodeScalars.map { scalar -> String in
      if scalar == "/" || scalar == "\\" { return "-" }
      return CharacterSet.controlCharacters.contains(scalar) ? "" : String(scalar)
    }.joined().trimmingCharacters(in: .whitespaces)
    if kept.isEmpty { return "file" }
    if kept.utf16.count <= maxName { return kept }
    // the end holds the extension
    var tail = String(kept.suffix(maxName))
    while tail.utf16.count > maxName { tail.removeFirst() }
    return tail
  }

  /// The first thing that keeps this from being sent, or nil. Counted as the app counts: text in UTF-16 units.
  static func problem(text: String, files: [ShareSource]) -> ShareProblem? {
    if text.isEmpty && files.isEmpty { return .empty }
    if files.count > ShareLimits.maxFiles { return .tooManyFiles }
    if let big = files.first(where: { $0.size > ShareLimits.maxFileBytes }) { return .fileTooLarge(big.name) }
    if let blank = files.first(where: { $0.size <= 0 }) { return .fileEmpty(blank.name) }
    if text.utf16.count > ShareLimits.maxText { return .textTooLong }
    return nil
  }

  /// Writes one item under `<share>/inbox/<id>/`: the files first, item.json last and at once. A failure leaves nothing behind.
  static func write(
    share: URL, id: String, at: Int, owner: String, chat: ShareChat?, text: String, files: [ShareSource],
    progress: (Int, Int) -> Void = { _, _ in }
  ) throws -> ShareItem {
    if let found = problem(text: text, files: files) { throw found }
    let folder = share.appendingPathComponent(inbox).appendingPathComponent(id)
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      var written: [ShareItemFile] = []
      for (index, source) in files.enumerated() {
        progress(index, files.count)
        let stored = "f\(index)"
        try FileManager.default.copyItem(at: source.url, to: folder.appendingPathComponent(stored))
        written.append(ShareItemFile(file: stored, name: safeName(source.name), mime: source.mime, size: source.size))
      }
      progress(files.count, files.count)
      let value = ShareItem(v: 1, id: id, at: at, owner: owner, pairId: chat?.pairId, chatId: chat?.chatId, text: text, files: written)
      try JSONEncoder().encode(value).write(to: folder.appendingPathComponent(item), options: .atomic)
      return value
    } catch {
      try? FileManager.default.removeItem(at: folder)
      throw ShareProblem.storage
    }
  }

  /// Removes folders a killed share sheet left half written: no item.json and untouched for a day.
  static func sweep(share: URL, now: Date) {
    let base = share.appendingPathComponent(inbox)
    let folders = (try? FileManager.default.contentsOfDirectory(at: base, includingPropertiesForKeys: nil)) ?? []
    for folder in folders where !FileManager.default.fileExists(atPath: folder.appendingPathComponent(item).path) {
      let modified = (try? FileManager.default.attributesOfItem(atPath: folder.path))?[.modificationDate] as? Date
      if let modified, now.timeIntervalSince(modified) > 86_400 { try? FileManager.default.removeItem(at: folder) }
    }
  }
}
