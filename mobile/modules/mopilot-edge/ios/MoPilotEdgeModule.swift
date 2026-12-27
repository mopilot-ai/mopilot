// The module that registers the edge view, which lets the system blur and fade a list where it slides under a header or a composer (iOS 26).
import ExpoModulesCore

public final class MoPilotEdgeModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MoPilotEdge")

    View(MoPilotEdgeView.self) {
      // the React tag of the scroll view whose edge to soften, and which edge ("top" or "bottom")
      Prop("scrollTag") { (view: MoPilotEdgeView, tag: Int?) in
        view.scrollTag = tag
      }
      Prop("edge") { (view: MoPilotEdgeView, edge: String?) in
        view.edgeName = edge ?? "top"
      }
    }
  }
}
