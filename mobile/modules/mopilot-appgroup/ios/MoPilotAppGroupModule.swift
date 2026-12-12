// What the app cannot do with its file module in the App Group: write a file that iOS keeps closed while the phone is locked, or one a locked phone's widgets can still read, keep a folder out of backups, and ask iOS to draw the widgets again.
import ExpoModulesCore
import WidgetKit

public final class MoPilotAppGroupModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MoPilotAppGroup")

    /// Writes atomically with complete file protection; only inside this app's App Group.
    AsyncFunction("writeProtected") { (relative: String, text: String) throws in
      let url = try Self.url(relative)
      try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      try Data(text.utf8).write(to: url, options: [.atomic, .completeFileProtection])
    }

    /// Writes atomically, readable from the first unlock after a restart: the widgets draw, and the notification extension reads, while the phone is locked.
    AsyncFunction("writeShared") { (relative: String, text: String) throws in
      let url = try Self.url(relative)
      try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      try Data(text.utf8).write(to: url, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    AsyncFunction("reloadWidgets") {
      WidgetCenter.shared.reloadAllTimelines()
    }

    AsyncFunction("excludeFromBackup") { (relative: String) throws in
      var url = try Self.url(relative)
      try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try url.setResourceValues(values)
    }
  }

  private static func url(_ relative: String) throws -> URL {
    guard let group = Bundle.main.object(forInfoDictionaryKey: "MPAppGroup") as? String,
      let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group),
      !relative.isEmpty, !relative.hasPrefix("/"), !relative.split(separator: "/").contains("..")
    else { throw AppGroupUnavailable() }
    return root.appendingPathComponent(relative)
  }
}

final class AppGroupUnavailable: Exception {
  override var reason: String { "The App Group is not available" }
}
