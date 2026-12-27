// The chat surface's Expo module: its three views (surface, keyboard dock, mark), their functions and events.
import ExpoModulesCore
import UIKit

public final class ChatSurfaceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MoPilotChatSurface")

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
