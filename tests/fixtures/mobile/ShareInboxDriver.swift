// Drives the share inbox for tests/phoneShareSwift.test.ts: reads the app's chat list, writes items into the folder it is given and prints what happened as JSON.
import Foundation

let dir = URL(fileURLWithPath: CommandLine.arguments[1])
let share = dir.appendingPathComponent(ShareInbox.root)
var out: [String: Any] = [:]

let targets = ShareTargets.decode(try! Data(contentsOf: dir.appendingPathComponent("targets.json")))!
out["chats"] = targets.chats.map { $0.title }
out["computer"] = targets.computerName(targets.chats[0].pairId)
out["unknownComputer"] = targets.computerName("nope")
out["badTargets"] = ShareTargets.decode(Data("{\"v\":2,\"owner\":\"o\",\"computers\":[],\"chats\":[]}".utf8)) == nil

let payload = dir.appendingPathComponent("payload.txt")
try! Data("hello".utf8).write(to: payload)
let source = ShareSource(url: payload, name: "a/b\u{1}.txt", mime: "text/plain", size: 5)
let text = ShareInbox.compose(note: "  Look  ", shared: ["https://example.com/x", "  "])
var steps: [[Int]] = []
_ = try! ShareInbox.write(
  share: share, id: "aaaaaaaa-0000-4000-8000-000000000001", at: 1_800_000_000, owner: targets.owner, chat: targets.chats[0], text: text,
  files: [source], progress: { steps.append([$0, $1]) })
_ = try! ShareInbox.write(
  share: share, id: "aaaaaaaa-0000-4000-8000-000000000002", at: 1_800_000_000, owner: targets.owner, chat: nil, text: "new", files: [])
out["steps"] = steps

func refusal(_ text: String, _ files: [ShareSource]) -> String { ShareInbox.problem(text: text, files: files)?.message ?? "ok" }
var big = source
big.size = ShareLimits.maxFileBytes + 1
big.name = "movie.mov"
out["empty"] = refusal("", [])
var blank = source
blank.size = 0
blank.name = "blank.txt"
out["blank"] = refusal("x", [blank])
out["many"] = refusal("x", Array(repeating: source, count: ShareLimits.maxFiles + 1))
out["big"] = refusal("x", [big])
out["long"] = refusal(String(repeating: "x", count: ShareLimits.maxText + 1), [])
out["storage"] = ShareProblem.storage.message

// a file that cannot be copied leaves no folder behind
let missing = ShareSource(url: dir.appendingPathComponent("missing"), name: "m", mime: "text/plain", size: 1)
do {
  _ = try ShareInbox.write(share: share, id: "aaaaaaaa-0000-4000-8000-000000000003", at: 1, owner: "o", chat: nil, text: "", files: [missing])
  out["failed"] = false
} catch {
  out["failed"] = error as? ShareProblem == .storage
}
out["leftBehind"] = FileManager.default.fileExists(atPath: share.appendingPathComponent("inbox/aaaaaaaa-0000-4000-8000-000000000003").path)

// a half-written folder goes after a day; a whole item stays
let half = share.appendingPathComponent("inbox/half")
try! FileManager.default.createDirectory(at: half, withIntermediateDirectories: true)
ShareInbox.sweep(share: share, now: Date())
out["freshKept"] = FileManager.default.fileExists(atPath: half.path)
ShareInbox.sweep(share: share, now: Date().addingTimeInterval(2 * 86_400))
out["oldGone"] = !FileManager.default.fileExists(atPath: half.path)
out["itemKept"] = FileManager.default.fileExists(atPath: share.appendingPathComponent("inbox/aaaaaaaa-0000-4000-8000-000000000001/item.json").path)

out["emptyName"] = ShareInbox.safeName("\u{2}")
out["longName"] = ShareInbox.safeName(String(repeating: "😀", count: 200) + ".png")
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
