// The chat surface's touch facts: a finger down, a drag begun or ended, a deceleration over, and when the reader's part is over (settled), asked for until it is true.
import UIKit

extension ChatSurfaceView {
  /// A deceleration that our own write stopped may end with no delegate call, so after a fling the state is asked for until it is over.
  func pollSettle() {
    guard !polling else { return }
    polling = true
    func again() {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in
        guard let self else { return }
        self.settleIfStill()
        if self.touching, self.list != nil { again() } else { self.polling = false }
      }
    }
    again()
  }

  func fingerDown() {
    // a finger stops a glide where it is seen
    stopGlide()
    touching = true
    began.append(.fingerDown)
    setNeedsLayout()
  }

  func fingerUp() {
    // a tap has no drag to end; a drag that lets go with speed settles when its fling is over
    DispatchQueue.main.async { [weak self] in
      self?.settleIfStill()
      if self?.touching == true { self?.pollSettle() }
    }
  }

  func dragBegan() {
    stopGlide()
    touching = true
    began.append(.dragBegan)
    setNeedsLayout()
  }

  func dragEnded(willDecelerate: Bool) {
    flung = willDecelerate
    if !willDecelerate { settleIfStill() } else { pollSettle() }
  }

  func glideOver() {
    flung = false
    settleIfStill()
    // no finger of ours is behind this deceleration (a status bar scroll, our own stop): what waited for its end is written now
    if !touching {
      restedAsked = true
      setNeedsLayout()
    }
  }

  @objc func becameActive() { settleIfStill() }

  /// The finger is up and nothing of the reader's is moving: the reader's part is over. A menu their press opened is still their part.
  func settleIfStill() {
    guard let list, touching, contact?.isDown != true, !list.isTracking, !list.isDragging, !list.isDecelerating, !menuOpen else { return }
    flung = false
    touching = false
    ended.append(.settled)
    setNeedsLayout()
  }

  /// An action sheet (a message's long-press menu) stands over the chat: the page waits under it as it did under the finger.
  private var menuOpen: Bool {
    var shown = window?.rootViewController?.presentedViewController
    while let controller = shown {
      if controller is UIAlertController, !controller.isBeingDismissed { return true }
      shown = controller.presentedViewController
    }
    return false
  }
}
