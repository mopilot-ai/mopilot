// The app's two App Intents, "Send to chat" and "What needs me", offered to Siri and Shortcuts. Compiled into the app target, where iOS looks for them. Neither talks to anything: one writes into the share inbox, the other reads the widgets' files.
import AppIntents
import Foundation

private func appGroup() -> URL? {
  guard let name = Bundle.main.object(forInfoDictionaryKey: "MPAppGroup") as? String else { return nil }
  return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: name)
}

struct ShortcutRefusal: Error, CustomLocalizedStringResourceConvertible {
  let message: String
  var localizedStringResource: LocalizedStringResource { "\(message)" }
}

struct ChatEntity: AppEntity {
  static var typeDisplayRepresentation: TypeDisplayRepresentation = "Chat"
  static var defaultQuery = ChatEntityQuery()

  let id: String
  let title: String
  let computer: String
  var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)", subtitle: "\(computer)") }

  init(_ choice: ShortcutChoice) {
    id = choice.id
    title = choice.title
    computer = choice.computer
  }
}

/// The share sheet's recent chats, which iOS keeps closed while the phone is locked.
struct ChatEntityQuery: EntityStringQuery {
  private func all() -> [ChatEntity] {
    ShortcutLogic.choices(appGroup().flatMap { ShortcutLogic.targets(group: $0) }).map(ChatEntity.init)
  }

  func entities(for identifiers: [String]) async throws -> [ChatEntity] {
    let chats = all()
    return identifiers.compactMap { id in chats.first { $0.id == id } }
  }

  func entities(matching string: String) async throws -> [ChatEntity] {
    all().filter { $0.title.localizedCaseInsensitiveContains(string) }
  }

  func suggestedEntities() async throws -> [ChatEntity] { all() }
}

struct SendToChatIntent: AppIntent {
  static var title: LocalizedStringResource = "Send to chat"
  static var description = IntentDescription("Saves a message for a chat. It is sent when MoPilot is open.")
  /// A locked phone must not instruct a coding agent.
  static var authenticationPolicy: IntentAuthenticationPolicy = .requiresLocalDeviceAuthentication

  @Parameter(title: "Chat") var chat: ChatEntity
  @Parameter(title: "Message", inputOptions: String.IntentInputOptions(multiline: true)) var message: String

  static var parameterSummary: some ParameterSummary {
    Summary("Send \(\.$message) to \(\.$chat)")
  }

  func perform() async throws -> some IntentResult & ProvidesDialog {
    guard let group = appGroup() else { throw ShortcutRefusal(message: ShortcutProblem.noChats.message) }
    do {
      try ShortcutLogic.send(
        group: group, chat: chat.id, message: message, item: UUID().uuidString, now: Int(Date().timeIntervalSince1970))
    } catch let problem as ShortcutProblem {
      throw ShortcutRefusal(message: problem.message)
    } catch let problem as ShareProblem {
      throw ShortcutRefusal(message: problem.message)
    }
    return .result(dialog: "Saved. It's sent when MoPilot is open.")
  }
}

struct WhatNeedsMeIntent: AppIntent {
  static var title: LocalizedStringResource = "What needs me"
  static var description = IntentDescription("Says which chats wait for you, as MoPilot last saw them.")

  func perform() async throws -> some IntentResult & ReturnsValue<String> & ProvidesDialog {
    let data = appGroup().map { WidgetStore.load(group: $0) } ?? WidgetData(gate: nil, computers: [], pushes: [])
    var keys: [[UInt8]]?
    let answer = ShortcutLogic.answer(data, now: Int(Date().timeIntervalSince1970)) { sealed, ref in
      if keys == nil { keys = ShortcutTitle.keys() }
      return ShortcutTitle.open(sealed, ref: ref, keys: keys ?? [])
    }
    return .result(value: answer, dialog: "\(answer)")
  }
}

struct MoPilotShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: WhatNeedsMeIntent(),
      phrases: ["What needs me in \(.applicationName)", "Ask \(.applicationName) what needs me"],
      shortTitle: "What needs me", systemImageName: "bell")
    AppShortcut(
      intent: SendToChatIntent(),
      phrases: ["Send to a \(.applicationName) chat", "Send a message with \(.applicationName)"],
      shortTitle: "Send to chat", systemImageName: "paperplane")
  }
}
