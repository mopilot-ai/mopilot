// The chat surface's Expo module: its three views (surface, keyboard dock, mark), their functions and events, and the menu of something held.
import ExpoModulesCore
import UIKit

public final class ChatSurfaceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MoPilotChatSurface")

    // the place of the choice, -1 for none, -2 where this iOS cannot (nothing was shown then)
    AsyncFunction("openMenu") { (tag: Int, finger: [Double], floor: Double, title: String, items: [[String: String]], promise: Promise) in
      let touched = CGPoint(x: finger[0], y: finger[1])
      let rows = items.map { HeldMenu.Item(title: $0["title"] ?? "", icon: $0["icon"]) }
      if !HeldMenu.open(beside: tag, finger: touched, floor: CGFloat(floor), title: title, items: rows, ended: { promise.resolve($0) }) { promise.resolve(-2) }
    }.runOnQueue(.main)

    View(ChatSurfaceView.self) {
      Events("onState", "onSettled")

      Prop("chat") { (view: ChatSurfaceView, chat: String) in view.chat = chat }
      Prop("topInset") { (view: ChatSurfaceView, value: Double) in view.topInset = CGFloat(value) }
      Prop("gap") { (view: ChatSurfaceView, value: Double) in view.gap = CGFloat(value) }
      Prop("streaming") { (view: ChatSurfaceView, value: Bool) in view.streaming = value }
      Prop("enabled") { (view: ChatSurfaceView, value: Bool) in view.enabled = value }

      // pin(id) may come before the row exists: it waits for the mark
      // an Expo view function runs on a background queue unless told otherwise; these write UIKit state and the surface's own state, so they run on main
      AsyncFunction("pin") { (view: ChatSurfaceView, id: String) in view.pin(id) }.runOnQueue(.main)
      AsyncFunction("toEnd") { (view: ChatSurfaceView) in view.toEnd() }.runOnQueue(.main)
      AsyncFunction("scrollTo") { (view: ChatSurfaceView, y: Double) in view.scrollTo(CGFloat(y)) }.runOnQueue(.main)
    }

    View(KeyboardDockView.self) {
      Prop("scope") { (view: KeyboardDockView, value: String) in view.scope = DockScope(prop: value) }
    }

    View(ChatMarkView.self) {

      Prop("markId") { (view: ChatMarkView, id: String) in view.markId = id }
    }
  }
}
