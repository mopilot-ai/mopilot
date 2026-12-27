// One iOS background task for the send in flight when the person locks the phone or switches app: shared by every begin, ended once, never longer than 25 seconds, and reported to JavaScript when it expires.
import ExpoModulesCore
import UIKit
import os

/// The relay link is parked after this long anyway, so a task is never kept past it, even if iOS would allow more.
private let holdLimit: TimeInterval = 25
private let log = Logger(subsystem: "ai.mopilot.phone", category: "background")

/// The task and who holds it. Only ever touched on the main queue, where iOS also runs the expiration handler.
private final class SendTask {
  private var identifier = UIBackgroundTaskIdentifier.invalid
  /// Which task this is; an expiration handler or timer of an earlier one finds a different number and does nothing.
  private var generation = 0
  private var tokens = Set<Int>()
  /// The token that began the running task: what an expiry event names, so JavaScript can tell it from a later task's.
  private var first = 0
  private var timer: DispatchWorkItem?
  private let expired: (String, Int) -> Void

  init(expired: @escaping (String, Int) -> Void) { self.expired = expired }

  func begin(_ token: Int, reason: String) {
    if identifier != .invalid {
      tokens.insert(token)
      log.notice("share token=\(token) reason=\(reason, privacy: .public) holders=\(self.tokens.count)")
      return
    }
    generation += 1
    let mine = generation
    let started = UIApplication.shared.beginBackgroundTask(withName: "MoPilotSend") { [weak self] in
      // iOS calls this on the main thread and expects the task ended before it returns
      self?.expire("system", generation: mine)
    }
    guard started != .invalid else {
      log.error("begin refused token=\(token) reason=\(reason, privacy: .public)")
      return
    }
    identifier = started
    tokens = [token]
    first = token
    log.notice("begin token=\(token) reason=\(reason, privacy: .public) remaining=\(Self.remaining(), privacy: .public)")
    let item = DispatchWorkItem { [weak self] in self?.expire("limit", generation: mine) }
    timer = item
    DispatchQueue.main.asyncAfter(deadline: .now() + holdLimit, execute: item)
  }

  func end(_ token: Int) {
    guard tokens.remove(token) != nil, tokens.isEmpty else { return }
    log.notice("end token=\(token)")
    finish()
  }

  /// iOS (or the limit) takes the time back: the task ends here, at once, and JavaScript is told.
  private func expire(_ why: String, generation mine: Int) {
    guard mine == generation, identifier != .invalid else { return }
    let named = first
    log.notice("expired why=\(why, privacy: .public) token=\(named)")
    tokens.removeAll()
    finish()
    expired(why, named)
  }

  private func finish() {
    timer?.cancel()
    timer = nil
    let ending = identifier
    identifier = .invalid
    if ending != .invalid { UIApplication.shared.endBackgroundTask(ending) }
  }

  private static func remaining() -> String {
    let time = UIApplication.shared.backgroundTimeRemaining
    return time > 1e9 ? "unlimited" : String(format: "%.1f", time)
  }
}

public final class MoPilotBackgroundModule: Module {
  private let lock = NSLock()
  private var counter = 0
  private lazy var task = SendTask { [weak self] why, token in
    self?.sendEvent("onExpired", ["why": why, "token": token])
  }

  public func definition() -> ModuleDefinition {
    Name("MoPilotBackground")
    Events("onExpired")

    // The token is made here, so JavaScript has it at once and never waits for the main queue; the task itself is begun there, in order with the ends.
    Function("begin") { (reason: String) -> Int in
      self.lock.lock()
      self.counter += 1
      let token = self.counter
      self.lock.unlock()
      DispatchQueue.main.async { self.task.begin(token, reason: reason) }
      return token
    }

    // An unknown or already ended token does nothing.
    Function("end") { (token: Int) in
      DispatchQueue.main.async { self.task.end(token) }
    }
  }
}
