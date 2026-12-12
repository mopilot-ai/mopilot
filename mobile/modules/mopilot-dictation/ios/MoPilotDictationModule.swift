// Speech to words on the iPhone itself (iOS Speech, on-device recognition only) for dictating into the composer: microphone and speech permission, live results, level, and interruptions.
// Adapted from Codync (https://github.com/leepokai/Codync) apps/ios/Kit/Sources/CodyncUI/Chat/Dictation.swift and Call/OnDeviceSpeech.swift at v2.56.0, Apache-2.0; changed by MoPilot.
import AVFoundation
import ExpoModulesCore
import Speech

public class MoPilotDictationModule: Module {
  private var engine: AVAudioEngine?
  private var request: SFSpeechAudioBufferRecognitionRequest?
  private var task: SFSpeechRecognitionTask?
  private var interrupted: NSObjectProtocol?
  // the run the JavaScript side asked for last; anything from an older one is dropped
  private var run = 0
  private var levelSent = Date.distantPast

  public func definition() -> ModuleDefinition {
    Name("MoPilotDictation")
    Events("onDictation")

    AsyncFunction("start") { (run: Int, promise: Promise) in
      self.stop()
      self.run = run
      self.allowMicrophone { allowed in
        guard run == self.run else { return promise.resolve("cancelled") }
        guard allowed else { return promise.resolve("mic-denied") }
        SFSpeechRecognizer.requestAuthorization { status in
          DispatchQueue.main.async {
            guard run == self.run else { return promise.resolve("cancelled") }
            guard status == .authorized else { return promise.resolve("speech-denied") }
            promise.resolve(self.listen(run))
          }
        }
      }
    }.runOnQueue(.main)

    // no more audio: the recognizer sends what it still has, then ends
    Function("finish") {
      DispatchQueue.main.async {
        self.closeMicrophone()
        self.request?.endAudio()
      }
    }

    Function("cancel") {
      DispatchQueue.main.async {
        self.run = -1
        self.stop()
      }
    }

    OnDestroy {
      DispatchQueue.main.async { self.stop() }
    }
  }

  private func allowMicrophone(_ done: @escaping (Bool) -> Void) {
    let answer: (Bool) -> Void = { allowed in DispatchQueue.main.async { done(allowed) } }
    if #available(iOS 17.0, *) {
      AVAudioApplication.requestRecordPermission(completionHandler: answer)
    } else {
      AVAudioSession.sharedInstance().requestRecordPermission(answer)
    }
  }

  /// The phone's first language the recognizer can do on the device, else the system's own recognizer.
  private func recognizer() -> SFSpeechRecognizer? {
    let preferred = Locale.preferredLanguages.lazy.compactMap { SFSpeechRecognizer(locale: Locale(identifier: $0)) }
    return preferred.first { $0.supportsOnDeviceRecognition } ?? SFSpeechRecognizer()
  }

  private func listen(_ run: Int) -> String {
    // audio never leaves the phone: a language without on-device recognition is refused, not sent to a server
    guard let recognizer = recognizer(), recognizer.supportsOnDeviceRecognition, recognizer.isAvailable else {
      return "unavailable"
    }
    let audio = AVAudioSession.sharedInstance()
    let request = SFSpeechAudioBufferRecognitionRequest()
    request.shouldReportPartialResults = true
    request.requiresOnDeviceRecognition = true
    if #available(iOS 16.0, *) { request.addsPunctuation = true }
    let engine = AVAudioEngine()
    do {
      try audio.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth, .duckOthers])
      try audio.setActive(true)
      let input = engine.inputNode
      let format = input.outputFormat(forBus: 0)
      // no input to record from: another app (a call) holds the microphone
      guard format.sampleRate > 0, format.channelCount > 0 else {
        try? audio.setActive(false, options: .notifyOthersOnDeactivation)
        return "busy"
      }
      input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
        request.append(buffer)
        self?.heard(level: Self.level(of: buffer), run: run)
      }
      engine.prepare()
      try engine.start()
    } catch {
      engine.inputNode.removeTap(onBus: 0)
      try? audio.setActive(false, options: .notifyOthersOnDeactivation)
      return "busy"
    }
    self.engine = engine
    self.request = request
    interrupted = NotificationCenter.default.addObserver(
      forName: AVAudioSession.interruptionNotification, object: nil, queue: .main
    ) { [weak self] note in
      guard let self, run == self.run,
        let raw = note.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt,
        AVAudioSession.InterruptionType(rawValue: raw) == .began
      else { return }
      self.stop()
      self.sendEvent("onDictation", ["run": run, "type": "interrupted"])
    }
    task = recognizer.recognitionTask(with: request) { [weak self] result, error in
      DispatchQueue.main.async {
        guard let self, run == self.run, self.task != nil else { return }
        if let result {
          // after a pause the on-device recognizer starts its transcript over; `ends` marks a closed segment
          self.sendEvent("onDictation", [
            "run": run, "type": "words", "text": result.bestTranscription.formattedString,
            "ends": result.isFinal || result.speechRecognitionMetadata != nil,
          ])
        }
        guard result?.isFinal == true || error != nil else { return }
        // only silence was heard ("No speech detected"): that just ends it
        let failure = error.map { $0 as NSError }
        let failed = failure.map { !($0.domain == "kAFAssistantErrorDomain" && $0.code == 1110) } ?? false
        self.stop()
        self.sendEvent("onDictation", ["run": run, "type": "end", "failed": failed])
      }
    }
    return "ok"
  }

  private func heard(level: Float, run: Int) {
    DispatchQueue.main.async {
      guard run == self.run, Date().timeIntervalSince(self.levelSent) > 0.1 else { return }
      self.levelSent = Date()
      self.sendEvent("onDictation", ["run": run, "type": "level", "level": level])
    }
  }

  /// Loudness of a buffer, 0 to 1.
  private static func level(of buffer: AVAudioPCMBuffer) -> Float {
    guard let samples = buffer.floatChannelData?[0], buffer.frameLength > 0 else { return 0 }
    var sum: Float = 0
    for i in 0..<Int(buffer.frameLength) { sum += samples[i] * samples[i] }
    return min(1, (sum / Float(buffer.frameLength)).squareRoot() * 8)
  }

  private func closeMicrophone() {
    guard let engine else { return }
    // only a running engine: touching `inputNode` otherwise starts the audio system
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    self.engine = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func stop() {
    if let interrupted { NotificationCenter.default.removeObserver(interrupted) }
    interrupted = nil
    closeMicrophone()
    let running = task
    task = nil
    running?.cancel()
    request?.endAudio()
    request = nil
  }
}
