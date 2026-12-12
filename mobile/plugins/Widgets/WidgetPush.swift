// The notification extension's part of the widgets: records what a "needs you", "done" or "cleared" push says and has the widgets drawn again. Compiled into the extension only in a build with the widgets (MOPILOT_WIDGETS).
import Foundation
import WidgetKit

enum WidgetPush {
  static func take(_ info: [AnyHashable: Any]) {
    guard let name = Bundle.main.object(forInfoDictionaryKey: "MPAppGroup") as? String,
      let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: name)
    else { return }
    if WidgetStore.take(group: group, info: info, now: Int(Date().timeIntervalSince1970), opens: WidgetKeys.opens) {
      WidgetCenter.shared.reloadAllTimelines()
    }
  }
}
