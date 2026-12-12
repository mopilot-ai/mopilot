// One share: what the other app handed over, the note, the chosen chat, and saving it into the App Group for the app to send. The extension has no network code: the app sends through its sealed channel.
import Foundation
import ImageIO
import UniformTypeIdentifiers

@MainActor final class ShareModel: ObservableObject {
  enum Phase: Equatable {
    case loading
    case ready
    case saving(done: Int, total: Int)
    case saved
    case failed(String)
  }

  @Published var note = ""
  /// nil is New chat.
  @Published var chosen: String?
  @Published private(set) var phase = Phase.loading
  @Published private(set) var shared: [String] = []
  @Published private(set) var files: [ShareSource] = []
  /// Names of what could not be taken in; Send stays off until the person has seen them.
  @Published private(set) var unreadable: [String] = []

  let targets: ShareTargets?
  private let share: URL?
  private let temp = FileManager.default.temporaryDirectory.appendingPathComponent("share-\(UUID().uuidString)")
  /// One for every attempt, so a Send tried again writes the same item.
  private let id = UUID().uuidString.lowercased()
  private let end: (Bool) -> Void

  init(providers: [NSItemProvider], end: @escaping (Bool) -> Void) {
    self.end = end
    let group = Bundle.main.object(forInfoDictionaryKey: "MPAppGroup") as? String
    share = group.flatMap { FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: $0) }?
      .appendingPathComponent(ShareInbox.root)
    targets = share.flatMap { try? Data(contentsOf: $0.appendingPathComponent(ShareInbox.targets)) }.flatMap(ShareTargets.decode)
    chosen = targets?.chats.first.map(Self.key)
    if let share { ShareInbox.sweep(share: share, now: Date()) }
    Task { await load(providers) }
  }

  static func key(_ chat: ShareChat) -> String { "\(chat.pairId)\n\(chat.chatId)" }

  var chat: ShareChat? { targets?.chats.first { Self.key($0) == chosen } }
  var text: String { ShareInbox.compose(note: note, shared: shared) }
  var problem: String? {
    guard phase != .loading else { return nil }
    if let name = unreadable.first { return "Couldn't read \(name)." }
    let found = ShareInbox.problem(text: text, files: files)
    return found == .empty ? nil : found?.message
  }
  var canSend: Bool {
    guard phase == .ready || isFailed, targets != nil else { return false }
    return unreadable.isEmpty && ShareInbox.problem(text: text, files: files) == nil
  }
  private var isFailed: Bool { if case .failed = phase { return true } else { return false } }

  func remove(_ source: ShareSource) { files.removeAll { $0.url == source.url } }
  func forgetUnreadable() { unreadable = [] }

  func send() {
    guard canSend, let share, let targets else { return }
    let (id, owner, chat, text, files) = (id, targets.owner, chat, text, files)
    phase = .saving(done: 0, total: files.count)
    let report: @Sendable (Int, Int) -> Void = { [weak self] done, total in
      Task { @MainActor in
        if case .saving = self?.phase { self?.phase = .saving(done: done, total: total) }
      }
    }
    Task {
      let result: Result<Void, ShareProblem> = await Task.detached {
        do {
          _ = try ShareInbox.write(
            share: share, id: id, at: Int(Date().timeIntervalSince1970), owner: owner, chat: chat, text: text, files: files,
            progress: report)
          return .success(())
        } catch {
          return .failure(error as? ShareProblem ?? .storage)
        }
      }.value
      switch result {
      case .success:
        phase = .saved
        try? await Task.sleep(nanoseconds: 1_400_000_000)
        finish(true)
      case .failure(let problem):
        phase = .failed(problem.message)
      }
    }
  }

  func cancel() { finish(false) }

  private func finish(_ sent: Bool) {
    try? FileManager.default.removeItem(at: temp)
    end(sent)
  }

  // MARK: what came in

  private func load(_ providers: [NSItemProvider]) async {
    for provider in providers {
      if let line = await line(provider) {
        shared.append(line)
      } else {
        // every one is taken in, so Send stays off until the person has removed down to the limit: nothing is left out unsaid
        if let source = await file(provider) { files.append(source) } else { unreadable.append(provider.suggestedName ?? "an item") }
      }
    }
    phase = .ready
  }

  /// A web address, or text another app handed over as text (not as a named file).
  private func line(_ provider: NSItemProvider) async -> String? {
    if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
      !provider.hasItemConformingToTypeIdentifier(UTType.fileURL.identifier),
      let url = await object(URL.self, provider), !url.isFileURL {
      return url.absoluteString
    }
    if provider.suggestedName == nil, provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
      let text = await object(String.self, provider) {
      return text
    }
    return nil
  }

  private func object<T: _ObjectiveCBridgeable>(_ type: T.Type, _ provider: NSItemProvider) async -> T? where T._ObjectiveCType: NSItemProviderReading {
    await withCheckedContinuation { done in
      _ = provider.loadObject(ofClass: type) { value, _ in done.resume(returning: value) }
    }
  }

  /// A copy of the file in a folder of ours: the system's copy is gone when the callback returns. Pictures go as the composer sends them, JPEG with a 2048 longest side.
  private func file(_ provider: NSItemProvider) async -> ShareSource? {
    let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
    guard let type = types.first(where: { $0.conforms(to: .data) && !$0.conforms(to: .fileURL) }) else { return nil }
    let folder = temp.appendingPathComponent(UUID().uuidString)
    let suggested = provider.suggestedName
    return await withCheckedContinuation { done in
      _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
        done.resume(returning: url.flatMap { Self.copy($0, suggested: suggested, type: type, into: folder) })
      }
    }
  }

  nonisolated static func copy(_ url: URL, suggested: String?, type: UTType, into folder: URL) -> ShareSource? {
    do {
      try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
      var name = ShareInbox.safeName(suggested ?? url.lastPathComponent)
      if (name as NSString).pathExtension.isEmpty {
        let ext = url.pathExtension.isEmpty ? (type.preferredFilenameExtension ?? "") : url.pathExtension
        if !ext.isEmpty { name = ShareInbox.safeName("\(name).\(ext)") }
      }
      var mime = type.preferredMIMEType ?? "application/octet-stream"
      var target = folder.appendingPathComponent("original")
      if type.conforms(to: .image), !type.conforms(to: .gif), let jpeg = jpeg(url) {
        target = folder.appendingPathComponent("picture.jpg")
        try jpeg.write(to: target)
        mime = "image/jpeg"
        name = ShareInbox.safeName("\((name as NSString).deletingPathExtension).jpg")
      } else {
        try FileManager.default.copyItem(at: url, to: target)
      }
      guard let size = try target.resourceValues(forKeys: [.fileSizeKey]).fileSize else { return nil }
      return ShareSource(url: target, name: name, mime: mime, size: size)
    } catch {
      return nil
    }
  }

  /// Read through ImageIO's thumbnail path, which never holds the full picture in the extension's small memory.
  nonisolated static func jpeg(_ url: URL) -> Data? {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: 2048,
    ]
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    let data = NSMutableData()
    guard let out = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(out, image, [kCGImageDestinationLossyCompressionQuality: 0.8] as CFDictionary)
    return CGImageDestinationFinalize(out) ? data as Data : nil
  }
}
