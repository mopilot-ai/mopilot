// The share sheet "Send to MoPilot": a note, what is being sent, and the chat it goes to (the most recent one to begin with) or New chat.
import SwiftUI

struct ShareSheet: View {
  @ObservedObject var model: ShareModel

  var body: some View {
    NavigationStack {
      Group {
        if model.targets == nil {
          Text("Open MoPilot and connect a computer first.").multilineTextAlignment(.center).padding()
        } else if model.phase == .saved {
          VStack(spacing: 8) {
            Image(systemName: "checkmark.circle").font(.largeTitle)
            Text("Saved").font(.headline)
            Text("MoPilot sends it when you open the app.").foregroundStyle(.secondary).multilineTextAlignment(.center)
          }.padding()
        } else {
          form
        }
      }
      .navigationTitle("Send to MoPilot")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        // once saving starts the item may already be written: there is nothing left to cancel
        ToolbarItem(placement: .cancellationAction) { Button("Cancel") { model.cancel() }.disabled(isSaving || model.phase == .saved) }
        ToolbarItem(placement: .confirmationAction) { Button("Send") { model.send() }.disabled(!model.canSend) }
      }
    }
  }

  private var form: some View {
    Form {
      Section {
        TextField("Add a note", text: $model.note, axis: .vertical).lineLimit(2...6)
        ForEach(model.shared, id: \.self) { Text($0).lineLimit(2).foregroundStyle(.secondary) }
        ForEach(model.files, id: \.url) { source in
          HStack {
            Text(source.name).lineLimit(1)
            Spacer()
            Text(ByteCountFormatter.string(fromByteCount: Int64(source.size), countStyle: .file)).foregroundStyle(.secondary)
          }
          .swipeActions { Button("Remove", role: .destructive) { model.remove(source) } }
        }
        if case .loading = model.phase { ProgressView() }
        if case .saving(let done, let total) = model.phase {
          ProgressView(value: Double(done), total: Double(max(total, 1))) { Text(total > 0 ? "Saving \(done) of \(total)" : "Saving") }
        }
      }
      if let problem = model.problem ?? failure {
        Section {
          Text(problem).foregroundStyle(.red)
          if !model.unreadable.isEmpty { Button("Send without it") { model.forgetUnreadable() } }
        }
      }
      Section("Send to") {
        ForEach(model.targets?.chats ?? [], id: \.chatId) { chat in
          row(title: chat.title, detail: model.targets?.computerName(chat.pairId), key: ShareModel.key(chat))
        }
        row(title: "New chat", detail: "Pick the project in MoPilot", key: nil)
      }
    }
    .disabled(isSaving)
  }

  private var failure: String? { if case .failed(let message) = model.phase { return message } else { return nil } }
  private var isSaving: Bool { if case .saving = model.phase { return true } else { return false } }

  private func row(title: String, detail: String?, key: String?) -> some View {
    Button {
      model.chosen = key
    } label: {
      HStack {
        VStack(alignment: .leading) {
          Text(title).lineLimit(1).foregroundStyle(.primary)
          if let detail { Text(detail).font(.footnote).foregroundStyle(.secondary) }
        }
        Spacer()
        if model.chosen == key { Image(systemName: "checkmark") }
      }
    }
    .accessibilityAddTraits(model.chosen == key ? .isSelected : [])
  }
}
