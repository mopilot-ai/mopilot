// Drives the widgets' Foundation-only Swift (WidgetStore, WidgetDigest) over a group folder the app's TypeScript wrote, and prints what the widgets would say as JSON. Used by tests/phoneWidgetsSwift.test.ts.
import Foundation

let group = URL(fileURLWithPath: CommandLine.arguments[1])
let now = Int(CommandLine.arguments[2])!
let newRef = CommandLine.arguments[3]
let doneRef = CommandLine.arguments[4]

var calendar = Calendar(identifier: .gregorian)
calendar.timeZone = TimeZone(identifier: "UTC")!
let locale = Locale(identifier: "en_GB")

func opens(_ pair: String, _ sealed: String, _ ref: String) -> Bool { sealed.hasPrefix("sealed(\(pair),\(ref),") }

func needs(_ at: Int) -> [String: Any] {
  var opened = 0
  let digest = WidgetDigest.needs(WidgetStore.load(group: group), now: at) { sealed, ref in
    opened += 1
    return sealed.contains(",\(ref),") ? "T:\(sealed)" : nil
  }
  return [
    "headline": WidgetDigest.headline(digest), "count": digest.count, "lines": digest.lines, "old": digest.old, "unread": digest.unread,
    "note": WidgetDigest.note(digest, now: at, calendar: calendar, locale: locale) ?? "", "opened": opened,
  ]
}

func usage(_ at: Int) -> [[String: String]] {
  WidgetDigest.usage(WidgetStore.load(group: group), now: at).map { line in
    ["name": line.name, "value": WidgetDigest.value(line), "detail": WidgetDigest.detail(line, now: at, calendar: calendar, locale: locale) ?? ""]
  }
}

func take(_ info: [AnyHashable: Any], _ at: Int) -> Bool { WidgetStore.take(group: group, info: info, now: at, opens: opens) }

func file(_ name: String) -> String { (try? String(contentsOf: group.appendingPathComponent("widgets/\(name)"), encoding: .utf8)) ?? "" }

var out: [String: Any] = [:]
out["first"] = needs(now)
out["old"] = needs(now + 900)
out["gone"] = needs(now + 86_400)
out["usage"] = usage(now)
out["usageOld"] = usage(now + 700)
out["usageReset"] = usage(now + 3_700)
out["changes"] = WidgetDigest.changes(WidgetStore.load(group: group), now: now).map { $0 - now }

out["refused"] = [
  take(["kind": "momoNeedsYou", "ref": newRef], now + 1),
  take(["kind": "needsYou", "ref": "../escape"], now + 1),
  take(["kind": "needsYou"], now + 1),
]
out["took"] = take(["kind": "needsYou", "ref": newRef, "st": "sealed(pair-2,\(newRef),1)"], now + 1)
out["pushFile"] = file("pushes/\(newRef).json")
out["pushed"] = needs(now + 2)
out["done"] = take(["kind": "done", "ref": doneRef], now + 3)
out["afterDone"] = needs(now + 4)
// a clearing keeps whose chat it was
_ = take(["kind": "cleared", "ref": newRef], now + 5)
out["clearedFile"] = file("pushes/\(newRef).json")
out["cleared"] = needs(now + 6)
// merged pushes keep no title and name no computer
_ = take(["kind": "needsYou", "ref": "merged", "count": "3", "st": "sealed(pair-1,merged,1)"], now + 7)
out["mergedFile"] = file("pushes/merged.json")

// the phone's titles switch off: the gate says so, a push keeps no title and none is opened
let gatePath = group.appendingPathComponent("widgets/gate.json")
let gate = try! String(contentsOf: gatePath, encoding: .utf8)
try! gate.replacingOccurrences(of: "\"titles\":true", with: "\"titles\":false").write(to: gatePath, atomically: true, encoding: .utf8)
_ = take(["kind": "needsYou", "ref": "quiet", "st": "sealed(pair-1,quiet,1)"], now + 8)
out["quietFile"] = file("pushes/quiet.json")
out["titlesOff"] = needs(now + 9)

// signed out: nothing is shown, and a late push writes nothing back
try! FileManager.default.removeItem(at: group.appendingPathComponent("widgets"))
out["late"] = take(["kind": "needsYou", "ref": "late"], now + 10)
out["recreated"] = FileManager.default.fileExists(atPath: group.appendingPathComponent("widgets").path)
out["signedOut"] = needs(now + 11)

let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
print(String(data: data, encoding: .utf8)!)
