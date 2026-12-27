// The "Needs you" and Usage widgets, on the Home Screen and the Lock Screen: they draw what WidgetDigest says from the App Group files, open a sealed title only while this phone's titles switch is on, and ask to be drawn again every half hour.
import SwiftUI
import WidgetKit

/// The app's one accent (theme.accent: #1A62D6 light, #5AA2FF dark); a colour never carries a state alone.
private let accent = Color(UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.353, green: 0.635, blue: 1, alpha: 1) : UIColor(red: 0.102, green: 0.384, blue: 0.839, alpha: 1) })

struct StatusEntry: TimelineEntry {
  let date: Date
  let data: WidgetData
}

struct StatusProvider: TimelineProvider {
  static func current() -> WidgetData {
    guard let name = Bundle.main.object(forInfoDictionaryKey: "MPAppGroup") as? String,
      let group = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: name)
    else { return WidgetData(gate: nil, computers: [], pushes: []) }
    return WidgetStore.load(group: group)
  }

  /// What the gallery draws: made-up numbers, no title.
  static func sample(_ now: Int) -> WidgetData {
    let window = WidgetWindow(label: "Weekly", left: 64, resetsAt: now + 86_000, at: now, stale: false)
    return WidgetData(
      gate: WidgetGate(v: 1, owner: "sample", titles: false, pairs: ["sample"]),
      computers: [
        WidgetComputer(
          v: 1, owner: "sample", pair: "sample", at: now, needs: [WidgetNeed(ref: "sample", since: now, st: nil)], seen: [],
          usage: [WidgetUsage(harness: "claude", windows: [window]), WidgetUsage(harness: "codex", windows: [window])])
      ],
      pushes: [])
  }

  func placeholder(in context: Context) -> StatusEntry {
    StatusEntry(date: Date(), data: StatusProvider.sample(Int(Date().timeIntervalSince1970)))
  }

  func getSnapshot(in context: Context, completion: @escaping (StatusEntry) -> Void) {
    completion(context.isPreview ? placeholder(in: context) : StatusEntry(date: Date(), data: StatusProvider.current()))
  }

  /// An entry now and one at each moment the words change by age, then a fresh read in half an hour: never a timeline that stays.
  func getTimeline(in context: Context, completion: @escaping (Timeline<StatusEntry>) -> Void) {
    let now = Date()
    let data = StatusProvider.current()
    let later = WidgetDigest.changes(data, now: Int(now.timeIntervalSince1970)).map { Date(timeIntervalSince1970: TimeInterval($0)) }
    let entries = ([now] + later).map { StatusEntry(date: $0, data: data) }
    completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(1_800))))
  }
}

private extension View {
  @ViewBuilder func widgetSurface() -> some View {
    if #available(iOSApplicationExtension 17.0, *) {
      containerBackground(.fill.tertiary, for: .widget)
    } else {
      padding()
    }
  }
}

struct NeedsView: View {
  let entry: StatusEntry
  @Environment(\.widgetFamily) private var family

  private var now: Int { Int(entry.date.timeIntervalSince1970) }

  private var digest: NeedsDigest {
    var keys: [[UInt8]]?
    return WidgetDigest.needs(entry.data, now: now) { sealed, ref in
      if keys == nil { keys = SealedTitle.titleKeys() }
      return SealedTitle.open(sealed, ref: ref, keys: keys ?? [])
    }
  }

  var body: some View {
    let digest = self.digest
    let note = WidgetDigest.note(digest, now: now)
    switch family {
    case .accessoryInline:
      Text(digest.state == .known && digest.old ? "\(WidgetDigest.headline(digest)) · old" : WidgetDigest.headline(digest))
    case .accessoryCircular:
      ZStack {
        AccessoryWidgetBackground()
        VStack(spacing: 0) {
          Text(digest.state == .known ? "\(digest.count)" : "–").font(.title2.bold())
          Text(digest.state == .known && digest.old ? "old" : "need you").font(.caption2)
        }
      }
      .accessibilityLabel(WidgetDigest.headline(digest))
    case .accessoryRectangular:
      VStack(alignment: .leading, spacing: 1) {
        // the Lock Screen draws accessory widgets in its own tint, so the count is carried by the words, not a colour
        Text(WidgetDigest.headline(digest)).font(.headline).widgetAccentable()
        if let line = digest.lines.first { Text(line).font(.caption).lineLimit(1).privacySensitive() }
        if let note { Text(note).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    default:
      VStack(alignment: .leading, spacing: 4) {
        Text(WidgetDigest.headline(digest)).font(.headline).foregroundStyle(digest.state == .known && digest.count > 0 ? accent : .primary).lineLimit(2)
        ForEach(Array(digest.lines.enumerated()), id: \.offset) { _, line in
          Text(line).font(.subheadline).lineLimit(family == .systemSmall ? 1 : 2).privacySensitive()
        }
        Spacer(minLength: 0)
        if let note { Text(note).font(.caption2).foregroundStyle(.secondary).lineLimit(2) }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
  }
}

struct UsageView: View {
  let entry: StatusEntry
  @Environment(\.widgetFamily) private var family

  var body: some View {
    let now = Int(entry.date.timeIntervalSince1970)
    let lines = WidgetDigest.usage(entry.data, now: now)
    if entry.data.gate == nil {
      Text("Open MoPilot").font(.headline)
    } else if family == .accessoryRectangular {
      VStack(alignment: .leading, spacing: 1) {
        ForEach(lines, id: \.harness) { line in
          Text("\(line.name) \(WidgetDigest.value(line))\(line.left != nil && line.old ? " · old" : "")").font(.caption).lineLimit(1)
        }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } else {
      VStack(alignment: .leading, spacing: 8) {
        ForEach(lines, id: \.harness) { line in
          VStack(alignment: .leading, spacing: 1) {
            HStack {
              Text(line.name).font(.subheadline)
              Spacer(minLength: 4)
              Text(WidgetDigest.value(line)).font(.subheadline.bold()).foregroundStyle(line.old ? .secondary : .primary)
            }
            if let detail = WidgetDigest.detail(line, now: now) {
              Text(detail).font(.caption2).foregroundStyle(.secondary).lineLimit(family == .systemSmall ? 2 : 1)
            }
          }
        }
      }
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }
  }
}

struct NeedsWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "MoPilotNeedsYou", provider: StatusProvider()) { entry in
      NeedsView(entry: entry).widgetSurface()
    }
    .configurationDisplayName("Needs you")
    .description("Chats waiting for you.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryInline, .accessoryCircular, .accessoryRectangular])
  }
}

struct UsageWidget: Widget {
  var body: some WidgetConfiguration {
    StaticConfiguration(kind: "MoPilotUsage", provider: StatusProvider()) { entry in
      UsageView(entry: entry).widgetSurface()
    }
    .configurationDisplayName("Usage")
    .description("What is left for Claude and Codex.")
    .supportedFamilies([.systemSmall, .systemMedium, .accessoryRectangular])
  }
}

@main
struct StatusWidgets: WidgetBundle {
  var body: some Widget {
    NeedsWidget()
    UsageWidget()
  }
}
