// What the two shortcuts do, apart from App Intents: the chats "Send to chat" may offer, the item it hands to the app through the share inbox, and the words "What needs me" answers with from the widgets' files. Foundation only, with no network: the app delivers through its sealed channel.
import Foundation

struct ShortcutChoice: Equatable {
  /// The computer and the chat, as one entity id.
  var id: String
  var title: String
  var computer: String
}

enum ShortcutProblem: Error, Equatable {
  /// Signed out, never connected, or the phone is locked: there is no chat list to read.
  case noChats
  /// The chat chosen when the shortcut was made is not in the list any more.
  case chatGone

  var message: String {
    switch self {
    case .noChats: return "Open MoPilot and connect your computer first."
    case .chatGone: return "That chat isn't in MoPilot's recent chats. Choose another."
    }
  }
}

enum ShortcutLogic {
  /// A newline is in neither id.
  static func id(_ chat: ShareChat) -> String { "\(chat.pairId)\n\(chat.chatId)" }

  /// The share sheet's chat list, cut to the computers the app says are paired now: that list is rewritten only when a computer is read,
  /// the widgets' gate at every change of account or computers, so a removed computer is gone here even while the phone is offline.
  static func targets(group: URL) -> ShareTargets? {
    let url = group.appendingPathComponent(ShareInbox.root).appendingPathComponent(ShareInbox.targets)
    guard var targets = (try? Data(contentsOf: url)).flatMap(ShareTargets.decode),
      let gate = WidgetStore.gate(group: group), gate.owner == targets.owner
    else { return nil }
    targets.computers = targets.computers.filter { gate.pairs.contains($0.pairId) }
    return targets
  }

  /// The recent chats of paired computers, as the share sheet offers them.
  static func choices(_ targets: ShareTargets?) -> [ShortcutChoice] {
    guard let targets else { return [] }
    return targets.chats
      .filter { chat in targets.computers.contains { $0.pairId == chat.pairId } }
      .map { ShortcutChoice(id: id($0), title: $0.title, computer: targets.computerName($0.pairId)) }
  }

  /// Writes the message into the share inbox for the chosen chat. The list is read again now: a chat saved in a shortcut under another
  /// account, or on a computer since removed, is refused.
  @discardableResult
  static func send(group: URL, chat: String, message: String, item: String, now: Int) throws -> ShareItem {
    guard let targets = targets(group: group) else { throw ShortcutProblem.noChats }
    guard let found = targets.chats.first(where: { id($0) == chat }), targets.computers.contains(where: { $0.pairId == found.pairId })
    else { throw ShortcutProblem.chatGone }
    return try ShareInbox.write(
      share: group.appendingPathComponent(ShareInbox.root), id: item, at: now, owner: targets.owner, chat: found,
      text: ShareInbox.compose(note: message, shared: []), files: [])
  }

  /// The answer to "What needs me": the count, the titles the widgets may show, and always how old it is.
  static func answer(
    _ data: WidgetData, now: Int, calendar: Calendar = .current, locale: Locale = .current,
    open: (_ sealed: String, _ ref: String) -> String?
  ) -> String {
    let digest = WidgetDigest.needs(data, now: now, open: open)
    switch digest.state {
    case .signedOut: return "No data yet. Open MoPilot."
    case .noData: return "No recent data. Open MoPilot to update."
    case .known:
      var text = WidgetDigest.headline(digest)
      let titles = digest.lines.filter { $0 != WidgetDigest.fixedLine }
      if !titles.isEmpty { text += ": " + titles.joined(separator: ", ") }
      text += "."
      if let at = digest.asOf { text += " As of \(WidgetDigest.clock(at, now: now, calendar: calendar, locale: locale))." }
      if digest.unread > 0 { text += digest.unread == 1 ? " 1 computer not read." : " \(digest.unread) computers not read." }
      return text
    }
  }
}
