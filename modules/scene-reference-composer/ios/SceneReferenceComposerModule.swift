import ExpoModulesCore
import UIKit

public class SceneReferenceComposerModule: Module {
  private let processingQueue = DispatchQueue(label: "com.directmemoir.scene-reference", qos: .userInitiated)
  private var submissionTask: UIBackgroundTaskIdentifier = .invalid

  private func endSubmissionTask() {
    guard submissionTask != .invalid else { return }
    let task = submissionTask
    submissionTask = .invalid
    UIApplication.shared.endBackgroundTask(task)
  }

  public func definition() -> ModuleDefinition {
    Name("SceneReferenceComposer")

    OnDestroy {
      DispatchQueue.main.async { self.endSubmissionTask() }
    }

    AsyncFunction("beginBackgroundExecution") { () -> Void in
      guard self.submissionTask == .invalid else { return }
      self.submissionTask = UIApplication.shared.beginBackgroundTask(withName: "Submit scene render") { [weak self] in
        self?.endSubmissionTask()
      }
    }.runOnQueue(.main)

    AsyncFunction("endBackgroundExecution") { () -> Void in
      self.endSubmissionTask()
    }.runOnQueue(.main)

    AsyncFunction("getCapabilities") { () -> [String: Any] in
      #if targetEnvironment(simulator)
      return ["supported": false, "neuralEngineAvailable": false,
              "reason": "Picture blending requires a supported iPhone or iPad."]
      #else
      if #available(iOS 17.0, *) {
        return SceneReferenceImageProcessor.capabilities()
      }
      return ["supported": false, "neuralEngineAvailable": false,
              "reason": "Picture blending requires iOS 17 or later."]
      #endif
    }.runOnQueue(processingQueue)

    AsyncFunction("extractPeople") { (personUri: String) -> [[String: Any]] in
      guard #available(iOS 17.0, *) else { throw Self.unavailable() }
      return try autoreleasepool {
        try SceneReferenceImageProcessor().extractPeople(personUri: personUri)
      }
    }.runOnQueue(processingQueue)

    AsyncFunction("compose") { (cutoutUri: String, backgroundUri: String) -> [String: Any] in
      guard #available(iOS 17.0, *) else { throw Self.unavailable() }
      return try autoreleasepool {
        try SceneReferenceImageProcessor().compose(cutoutUri: cutoutUri, backgroundUri: backgroundUri)
      }
    }.runOnQueue(processingQueue)
  }

  private static func unavailable() -> NSError {
    NSError(domain: "SceneReferenceComposer", code: 1,
            userInfo: [NSLocalizedDescriptionKey: "Picture blending requires iOS 17 or later."])
  }
}
