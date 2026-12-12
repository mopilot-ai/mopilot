// Drives the shortcuts' logic (ShortcutLogic, ShortcutTitle) over a group folder the app's TypeScript wrote, and prints the results as JSON. Used by tests/phoneShortcutsSwift.test.ts.
import Foundation

let group = URL(fileURLWithPath: CommandLine.arguments[1])
let now = Int(CommandLine.arguments[2])!
let key = ShortcutTitle.hex(CommandLine.arguments[3])!

var calendar = Calendar(identifier: .gregorian)
calendar.timeZone = TimeZone(identifier: "UTC")!
let locale = Locale(identifier: "en_GB")

var opened = 0
func answer(_ at: Int, _ keys: [[UInt8]] = [key]) -> String {
  ShortcutLogic.answer(WidgetStore.load(group: group), now: at, calendar: calendar, locale: locale) { sealed, ref in
    opened += 1
    return ShortcutTitle.open(sealed, ref: ref, keys: keys)
  }
}

func send(_ chat: String, _ message: String, _ item: String) -> String {
  do {
    try ShortcutLogic.send(group: group, chat: chat, message: message, item: item, now: now)
    return "saved"
  } catch let problem as ShortcutProblem {
    return problem.message
  } catch let problem as ShareProblem {
    return problem.message
  } catch {
    return "other"
  }
}

func subkey() -> String {
  let input: [UInt8] = [0, 0, 0, 9, 0, 0, 0, 0x4a, 0, 0, 0, 0, 0x31, 0x41, 0x59, 0x27]
  return ShortcutTitle.hchacha20(key: (0..<32).map { UInt8($0) }, input: input).map { String(format: "%02x", $0) }.joined()
}

var out: [String: Any] = [:]
out["subkey"] = subkey()
out["badHex"] = [ShortcutTitle.hex("ab") == nil, ShortcutTitle.hex(String(repeating: "z", count: 64)) == nil]
let sealed = CommandLine.arguments[4]
let ref = CommandLine.arguments[5]
out["title"] = ShortcutTitle.open(sealed, ref: ref, keys: [Array(repeating: 1, count: 32), [1], key]) ?? "nil"
out["wrongRef"] = ShortcutTitle.open(sealed, ref: "other", keys: [key]) ?? "nil"
out["wrongKey"] = ShortcutTitle.open(sealed, ref: ref, keys: [Array(repeating: 2, count: 32)]) ?? "nil"
out["garbage"] = ShortcutTitle.open("!!", ref: ref, keys: [key]) ?? "nil"

let choices = ShortcutLogic.choices(ShortcutLogic.targets(group: group))
out["choices"] = choices.map { [$0.id, $0.title, $0.computer] }
let chat = choices.first?.id ?? ""
out["sent"] = send(chat, "  Run the tests  ", CommandLine.arguments[6])
out["empty"] = send(chat, "   ", "aaaaaaaa-0000-4000-8000-00000000000e")
out["long"] = send(chat, String(repeating: "a", count: ShareLimits.maxText + 1), "aaaaaaaa-0000-4000-8000-00000000000f")
out["gone"] = send("pair-9\nclaude:z", "hi", "aaaaaaaa-0000-4000-8000-000000000010")
out["item"] = (try? String(contentsOf: group.appendingPathComponent("share/inbox/\(CommandLine.arguments[6])/item.json"), encoding: .utf8)) ?? ""
out["folders"] = (try? FileManager.default.contentsOfDirectory(atPath: group.appendingPathComponent("share/inbox").path))?.count ?? 0

out["answer"] = answer(now + 60)
out["noKey"] = answer(now + 60, [])
out["stale"] = answer(now + 86_400)
opened = 0
let gatePath = group.appendingPathComponent("widgets/gate.json")
let gate = try! String(contentsOf: gatePath, encoding: .utf8)
try! gate.replacingOccurrences(of: "\"titles\":true", with: "\"titles\":false").write(to: gatePath, atomically: true, encoding: .utf8)
out["titlesOff"] = answer(now + 60)
out["openedWhenOff"] = opened
// the computer was removed while the phone was offline: the share sheet's list still has it, the gate no longer does
try! gate.replacingOccurrences(of: "\"pair-1\",", with: "").write(to: gatePath, atomically: true, encoding: .utf8)
out["removed"] = send(chat, "hi", "aaaaaaaa-0000-4000-8000-000000000012")
out["removedChoices"] = ShortcutLogic.choices(ShortcutLogic.targets(group: group)).count
// another account's gate over a list left behind
try! gate.replacingOccurrences(of: "\"owner\":\"", with: "\"owner\":\"x").write(to: gatePath, atomically: true, encoding: .utf8)
out["otherAccount"] = send(chat, "hi", "aaaaaaaa-0000-4000-8000-000000000013")
out["foldersAfter"] = (try? FileManager.default.contentsOfDirectory(atPath: group.appendingPathComponent("share/inbox").path))?.count ?? 0
try! FileManager.default.removeItem(at: group.appendingPathComponent("widgets"))
out["noData"] = answer(now)
try! FileManager.default.removeItem(at: group.appendingPathComponent("share"))
out["signedOut"] = send(chat, "hi", "aaaaaaaa-0000-4000-8000-000000000011")
out["signedOutChoices"] = ShortcutLogic.choices(ShortcutLogic.targets(group: group)).count

let data = try! JSONSerialization.data(withJSONObject: out, options: [.sortedKeys])
print(String(data: data, encoding: .utf8)!)
